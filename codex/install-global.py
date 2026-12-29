"""Install SweetDream for this Windows user. No privileged machine-wide changes."""
from pathlib import Path
import argparse, datetime, hashlib, json, os, re, shutil, sqlite3, subprocess, sys, tempfile, tomllib, uuid
from contextlib import closing

ROOT=Path(__file__).resolve().parent
CODE=ROOT/"SweetDream-Codex"
VERSION="2.0.0"
BEGIN="# >>> SweetDream managed MCP >>>"
END="# <<< SweetDream managed MCP <<<"
FILES="main.ts tools.ts hooks.mjs questions.mjs legacy.ts notes.ts recall.ts research.mjs review.mjs validation.ts stdio.ts project.ts global.mjs storage.mjs connector.mjs guide.mjs library.mjs catalog.py archive.py archive_index.py manuscript.mjs sync.mjs wire.mjs organize.mjs package.json package-lock.json".split()
class SetupError(RuntimeError):pass
def need(ok,msg):
    if not ok: raise SetupError(msg)
def plain(path,folder=False):
    if path.exists() or path.is_symlink():
        need(not path.is_symlink() and not getattr(path,'is_junction',lambda:False)() and
             (path.is_dir() if folder else path.is_file() and path.stat().st_nlink==1),"拒绝链接或异常文件。")
        return True
    return False
def ensure(path):
    if not plain(path,True):path.mkdir(parents=True,exist_ok=False)
def put(path,content):
    plain(path)
    tmp=tempfile.NamedTemporaryFile(dir=path.parent,delete=False)
    try:
        with tmp as f:
            f.write(content)
            f.flush()
            os.fsync(f.fileno())
        Path(tmp.name).replace(path)
    except BaseException:
        Path(tmp.name).unlink(missing_ok=True)
        raise
def sha(data):return hashlib.sha256(data).hexdigest()
def j(obj):return json.dumps(obj,ensure_ascii=False,indent=2).encode("utf8")
def seed(old,book):
    need(not book.exists(),"共享库已经存在，不能重新覆盖。")
    need(plain(old,True) and plain(old/"state.sqlite"),"旧库不完整。")
    plain(old/"memories",True)
    for suffix in ("-journal","-wal","-shm"):plain(old/("state.sqlite"+suffix))
    tmp=Path(tempfile.mkdtemp(prefix="seed-",dir=book.parent))
    (tmp/"memories").mkdir()
    with closing(sqlite3.connect((old/"state.sqlite").as_uri()+"?mode=ro",uri=True)) as origin,closing(sqlite3.connect(tmp/"state.sqlite")) as db:
        origin.backup(db)
        db.execute("pragma trusted_schema=off")
        version=db.execute("pragma user_version").fetchone()[0]
        need(version in (0,12),"不识别的旧库版本，已保留。")
        need(not db.execute("SELECT 1 FROM sqlite_schema WHERE type IN ('trigger','view')").fetchone(),"旧库结构异常。")
        need(db.execute("pragma integrity_check").fetchone()[0]=="ok","旧库完整性检查未通过。")
        need(not db.execute("pragma foreign_key_check").fetchall(),"旧库存在丢失的关联。")
        db.execute("UPDATE topics SET run=NULL")
        rows=db.execute("SELECT id,hash FROM notes").fetchall()
        for key,expected in rows:
            need(re.fullmatch(r"m-[0-9a-f-]{36}",key),"不支持的旧编号。")
            src=old/"memories"/(key+".md")
            if version==12:
                row=db.execute("SELECT markdown FROM note_documents WHERE id=?",(key,)).fetchone()
                need(row and sha(row[0].encode("utf8"))==expected,"本机 SQLite 正文指纹不符。")
                data=src.read_bytes() if plain(src) else row[0].encode("utf8")
            else:
                need(plain(src),"原始 Markdown 缺失。")
                data=src.read_bytes()
                need(sha(data)==expected,"手改文件与索引不同，未覆盖。")
            (tmp/"memories"/src.name).write_bytes(data)
        db.commit()
        print("Verified existing notes:",len(rows))
    tmp.rename(book)
def runtime(path):
    choices=[path,Path.home()/"AppData/Local/pi-node/current/node.exe",shutil.which("node.exe")]
    for value in choices:
        if not value:continue
        p=Path(value).resolve()
        if p.is_file():
            v=subprocess.run([str(p),"-p","process.versions.node"],capture_output=True,text=True)
            if v.returncode==0 and tuple(map(int,v.stdout.strip().split(".")[:2]))>=(22,19):return p
    raise SetupError("请使用 Node.js 22.19 或更高版本。")
