"""Synthetic snapshots; no user settings, remote accounts or personal data."""
import contextlib, sqlite3, sys, tempfile, unittest, uuid
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import archive as a, catalog as c
from archive_index import load

def init(data,root):
    root.mkdir()
    (root/"研究树").mkdir()
    (root/"原始资料").mkdir()
    raw=root/"检索数据"
    raw.mkdir()
    for name in ["原件清单","证据包成员清单","语料"]:(raw/(name+".jsonl")).touch()
    with contextlib.closing(sqlite3.connect(raw/"research-index.sqlite")) as db:
        db.executescript("""create table documents(id text primary key,path text,title text,branch text,kind text,rounds text,aliases text,origin text);
         create table chunks(id text primary key,doc_id text,start_line integer,end_line integer,heading text,body text);""")
    c.write(raw/"统计.json",c.pack(dict(original_files=0,unique_originals=0,original_bytes=0,documents=0,chunks=0,sources={})))
    homepage="# 保留入口\n"
    c.write(root/"00 从这里开始.md",homepage)
    mixed=root.parent/"mixed"
    (mixed/"math").mkdir(parents=True)
    (mixed/"other").mkdir()
    c.write(mixed/"other"/"private.md","outside-sentinel")
    source=data.parent/"init.json"
    c.write(source,c.pack({"version":1,"roots":[
        dict(label="桌面原件",format="snapshot",path=str(root)),
        dict(label="混合库",path=str(mixed),format="markdown",folders=["math"])]}))
    captions=data.parent/"captions.jsonl"
    c.write(captions,c.pack(dict(sha256=c.sha(homepage.encode()),method="正文",summary="原始的本机库入口。"))+"\n")
    c.run(data,"build",source=source,changes=captions)
    assert c.run(data,"check")["current"]

