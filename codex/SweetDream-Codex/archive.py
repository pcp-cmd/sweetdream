"""Local-only SweetDream manuscript delivery. No active run or account secret stored."""
from __future__ import annotations
import argparse, base64, contextlib, hashlib, json, os, re, shutil, sys, tempfile, time, uuid
from pathlib import Path
from urllib.parse import quote
import catalog as c
from archive_index import validate_db, db_open,load,load_catalog,merge_snapshot,stage_catalog,snapshot_index

TOPIC=re.compile(r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}")
RESERVED=re.compile(r"(?i)(con|aux|nul|prn|com[0-9¹²³]|lpt[0-9¹²³])(?:\..*)?$")
TEXT={".md",".tex",".txt",".csv",".tsv",".json",".jsonl",".py",".ps1",".cs",".lean",".jl",".sage",".cpp",".ts",".mjs",".js",".r",".toml",".yaml",".yml"}
BINARY={".pdf",".png",".jpg",".jpeg",".webp",".gif",".docx"}
KINDS={"研究稿","复算程序","复算输出","附表","交付说明","核验记录","附件","更正"}
MAX_TOTAL=48*1024*1024
MAX_ENTRIES=512

def component(s):
    c.check(isinstance(s,str) and 1<=len(s)<=122 and not c.CONTROL.search(s)
        and s==s.strip(" .") and not re.search(r'[\\/:*?"<>|!]',s)
        and not RESERVED.fullmatch(s) and not c.DENY.search(s) and s.casefold() not in {"node_modules","__pycache__"},
        "名称含路径符号、隐藏项或保留名。")
    return s

def relative(s):
    c.check(c.valid_path(s) and len(s.split("/"))<=6,"只允许稿件目录内的相对位置。")
    for part in s.split("/"):component(part)
    c.check(Path(s).suffix.lower() in TEXT|BINARY,"不支持这种研究稿附件。")
    return s

def inside(root,rel):
    c.check(c.valid_path(rel),"归档路径无效。")
    path=root/rel
    for part in rel.split("/"):
        component(part)
    here=root
    for name in rel.split("/")[:-1]:
        here=here/name
        if os.path.lexists(here):
            c.check(here.is_dir() and not c.linked(here),"归档目录含链接。")
    if os.path.lexists(path):
        c.check(path.is_file() and not c.linked(path) and path.stat().st_nlink==1,"目标为链接或异常文件。")
    c.check(path.resolve().is_relative_to(root.resolve()),"路径超出授权目录。")
    return path

def state_dir(data,topic):
    c.check(isinstance(topic,str) and TOPIC.fullmatch(topic),"请提供本机真实课题号。")
    return data/"manuscripts"/topic

def db_topic(data,topic):
    state_dir(data,topic)
    dbpath=c.clean_dir(data/"notebooks"/"shared-v1")/"state.sqlite"
    with contextlib.closing(db_open(c.regular(dbpath))) as db:
        c.check(db.execute("select 1 from topics where id=?",(topic,)).fetchone(),"找不到已保存的本机课题。")

def resolve_binding(data,label,folder=None):
    spec=load(c.clean_dir(data/"catalog")/"sources.json")
    found=[r for r in spec["roots"] if r["label"]==label]
    c.check(len(found)==1,"来源须是本机目录已配置的独立来源。")
    src=found[0]
    root=c.clean_dir(Path(src["path"]))
    c.check(not (data.resolve().is_relative_to(root.resolve()) or root.resolve().is_relative_to(data.resolve())),
            "SD 存储和原始资料不能互相嵌套。")
    c.check(src["format"] in {"snapshot","folder","markdown","math"},"不支持的来源类型。")
    if "folders" in src:
        c.check(folder in src["folders"],"混合来源必须明确选择已授权的直接子目录。")
        c.clean_dir(root/component(folder))
    else:c.check(folder is None,"这个来源未配置子目录选择。")
    c.check(load(data/"catalog"/"current"/"来源.json").get(label)==str(root),"原始目录与本机清单不一致。")
    return {"label":label,"root":str(root),"format":src["format"],"child":folder}

