"""Update only the registered source; no discovery of siblings or other vaults."""
from __future__ import annotations
import collections, hashlib, json, os, re, shutil, sqlite3, time, uuid
from contextlib import closing
from pathlib import Path
import catalog as c

def snapshot_index(raw):
    name=os.environ.get("SWEETDREAM_SNAPSHOT_INDEX_FILE","research-index.sqlite")
    c.check(re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]*\.sqlite",name) is not None,"索引须为 SQLite 文件名。")
    return raw/name

def load(p):
    return json.loads(c.regular(p).read_text("utf-8-sig"))

def gap_chunks(doc, text):
    # A source line is always preserved. Split long tables by line, not by title.
    heading = doc["title"]
    lines, start, size, seq, fence = [], 1, 0, 0, ""
    def record():
        return {**doc, "id": f"{doc['document_id']}:{start}:{seq}",
                "heading": heading, "start_line": start, "end_line": start + len(lines) - 1,
                "text": "".join(lines)}
    for n, line in enumerate(text.splitlines(keepends=True), 1):
        head = not fence and re.match(r"^#{1,6}\s+(.+)", line)
        if lines and (size+len(line)>1700 or head and size>=450):
            yield record()
            lines, start, size, seq = [], n, 0, seq+1
        if head: heading = head[1].strip()[:220]
        mark = re.match(r"^\s{0,3}(\x60{3,}|~{3,})", line)
        if mark:
            if not fence: fence=mark[1]
            elif mark[1].startswith(fence): fence=""
        lines.append(line)
        size+=len(line)
    if lines: yield record()

def newline_file(p):
    if p.stat().st_size:
        with p.open("rb") as f:
            f.seek(-1, 2)
            c.check(f.read(1)==b"\n","原有逐行数据末尾不完整，已停止写入。")

def db_open(name, mode="ro"):
    db=sqlite3.connect(name.as_uri()+"?mode="+mode, uri=True,timeout=4)
    db.execute("PRAGMA trusted_schema=OFF")
    return db

def validate_db(db):
    expected={"documents":"id path title branch kind rounds aliases origin",
              "chunks":"id doc_id start_line end_line heading body"}
    c.check(not db.execute("SELECT 1 FROM sqlite_master WHERE type='trigger'").fetchone(),"库内存在未识别的触发器。")
    for table,fields in expected.items():
        schema=db.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name=?",(table,)).fetchone()
        c.check(schema and schema[0].upper().startswith("CREATE TABLE ") and
                [r[1] for r in db.execute("PRAGMA table_info("+table+")")]==fields.split(),
                "快照表结构与已知版本不一致。")

def merge_snapshot(pub, root, label, records, prior_input):
    """Stage the existing search.py schema, preserving the original JSONL prefix."""
    raw=c.clean_dir(root/"检索数据")
    manifest=raw/"原件清单.jsonl"
    corpus=raw/"语料.jsonl"
    stats_path=raw/"统计.json"
    stats=load(stats_path)
    old={r["path"]:r for r in c.lines(manifest)}
    hashes={r["sha256"] for r in old.values()}
    c.check((len(old),len(hashes),sum(r["bytes"] for r in old.values()))==
            (stats["original_files"],stats["unique_originals"],stats["original_bytes"]),"原件清单与统计不一致。")
    c.check(prior_input["files"]==len(old) and prior_input["chunks"]==stats["chunks"] and
            c.fingerprint(corpus)[0]==prior_input["sha256"],"语料已更改，先核对快照。")
    newline_file(corpus)
    newline_file(manifest)
    dbfile=c.regular(snapshot_index(raw))
    for ext in ("-wal","-journal","-shm"):
        c.check(not Path(str(dbfile)+ext).exists(),"本机检索数据库正在使用，请关闭写入后重试。")
    staged_db=pub.stage(dbfile,copy=True)
    staged_docs=pub.stage(manifest,copy=True)
    staged_corpus=pub.stage(corpus,copy=True)
    locations={}
    with closing(db_open(staged_db,"rw")) as db,staged_docs.open("ab") as docs,staged_corpus.open("ab") as chunks:
        validate_db(db)
        def counts():
            return (db.execute("SELECT count(*) FROM documents").fetchone()[0],
                    db.execute("SELECT count(*) FROM chunks").fetchone()[0])
        c.check(counts()==(stats["documents"],stats["chunks"]),"搜索数据库与统计不一致。")
        for rec,path in records:
            rel=rec["rel"]
            c.check(rel not in old and rel.startswith("原始资料/SweetDream/"),"原件路径已占用。")
            h=rec["sha256"]
            origin=rel.removeprefix("原始资料/")
            info={"path":rel,"origin":origin,"sha256":h,"bytes":rec["bytes"]}
            docs.write((c.pack(info)+"\n").encode())
            old[rel]=info
            stats["original_bytes"]+=rec["bytes"]
            key="SweetDream/"+rec["round"]
            stats["sources"][key]=stats["sources"].get(key,0)+1
            hashes.add(h)
            did="gap-"+h[:24]
            exist=db.execute("select path,aliases from documents where id=?",(did,)).fetchone()
            if exist:
                aliases=json.loads(exist[1])
                if rel not in aliases: aliases.append(rel)
                db.execute("update documents set aliases=? where id=?",(c.pack(aliases),did))
                continue
            if rec["method"] in {"附属","空件"}:continue
            body=path.read_text(encoding="utf-8-sig")
            if not body.strip():continue
            head=re.search(r"(?m)^#\s+([^\n]+)",body) if rel.lower().endswith(".md") else None
            title=head[1].strip()[:220] if head else Path(rel).stem
            meta={"document_id":did,"title":title,"source":rel,"original_source":origin,
                  "branch":"08-SweetDream 完整研究稿","kind":rec["kind"],
                  "rounds":[rec["round"]],"locator":"line"}
            # search.py searches aliases as well. Keep actual aliases as paths.
            db.execute("insert into documents values(?,?,?,?,?,?,?,?)",
                       (did,rel,title,meta["branch"],rec["kind"],rec["round"],c.pack([rel]),origin))
            first=stats["chunks"]+1
            for row in gap_chunks(meta,body):
                chunks.write((c.pack(row)+"\n").encode())
                db.execute("insert into chunks values(?,?,?,?,?,?)",
                    (row["id"],did,row["start_line"],row["end_line"],row["heading"],row["text"]))
                stats["chunks"]+=1
            locations[h]={"id":did,"root":label,"first":first,"last":stats["chunks"]}
            stats["documents"]+=1
        stats.update(original_files=len(old),unique_originals=len(hashes))
        c.check(counts()==(stats["documents"],stats["chunks"]))
        db.commit()
        c.check(db.execute("pragma quick_check").fetchone()==("ok",),"更新后的搜索索引未通过校验。")
    pub.stage(stats_path).write_text(c.pack(stats)+"\n",encoding="utf8")
    return locations,{"files":len(old),"chunks":stats["chunks"],"sha256":c.fingerprint(staged_corpus)[0]}