def entry(node,base,hooks=True):
    enc=lambda x:json.dumps(x,ensure_ascii=False)
    lines=[BEGIN,"[mcp_servers.sweetdream_local]","command = "+enc(str(node)),
        "args = "+enc(["--experimental-strip-types","--disable-warning=ExperimentalWarning",str(base/"runtime/SweetDream-Codex/global.mjs")]),
        "cwd = "+enc(str(base/"runtime")),"startup_timeout_sec = 20","tool_timeout_sec = 240",END,""]
    if hooks:
        script=base/"runtime/SweetDream-Codex/hooks.mjs"
        ps=lambda path:"'"+str(path).replace("'","''")+"'"
        command=f"& {ps(node)} --disable-warning=ExperimentalWarning {ps(script)}"
        for event,matcher in (("PostToolUse","^mcp__sweetdream_local__dream_(start|note|memory|stop)$"),
                              ("SessionStart","^(resume|compact)$")):
            lines[-2:-2]=[f"[[hooks.{event}]]","matcher = "+enc(matcher),f"[[hooks.{event}.hooks]]",
                          'type = "command"',"command = "+enc(command),"timeout = 4"]
    return "\n".join(lines)
def update_toml(raw,section,expected):
    txt=raw.decode("utf-8-sig")
    before=tomllib.loads(txt)
    if BEGIN in txt or END in txt:
        need(txt.count(BEGIN)==txt.count(END)==1,"配置标记不完整。")
        i=txt.index(BEGIN)
        e=txt.index(END)+len(END)
        need(expected and txt[i:e].strip()==expected.strip(),"原配置已更改，请先核对。")
        txt=txt[:i]+section.rstrip()+txt[e:]
    else:
        need("sweetdream_local" not in before.get("mcp_servers",{}),"已有同名配置，已保留。")
        if section:txt+=("\n" if txt and not txt.endswith("\n") else "")+section
    after=tomllib.loads(txt)
    for x,own in [(before,expected if BEGIN in raw.decode("utf-8-sig") else None),(after,section)]:
        # Subtract only our exact entries. Existing user hooks and trust state must survive.
        for event,items in tomllib.loads(own or "").get("hooks",{}).items():
            hooks=x["hooks"]
            for item in items:
                need(hooks[event].count(item)==1,"发现重复的研究钩子配置，未写入。")
                hooks[event].remove(item)
            if not hooks[event]:del hooks[event]
            if not hooks:x.pop("hooks")
        m=x.get("mcp_servers",{})
        m.pop("sweetdream_local",None)
        if not m:x.pop("mcp_servers",None)
    need(after==before,"其他 Codex 配置发生意外差异。")
    return (b"\xef\xbb\xbf" if raw.startswith(b"\xef\xbb\xbf") else b"")+txt.encode("utf8")