def bind(data,topic,label,folder=None):
    db_topic(data,topic)
    binding=resolve_binding(data,label,folder)
    base=c.clean_dir(state_dir(data,topic),True)
    p=base/"binding.json"
    if p.exists():c.check(load(p)==binding,"已有绑定指向其他位置，未覆盖。")
    else:c.write(p,c.pack(binding)+"\n")
    return binding

def get_binding(data,topic):
    base=c.clean_dir(state_dir(data,topic))
    binding=load(base/"binding.json")
    c.check(binding==resolve_binding(data,binding["label"],binding["child"]),"绑定来源已更改，请核实。")
    return binding

def paths(binding):
    if binding["format"]=="snapshot":return "原始资料/SweetDream","研究树/08-SweetDream 完整研究稿.md"
    prefix=(binding["child"]+"/" if binding["child"] else "")+"SweetDream 研究稿"
    return prefix,prefix+"/00 研究目录.md"

def normalize_file(entry,raw):
    c.check(isinstance(entry,dict) and set(entry)<={"path","cue","kind","sha256"},"随稿信息含未知字段。")
    path=relative(entry["path"])
    suffix=Path(path).suffix.lower()
    kind=entry.get("kind","研究稿" if suffix==".md" else "附件")
    c.check(kind in KINDS and (kind!="研究稿" or suffix in {".md",".tex",".txt",".pdf",".docx"}),"稿件类型不符。")
    key=c.sha(raw)
    c.check(entry.get("sha256",key)==key,"稿件指纹已改变，请对照当前正文更新概括。")
    method="正文" if kind in {"研究稿","更正","交付说明","核验记录"} else "结构"
    summary=entry["cue"]
    if not raw:
        c.check(kind in {"附表","复算输出","附件"},"完整研究稿不能为空。")
        method="空件"
    elif suffix in BINARY:method="附属"
    else:
        body=raw.decode("utf-8-sig")
        c.check(body.strip() and "\0" not in body,"稿件正文为空或不是 UTF-8 文本。")
        c.check(not c.DENY.search(body),"材料含疑似凭据，已停止归档。")
    c.caption({"sha256":key,"summary":summary,"method":method})
    return {"path":path,"kind":kind,"sha256":key,"bytes":len(raw),"summary":summary,"method":method}

def packet(topic,batch,items):
    component(batch)
    c.check(0<len(items)<=MAX_ENTRIES and sum(len(raw) for _,raw in items)<=MAX_TOTAL,"单批材料数量或大小不符。")
    result={"topic":topic,"round":batch,"files":[]}
    seen=set()
    for row,raw in items:
        item=normalize_file(row,raw)
        p=item["path"].casefold()
        c.check(p not in seen,"同批次重复文件。")
        seen.add(p)
        item["content"]=base64.b64encode(raw).decode("ascii")
        result["files"].append(item)
    c.check(any(x["kind"] in {"研究稿","更正"} for x in result["files"]),"每批至少包含一份完整研究稿或更正。")
    return result

def enqueue(data,topic,payload):
    db_topic(data,topic)
    binding=get_binding(data,topic)
    c.check(payload["topic"]==topic)
    if binding["format"]=="markdown":
        c.check(all(it["path"].lower().endswith(".md") for it in payload["files"]),"此来源只收 Markdown。")
    folder=c.clean_dir(state_dir(data,topic)/"pending",True)
    with c.lock(data/"catalog"/"building.lock"):
        return queue_checked(data,topic,binding,payload,folder)