def load_catalog(data):
    folder=c.clean_dir(data/"catalog")
    live=c.clean_dir(folder/"current")
    c.check(c.intact(live),"现有目录有手工变动或缺件，已保留原目录。")
    spec=load(folder/"sources.json")
    roots={s["label"]:s["path"] for s in spec["roots"]}
    c.check(load(live/"来源.json")==roots,"目录来源配置与已发布版本不同。")
    info=load(live/"统计.json")
    objs={v["sha256"]:v for v in c.lines(live/"位置.jsonl")}
    defects=list(c.lines(live/"未展开.jsonl"))
    expected=c.sha(c.pack([c.VERSION,c.RENDER,spec,objs,defects,info["inputs"]]).encode())
    c.check(info["id"]==expected and len(objs)==info["unique"],"版本不匹配，请先核对原目录。")
    return spec,roots,info,objs,defects

def stage_catalog(data, state, label, updates, spans, snapshot):
    """Use the same edition calculation and renderer as catalog.run(). Lock held by caller."""
    spec,roots,stats,objs,defects=state
    sizes=dict(stats["sources"])
    inputs=dict(stats["inputs"])
    if snapshot:inputs[label]=snapshot
    old={(w["root"],w["path"]):k for k,o in objs.items() for w in o["where"]}
    for item in updates:
        path=item["rel"]
        loc={"root":label,"path":path}
        key=item["sha256"]
        prior=old.get((label,path))
        c.check(prior==item.get("before"),"本机目录和目标文件版本不匹配。")
        if prior==key:continue
        if prior:
            obj=objs[prior]
            obj["where"].remove(loc)
            sizes[label]-=1
            if not obj["where"]:
                c.check(not obj.get("corpus") and not any(a.get("ref")==prior for a in objs.values()),
                        "现有导航文件还被原件或转引使用。")
                del objs[prior]
        caption=c.caption({k:item[k] for k in ("sha256","summary","method")})
        obj=objs.setdefault(key,{**caption,"bytes":item["bytes"],"where":[]})
        c.check(obj["bytes"]==item["bytes"],"同指纹的文件长度不同。")
        if obj["method"]=="待概括":obj.update(caption)
        obj["where"].append(loc)
        obj["where"].sort(key=lambda w:("member" in w,list(roots).index(w["root"]),w["path"]))
        if key in spans:obj["corpus"]=spans[key]
        sizes[label]=sizes.get(label,0)+1
    c.check(len({k[:14] for k in objs})==len(objs),"指纹短号冲突。")
    edition=c.sha(c.pack([c.VERSION,c.RENDER,spec,objs,defects,inputs]).encode())
    folder=data/"catalog"
    staged=folder/("incoming-"+uuid.uuid4().hex)
    staged.mkdir()
    c.generate(staged,objs,roots,defects,inputs,sizes,edition)
    c.check(c.intact(staged) and sum(1 for _ in c.lines(staged/"位置.jsonl"))==len(objs),
            "新目录校验未通过。")
    return staged,edition