def main():
    ap=argparse.ArgumentParser()
    for arg in ("profile-test","node","from-notebook","bind-app","bind-library","codex"):
        ap.add_argument("--"+arg)
    ap.add_argument("--connect",metavar="CONNECTION_JSON",help="Restore only the app and account identifiers from a previous installation")
    ap.add_argument("--uninstall",action="store_true")
    ap.add_argument("--no-hooks",action="store_true",help="Install the MCP tools without optional Codex hooks")
    a=ap.parse_args()
    if a.connect:
        need(not (a.uninstall or a.bind_app or a.bind_library),"连接参数不能混用。")
        fromfile=Path(a.connect).resolve()
        need(plain(fromfile) and fromfile.stat().st_size<4096,"未找到连接信息。")
        c=json.loads(fromfile.read_bytes())
        need(isinstance(c,dict) and isinstance(c.get("app"),str) and isinstance(c.get("library"),str),"连接文件无效。")
        # Ignore any executable or paths supplied in a copied connection file.
        a.bind_app,a.bind_library=c["app"],c["library"]
    test=bool(a.profile_test)
    profile=Path(a.profile_test).resolve() if test else Path.home()
    base=(profile/"AppData/Local" if test else Path(os.environ["LOCALAPPDATA"]))/"SweetDream"
    user=(profile/".codex" if test else Path(os.environ.get("CODEX_HOME") or profile/".codex")).resolve()
    cfg=user/"config.toml"
    sk=profile/".agents/skills/sweetdream"
    target=base/"runtime"
    program=target/"SweetDream-Codex"
    legacy_connection=target/"connection.json"
    connection=target/"history-source.json"
    book=base/"data/notebooks/shared-v1"
    for d in (profile,user,base,profile/".agents",sk.parent,base/"backups",base/"data",base/"data/notebooks"):
        ensure(d)
    stamp=datetime.datetime.now().strftime("%Y%m%d-%H%M%S")+"-"+uuid.uuid4().hex[:6]
    bak=base/"backups"/stamp
    manifest=base/"managed.json"
    prev=json.loads(manifest.read_bytes()) if plain(manifest) else {}
    if plain(sk,True):
        for f in sk.rglob("*"):
            if f.is_dir():plain(f,True);continue
            need(plain(f) and prev.get("skills",{}).get(f.relative_to(sk).as_posix())==sha(f.read_bytes()),"发现自定义同名技能，未覆盖。")
    if plain(target,True):
        has_program=plain(program,True)
        has_connection=plain(connection) or plain(legacy_connection)
        need(not (plain(connection) and plain(legacy_connection)),"存在两份历史来源配置，未覆盖。")
        need(prev.get("runtime") or not (has_program or has_connection),"已有其他安装目录或连接文件，未覆盖。")
    if plain(base/"sd.cmd"):need(prev.get("cmd")==sha((base/"sd.cmd").read_bytes()),"已有其他启动脚本，未覆盖。")
    original=cfg.read_bytes() if plain(cfg) else b""
    if a.uninstall:
        need(prev.get("section"),"没有可撤销的全局安装。")
        new=update_toml(original,"",prev["section"])
    else:
        node=runtime(a.node)
        section=entry(node,base,not a.no_hooks)
        new=update_toml(original,section,prev.get("section"))
    bak.mkdir()
    (bak/"runtime").mkdir()
    if original:put(bak/"config.toml.bak",original)
    stage=Path(tempfile.mkdtemp(prefix="install-",dir=base))
    stage_id=stage.stat(follow_symlinks=False)
    binding=None
    if not a.uninstall:
        build=stage/"runtime/SweetDream-Codex"
        build.mkdir(parents=True)
        for name in FILES:
            need(plain(CODE/name),"程序缺少文件 "+name)
            shutil.copyfile(CODE/name,build/name)
        deps=Path("node_modules/@obelisk-apps/cli")
        old=program/deps
        opt=CODE/deps if (CODE/deps/"package.json").is_file() else old
        optional=False
        if (opt/"package.json").is_file():
            need(json.loads((opt/"package.json").read_text("utf8"))["version"]=="0.5.0","整理器版本不匹配。")
            shutil.copytree(opt,build/deps)
            optional=True
        if plain(connection) or plain(legacy_connection):
            binding=json.loads((connection if connection.exists() else legacy_connection).read_bytes())
            need(isinstance(binding,dict),"原连接文件无效，未覆盖。")
        if a.bind_app or a.bind_library:
            need(a.bind_app and re.fullmatch(r"asdk_app_sites_[a-z0-9]{32}",a.bind_app) and
                 a.bind_library and re.fullmatch(r"[a-f0-9]{64}",a.bind_library),"请同时指定已核对的插件和账户指纹。")
            installed=Path.home()/"AppData/Local/Programs/OpenAI/Codex/bin/codex.exe"
            binary=Path(a.codex or (installed if installed.is_file() else shutil.which("codex.exe")) or "").resolve()
            need(plain(binary),"缺少 Codex 客户端。")
            need(not binding or (a.bind_app,a.bind_library)==(binding["app"],binding["library"]),"绑定不同，未合并到另一个账户。")
            binding={"codex":str(binary),"app":a.bind_app,"library":a.bind_library}
        if binding is not None:put(stage/"runtime/history-source.json",j(binding))
        names=["SKILL.md","agents/openai.yaml","references/access.md","references/research.md","references/archive.md"]
        skill_hash={}
        for name in names:
            src=ROOT/"resources/sweetdream"/name
            content=src.read_bytes()
            f=stage/"skill"/name
            f.parent.mkdir(parents=True,exist_ok=True)
            f.write_bytes(content)
            skill_hash[name]=sha(content)
        b=('@echo off\r\nsetlocal\r\n"'+str(node)+'" --experimental-strip-types --disable-warning=ExperimentalWarning "%~dp0runtime\\SweetDream-Codex\\global.mjs" %*\r\nexit /b %errorlevel%\r\n').encode("utf8")
        (stage/"sd.cmd").write_bytes(b)
        (stage/"managed.json").write_bytes(j({"version":VERSION,"runtime":True,"skills":skill_hash,"section":section,"cmd":sha(b)}))
        out=subprocess.run([str(node),"--experimental-strip-types","--disable-warning=ExperimentalWarning",str(build/"global.mjs"),"--tools"],capture_output=True,timeout=30)
        need(out.returncode==0 and len(json.loads(out.stdout))==8,"启动自检失败。")
        if a.from_notebook:
            need(not plain(book,True),"共享库已经存在，不能重新覆盖。")
            seed(Path(a.from_notebook).resolve(),stage/"notebook")
        elif plain(book,True) and plain(book/"state.sqlite"):
            # A consistent pre-upgrade copy, including original Markdown, before changing the installation.
            seed(book,bak/"notebook-before")
    items=[(program,"runtime/SweetDream-Codex")]
    if a.uninstall or binding is not None:items.append((connection,"runtime/history-source.json"))
    if a.from_notebook and not a.uninstall:items.append((book,"notebook"))
    items.extend([(sk,"skill"),(base/"sd.cmd","sd.cmd"),(manifest,"managed.json")])
    undo=[]
    try:
        if not a.uninstall:ensure(target)
        # Detach any already-running 0.11 client from its former automatic upload configuration.
        if plain(legacy_connection):
            previous=bak/"runtime/connection.json"
            legacy_connection.rename(previous)
            undo.append((previous,legacy_connection))
        for dst,item in items:
            if dst==book:need(not plain(book,True),"安装时出现另一个共享库，未覆盖。")
            if dst.exists():
                dst.rename(bak/item)
                undo.append((bak/item,dst))
            if not a.uninstall:
                (stage/item).rename(dst)
                undo.append((dst,stage/item))
        need((cfg.read_bytes() if cfg.exists() else b"")==original,"Codex 配置正在变更，已放弃本次安装。")
        if not a.uninstall and plain(book,True) and plain(book/"state.sqlite"):
            checked=subprocess.run([str(node),"--experimental-strip-types","--disable-warning=ExperimentalWarning",
                str(program/"global.mjs"),"--storage","migrate"],capture_output=True,timeout=300)
            need(checked.returncode==0 and json.loads(checked.stdout).get("verified"),
                 "本机研究库升级校验失败。请检查备份、正文、来源和引用。")
            print("SQLite notebook verified.")
        need((cfg.read_bytes() if cfg.exists() else b"")==original,"安装过程中 Codex 配置已变化。")
        if new!=original:put(cfg,new)
    except BaseException:
        for src,dst in reversed(undo):src.rename(dst)
        need(stage.name.startswith("install-") and plain(stage,True) and
             stage.resolve().parent==base.resolve() and os.path.samestat(stage_id,stage.stat(follow_symlinks=False)),
             "安装临时目录已变更，未执行清理。")
        shutil.rmtree(stage)
        raise
    if not a.uninstall:(stage/"runtime").rmdir()
    stage.rmdir()
    if not a.uninstall:print("SweetDream",VERSION,"local SQLite, global MCP enabled, history source:",bool(binding),"organizer:",optional)
    else:print("SweetDream global entry removed. Data and backups retained.")
    if not a.uninstall and not a.no_hooks:print("Review SessionStart and PostToolUse in Codex /hooks before use.")
    print("Backup:",bak)
    print("Library:",base/"data/notebooks/shared-v1")
if __name__=="__main__":
    try:main()
    except Exception as e:
        code=getattr(e,"winerror",None)
        if code in (32,33):message=f"Windows 错误 {code}，文件正被占用。请关闭占用安装文件或配置文件的程序后重试。"
        elif code==5:message="Windows 错误 5，访问被拒绝。请检查文件占用和当前用户的写入权限。"
        elif code:message=f"Windows 错误 {code}，请检查安装文件、配置和文件权限。"
        elif isinstance(e,SetupError):message=str(e)
        else:message="请检查安装文件、配置和当前用户的访问权限。"
        print("Setup failed:",type(e).__name__,message,file=sys.stderr)
        sys.exit(1)