def queue_checked(data,topic,binding,payload,folder):
    # Reject name conflicts before the queue can be poisoned by a bad resubmission.
    root=Path(binding["root"])
    prefix,_=paths(binding)
    seen={r["rel"].casefold():r for r in read_ledger(data,binding)["records"]}
    for p in sorted(folder.glob("*.json")):
        batch,entries=unseal(p,topic)
        for entry,_ in entries:
            rel=prefix+"/"+batch+"/"+entry["path"]
            seen.setdefault(rel.casefold(),dict(entry,topic=topic,rel=rel))
    for item in payload["files"]:
        rel=prefix+"/"+payload["round"]+"/"+item["path"]
        dest=inside(root,rel)
        prior=seen.get(rel.casefold())
        if prior:
            c.check(prior["topic"]==topic and prior["rel"]==rel and prior["sha256"]==item["sha256"]
                and prior["kind"]==item["kind"],"同名稿件的内容或归属不同，请另存新版本。")
            if dest.exists():
                c.check(c.fingerprint(dest)==(item["sha256"],item["bytes"]),"目标原稿有变动，未覆盖。")
        else:
            c.check(not dest.exists(),"目标已存在，未接管该文件。")
        seen[rel.casefold()]=dict(item,topic=topic,rel=rel)
    doc=c.pack(payload).encode("utf8")
    key=c.sha(doc)
    dst=folder/(key+".json")
    if not dst.exists():
        temp=folder/("."+uuid.uuid4().hex)
        with temp.open("xb") as f:
            f.write(doc)
            f.flush()
            os.fsync(f.fileno())
        os.replace(temp,dst)
    c.check(c.fingerprint(dst)[0]==key,"本机暂存件发生变化。")
    return {"pending":True,"id":key,"round":payload["round"],"files":len(payload["files"])}

def stage(data,topic,root,manifest):
    root=c.clean_dir(root)
    c.check(manifest.is_absolute() and c.regular(manifest).stat().st_size<=1024*1024,"需要本地绝对路径的交付清单。")
    spec=load(manifest)
    c.check(set(spec)=={"round","files"} and isinstance(spec["files"],list) and
            len(spec["files"])<=MAX_ENTRIES,"需要 round 和 files 两项。")
    items=[]
    total=0
    for row in spec["files"]:
        c.check("sha256" in row,"批量交付须附每个原件的 SHA-256。")
        p=inside(root,relative(row["path"]))
        total+=c.regular(p).stat().st_size
        c.check(total<=MAX_TOTAL,"本轮文件总大小超限。")
        items.append((row,p.read_bytes()))
    return enqueue(data,topic,packet(topic,spec["round"],items))

def unseal(p,topic):
    sealed=c.regular(p).read_bytes()
    c.check(c.sha(sealed)==p.stem,"已暂存的稿件被修改。")
    raw=json.loads(sealed)
    items=[]
    for item in raw["files"]:
        data=base64.b64decode(item["content"],validate=True)
        items.append(({"path":item["path"],"kind":item["kind"],"sha256":item["sha256"],"cue":item["summary"]},data))
    checked=packet(topic,raw["round"],items)
    c.check(checked==raw,"本轮稿件校验未通过。")
    for entry in checked["files"]:del entry["content"]
    return checked["round"],list(zip(checked["files"],(data for _,data in items)))