class Delivery(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        base=Path(self.temp.name).resolve()
        self.data=base/"data"
        self.root=base/"gap"
        self.topic=str(uuid.uuid4())
        home=self.data/"notebooks"/"shared-v1"
        home.mkdir(parents=True)
        with contextlib.closing(sqlite3.connect(home/"state.sqlite")) as db:
            db.execute("create table topics (id text primary key)")
            db.execute("insert into topics values (?)",(self.topic,))
            db.commit()
        init(self.data,self.root)
        self.args=self.data,self.topic
        self.prefix=self.root/"原始资料"/"SweetDream"/"批次一"
        self.raw=self.root/"检索数据"
        self.cue="同一个交点的两个选择产生不同结果。"
        self.body=("# 测试标题\r\n\r\n"+"一行式子。\r\n"*580+"~~~md\n# 示例标题\n~~~\n结束").encode()
    def queue(self,name="A.md",body=None,other=()):
        items=[({"path":name,"cue":self.cue},body if body is not None else self.body),*other]
        return a.enqueue(*self.args,a.packet(self.topic,"批次一",items))
    def verify(self,n):
        checked=a.verify(*self.args)
        self.assertEqual(checked["locations"],n)
        self.assertEqual(checked["pending"],0)
        state=c.run(self.data,"check")
        self.assertTrue(state["current"],state)
        self.assertEqual(state["pending"]+state["unresolved"],0)
        return checked
    def test_search_alias_empty_repeat_and_name_conflict(self):
        a.bind(*self.args,"桌面原件")
        self.queue(other=[({"path":"附件/空.txt","cue":"原件没有文字。","kind":"附表"},b"")])
        self.queue("B.md")
        with self.assertRaises(ValueError):self.queue(body=b"different")
        self.assertEqual(a.flush(*self.args)["added"],3)
        self.assertEqual((self.prefix/"A.md").read_bytes(),self.body)
        self.assertEqual(self.verify(3)["unique"],2)
        self.assertEqual(load(self.raw/"统计.json")["documents"],1)
        self.assertEqual((self.root/"00 从这里开始.md").read_text("utf8").count("后续研究"),1)
        self.queue()
        self.assertEqual(a.flush(*self.args)["unchanged"],1)
        with self.assertRaises(ValueError):self.queue(body=b"changed")
        self.queue("C.md",b"more")
        self.assertEqual(a.flush(*self.args)["added"],1)
        self.verify(4)
    def test_wrong_topic_rebinding_unsafe_input_and_explicit_mixed_scope(self):
        with self.assertRaises(ValueError):a.bind(self.data,str(uuid.uuid4()),"桌面原件")
        with self.assertRaises(ValueError):a.bind(*self.args,"无关")
        with self.assertRaises(ValueError):a.bind(*self.args,"混合库")
        with self.assertRaises(ValueError):a.bind(*self.args,"混合库","other")
        a.bind(*self.args,"混合库","math")
        with self.assertRaises(ValueError):a.bind(*self.args,"桌面原件")
        for v in ("../bad.md","nested/.secret.md","NUL.md","x\\etc.md","z.md:ads","bad.txt","CON.md"):
            with self.assertRaises(ValueError):self.queue(v)
        for body in (b"",b" ",b"sd8_"+b"x"*30,b"binary\0null",b"token=not-a-secret"):
            with self.assertRaises(ValueError):self.queue(body=body)
        self.cue="适用领域是某种理论。"
        with self.assertRaises(ValueError):self.queue()
        self.cue="记录两个选择之间的影响。"
        self.queue()
        a.flush(*self.args)
        self.verify(1)
        self.assertFalse(self.prefix.exists())
        self.assertTrue((self.root.parent/"mixed"/"math"/"SweetDream 研究稿"/"批次一"/"A.md").exists())
        self.assertNotIn("private.md",(self.data/"catalog/current/位置.jsonl").read_text("utf8"))
    def test_rollback_and_retry(self):
        a.bind(*self.args,"桌面原件")
        self.queue()
        before={p:c.fingerprint(p) for p in self.raw.iterdir()}
        rename=Path.rename
        def fail(path,target):
            if path.name.startswith("incoming-"):raise OSError("test publication fault")
            return rename(path,target)
        with patch.object(Path,"rename",fail),self.assertRaises(OSError):a.flush(*self.args)
        self.assertFalse((self.prefix/"A.md").exists())
        self.assertEqual(before,{p:c.fingerprint(p) for p in self.raw.iterdir()})
        self.assertTrue(c.run(self.data,"check")["current"])
        self.assertEqual(a.flush(*self.args)["added"],1)
        self.verify(1)
    def test_tamper_or_moved_input(self):
        a.bind(*self.args,"桌面原件")
        folder=self.root.parent/"drafts"
        folder.mkdir()
        p=folder/"first.md"
        p.write_bytes(self.body)
        manifest=folder/"m.json"
        c.write(manifest,c.pack(dict(round="批次一",files=[dict(path=p.name,sha256=c.sha(self.body),cue=self.cue)])))
        p.write_bytes(b"changed")
        with self.assertRaises(ValueError):a.stage(*self.args,folder,manifest)
        p.write_bytes(self.body)
        a.stage(*self.args,folder,manifest)
        p.write_bytes(b"changed after sealing")
        (self.raw/"语料.jsonl").write_bytes(b"tamper")
        with self.assertRaises(ValueError):a.flush(*self.args)
        self.assertFalse((self.prefix/p.name).exists())
        (self.raw/"语料.jsonl").write_bytes(b"")
        a.flush(*self.args)
        self.assertEqual((self.prefix/p.name).read_bytes(),self.body)
        self.verify(1)
        (self.prefix/p.name).write_bytes(b"manual changes")
        with self.assertRaises(ValueError):a.verify(*self.args)

if __name__=="__main__":
    if len(sys.argv)>1 and sys.argv[1]=="fixture":init(Path(sys.argv[2]),Path(sys.argv[3]))
    else:unittest.main()