class Publication:
    """Prepare ordinary files off to the side. Undo the switch on any synchronous failure."""
    def __init__(self,root,data):
        self.root,self.data=root,data
        self.stages={}
        self.paths={}
        self.keep=False
    def __enter__(self):return self
    def stage(self,target,copy=False):
        area=self.root if target.is_relative_to(self.root) else self.data
        c.check(target.is_relative_to(area) and target not in self.paths,"归档目标重复或越界。")
        if area not in self.stages:self.stages[area]=Path(tempfile.mkdtemp(prefix=".sd-publish-",dir=area))
        p=self.stages[area]/str(len(self.paths))
        checked=inside(area,target.relative_to(area).as_posix())
        prior=c.fingerprint(checked) if checked.exists() else None
        self.paths[target]=(p,prior,area)
        if copy:shutil.copyfile(c.regular(checked),p)
        return p
    def commit(self,folder,catalog_stage):
        suffix=time.strftime("%Y%m%d-%H%M%S")+"-"+uuid.uuid4().hex[:8]
        live,old=folder/"current",folder/("previous-"+suffix)
        undo=[]
        try:
            for dest,(temp,before,area) in self.paths.items():
                c.clean_dir(dest.parent,True)
                inside(area,dest.relative_to(area).as_posix())
                backup=temp.with_suffix(".before")
                if before:
                    c.check(c.fingerprint(dest)==before,"文稿或索引正在被修改，本次未发布。")
                    shutil.copy2(dest,backup)
                    c.check(c.fingerprint(backup)==before,"原件副本不一致。")
                    os.replace(temp,dest)
                else:
                    c.check(not os.path.lexists(dest),"出现同名文件，未覆盖。")
                    # Windows rename does not replace an existing name.
                    if os.name=="nt":os.rename(temp,dest)
                    else:os.link(temp,dest);temp.unlink()
                undo.append((dest,backup if before else None))
            c.check(c.intact(live),"现有目录被修改。")
            live.rename(old)
            try:catalog_stage.rename(live)
            except BaseException:
                old.rename(live)
                raise
        except BaseException:
            try:
                for dest,before in reversed(undo):
                    if before:os.replace(before,dest)
                    else:dest.unlink()
            except BaseException:
                self.keep=True
                raise ValueError("回滚遇到文件占用，保留了暂存件和原件备份。")
            raise
    def __exit__(self,*_):
        if self.keep:return
        for area,p in self.stages.items():
            if p.parent==area and p.name.startswith(".sd-publish-") and not c.linked(p):
                for f in p.iterdir():
                    c.regular(f).unlink()
                p.rmdir()

def nav(records,root,loc):
    by_round={}
    for v in records:
        by_round.setdefault((v["round"],v["topic"]),[]).append(v)
    docs=sum(v["kind"] in {"研究稿","更正"} for v in records)
    text=["# SweetDream 完整研究稿","",f"共 {len(by_round)} 批，{docs} 篇研究稿或更正，连同附件共 {len(records)} 个文件。",
          "","下列概括保留各稿当时的假设和结论。归档与检索核验不代表独立审稿。",""]
    for (batch,_),items in sorted(by_round.items(),reverse=True):
        text.extend(["## "+c.plain(batch),""])
        for group,match in [("研究稿",True),("随稿材料",False)]:
            chosen=sorted((r for r in items if (r["kind"] in {"研究稿","更正"})==match),key=lambda a:a["path"])
            if not chosen:continue
            text.extend(["### "+group,""])
            for r in chosen:
                link=Path(os.path.relpath(root/r["rel"],(root/loc).parent)).as_posix()
                text.append(f'- [{c.plain(r["path"])}]({quote(link)})　{c.plain(r["summary"])}　\x60{r["sha256"][:14]}\x60')
            text.append("")
    return ("\n".join(text)+"\n").encode("utf8")

def ledger_path(data,binding):
    return data/"manuscripts"/("ledger-"+c.sha(c.pack(binding).encode())+".json")

def read_ledger(data,binding):
    p=ledger_path(data,binding)
    if not p.exists():return {"binding":binding,"records":[],"navigation":None}
    book=load(p)
    c.check(book["binding"]==binding)
    prefix,_=paths(binding)
    for r in book["records"]:
        c.check(r["rel"]==prefix+"/"+component(r["round"])+"/"+relative(r["path"]),"已归档的位置不一致。")
    return book

def flush(data,topic):
    db_topic(data,topic)
    base=state_dir(data,topic)
    binding=get_binding(data,topic)
    prefix,navrel=paths(binding)
    root=c.clean_dir(Path(binding["root"]))
    label=binding["label"]
    folder=c.clean_dir(data/"catalog")
    pending=c.clean_dir(base/"pending",True)
    with c.lock(folder/"building.lock"):
        queue=sorted(pending.glob("*.json"))
        result={"published":True,"added":0,"unchanged":0,"directory":str(root/navrel),"rounds":[]}
        if not queue:return result
        state=load_catalog(data)
        _,_,stats,objs,_=state
        book=read_ledger(data,binding)
        old={r["rel"].casefold():r for r in book["records"]}
        additions={}
        captions={}
        for p in queue:
            batch,items=unseal(p,topic)
            result["rounds"].append(batch)
            for item,raw in items:
                rel=prefix+"/"+batch+"/"+item["path"]
                target=inside(root,rel)
                rec={**item,"topic":topic,"round":batch,"rel":rel}
                h=rec["sha256"]
                same=objs.get(h)
                if same and same.get("method")!="待概括":
                    # An existing caption for identical content has independent provenance.
                    rec.update(summary=same["summary"],method=same["method"])
                prior=old.get(rel.casefold())
                if prior:
                    c.check(prior["rel"]==rel and prior["sha256"]==h and prior["topic"]==topic and prior["kind"]==rec["kind"],
                            "同名稿件已有其他内容或归属，请为新版本另取名称。")
                    if rel not in additions:
                        c.check(c.fingerprint(target)==(h,rec["bytes"]),"已归档的稿件有变动，未覆盖。")
                    result["unchanged"]+=1
                    continue
                c.check(not target.exists(),"目标文件已经存在，未接管既有原稿。")
                caption=(rec["summary"],rec["method"])
                c.check(captions.setdefault(h,caption)==caption,"同版稿件应使用同一句概括。")
                old[rel.casefold()]=rec
                additions[rel]=rec,raw
        if additions:
            snapshot=binding["format"]=="snapshot"
            with Publication(root,data) as pub:
                records=[]
                for rel,(rec,raw) in sorted(additions.items()):
                    dst=pub.stage(inside(root,rel))
                    dst.write_bytes(raw)
                    c.check(c.fingerprint(dst)==(rec["sha256"],rec["bytes"]))
                    records.append((rec,dst))
                    book["records"].append(rec)
                updates=[r for r,_ in records]
                spans,inputs={},None
                if snapshot:
                    spans,inputs=merge_snapshot(pub,root,label,records,stats["inputs"][label])
                def page(rel,content,summary,expected):
                    dest=inside(root,rel)
                    before=c.fingerprint(dest)[0] if dest.exists() else None
                    c.check(before==expected,"知识库导航有外部改动，已保留原文。")
                    newsha=c.sha(content)
                    if newsha!=before:
                        pub.stage(dest).write_bytes(content)
                        updates.append({"rel":rel,"sha256":newsha,"bytes":len(content),"summary":summary,
                                        "method":"正文","before":before})
                    return newsha
                book["navigation"]=page(navrel,nav(book["records"],root,navrel),
                    "按交付批次列出完整研究稿、复算材料、各自的一句话概括和原件指纹。",book["navigation"])
                if snapshot:
                    start="00 从这里开始.md"
                    dest=inside(root,start)
                    if dest.exists():
                        content=dest.read_bytes()
                        if quote(navrel).encode() not in content and navrel.encode() not in content:
                            extra="\n\n## SweetDream 后续研究\n\n[完整研究稿与逐篇概括]("+quote(navrel)+")\n\n本入口上方的日期描述初始快照。后续稿按原批次单列，正文与原始行号同步收入离线检索数据。\n"
                            page(start,content+extra.encode(),"桌面库入口列出原始研究树、全文检索与包内来源，并链接后续研究稿和逐篇概括。",c.sha(content))
                pub.stage(ledger_path(data,binding)).write_text(c.pack(book)+"\n",encoding="utf8")
                new,edition=stage_catalog(data,state,label,updates,spans,inputs)
                pub.commit(folder,new)
                result.update(added=len(records),edition=edition)
        for p in queue:c.regular(p).unlink()
        result["total"]=len(book["records"])
        return result

def verify(data,topic):
    db_topic(data,topic)
    binding=get_binding(data,topic)
    root=Path(binding["root"])
    _,navrel=paths(binding)
    book=read_ledger(data,binding)
    current=load_catalog(data)
    _,_,stats,objs,_=current
    label=binding["label"]
    expected=c.sha(nav(book["records"],root,navrel))
    c.check(book["navigation"]==expected==c.fingerprint(inside(root,navrel))[0],"归档导航有变动。")
    seen=set()
    counts={}
    allrecords=[r for r in book["records"] if r["topic"]==topic]
    for rec in allrecords:
        h=rec["sha256"]
        c.check(c.fingerprint(inside(root,rec["rel"]))==(h,rec["bytes"]),"归档原件核验失败。")
        obj=objs[h]
        c.check({"root":label,"path":rec["rel"]} in obj["where"] and obj["method"]!="待概括","目录缺失原件位置或概括。")
        seen.add(h)
        counts[rec["kind"]]=counts.get(rec["kind"],0)+1
    if binding["format"]=="snapshot":
        raw=c.clean_dir(root/"检索数据")
        manifest={r["path"]:r for r in c.lines(raw/"原件清单.jsonl")}
        c.check(c.fingerprint(raw/"语料.jsonl")[0]==stats["inputs"][label]["sha256"],"全文语料指纹有变动。")
        with contextlib.closing(db_open(c.regular(snapshot_index(raw)))) as db:
            validate_db(db)
            for rec in allrecords:
                h=rec["sha256"]
                c.check(manifest[rec["rel"]]["sha256"]==h,"原件清单未更新。")
                if rec["method"] in {"空件","附属"}:continue
                did="gap-"+h[:24]
                row=db.execute("select aliases from documents where id=?",(did,)).fetchone()
                c.check(row and rec["rel"] in json.loads(row[0]) and "corpus" in objs[h],"索引缺失文章。")
                body="".join(t[0] for t in db.execute("select body from chunks where doc_id=? order by start_line",(did,)))
                if objs[h]["where"][0]["path"]==rec["rel"]:
                    c.check(body==(root/rec["rel"]).read_text("utf-8-sig"),"还原的段落不同。")
    return {"verified":True,"topic":topic,"directory":str(root/navrel),"locations":len(allrecords),
            "unique":len(seen),"kinds":counts,"edition":stats["id"],"pending":len(list((state_dir(data,topic)/"pending").glob("*.json")))}


def run(argv=None):
    parser=argparse.ArgumentParser(description="本机研究稿归档。只接收明确交付的文件，绝不上传正文。")
    parser.add_argument("command",choices=["bind","stage","flush","check","receive"])
    parser.add_argument("--topic",required=True)
    parser.add_argument("--source")
    parser.add_argument("--folder")
    parser.add_argument("--directory",type=Path)
    parser.add_argument("--manifest",type=Path)
    a=parser.parse_args(argv)
    data=c.clean_dir(Path(os.environ.get("SWEETDREAM_DATA_DIR",c.DATA)))
    topic=a.topic
    if a.command=="bind":return bind(data,topic,a.source,a.folder)
    if a.command=="check":return verify(data,topic)
    if a.command=="stage":
        c.check(a.directory and a.manifest,"要提供完整稿件所在目录和交付清单。")
        return stage(data,topic,a.directory,a.manifest)
    if a.command=="receive":
        body=json.load(sys.stdin)
        c.check(set(body)=={"round","name","cue","text"} and isinstance(body["text"],str),"请提交完整正文和概括。")
        name=component(body["name"])
        c.check(name.lower().endswith(".md"),"单稿只接受 Markdown。")
        row={"path":name,"kind":"研究稿","cue":body["cue"]}
        enqueue(data,topic,packet(topic,body["round"],[(row,body["text"].encode())]))
    return flush(data,topic)

if __name__=="__main__":
    try:print(c.pack(run()))
    except Exception as error:
        # Report only our own validation messages. No input text, machine secrets or traces.
        message=str(error) if type(error) is ValueError and re.fullmatch(r"[\u3400-\u9fff，、。 0-9A-Za-z-]+",str(error)) else type(error).__name__
        print(c.pack({"published":False,"warning":message,"retry":"请核实对应知识库和待交付文件，再执行 --archive flush。"}))
        sys.exit(1)
