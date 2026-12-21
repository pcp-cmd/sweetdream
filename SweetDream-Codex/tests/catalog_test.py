"""Small local fixtures: changed originals, same bytes, failed batches, distinct versions."""
import unittest, tempfile, sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import catalog as c
class TestDirectory(unittest.TestCase):
    def test_only_explicit_math_projects(self):
        from unittest.mock import patch
        with tempfile.TemporaryDirectory() as d:
            root=Path(d).resolve()
            for name in ['A','B','C']:
                (root/name).mkdir()
                (root/name/'file.md').write_bytes(name.encode())
            (root/'note.md').write_bytes(b'private')
            source={'label':'研究','path':str(root),'format':'folder'}
            def scan(names):
                return c.scan({'version':1,'roots':[{**source,'folders':names}]})[0]
            # Failing on any access outside the two named children also
            # catches "enumerate everything and filter later".
            original=Path.iterdir
            def selected(p):
                self.assertIn(p,(root/'A',root/'B'))
                return original(p)
            with patch.object(Path,'iterdir',selected):
                rows=scan(['B','A'])
                self.assertEqual([v['where'][0]['path'] for v in rows.values()],['A/file.md','B/file.md'])
                (root/'D').mkdir()
                (root/'D'/'another.md').write_bytes(b'new')
                self.assertEqual(scan(['A','B']),rows)
                for invalid in ([],[''],['.'],['..'],['a','A'],['.obsidian'],['a/b'],['..\\nested'],['F:'],['.. '],[None],'A',None):
                    with self.assertRaises(ValueError):scan(invalid)
                with self.assertRaises(FileNotFoundError):scan(['missing'])
                source['format']='math'
                with self.assertRaises(ValueError):scan(['A'])
    def test_related_images_only(self):
        with tempfile.TemporaryDirectory() as d:
            q=Path(d).resolve()
            c.write(q/'笔记.md','![](<图片/g(x) 曲线.png>)\n![[b.jpg|120]]\n![](abc%20def.gif)\n![](https://example.invalid/c.png)\n![](../另一个库/other.webp)\n![[双份.jpg]]')
            (q/'图片').mkdir()
            (q/'另一个目录').mkdir()
            for name in ['图片/g(x) 曲线.png','b.jpg','abc def.gif','c.png','other.webp','另一个目录/g(x) 曲线.png','另一个目录/双份.jpg','图片/双份.jpg']:
                (q/name).write_bytes(b'example')
            self.assertEqual({p.relative_to(q).as_posix() for p in c.math_notes(q)},{'笔记.md','图片/g(x) 曲线.png','b.jpg','abc def.gif'})
    def test_views_and_changed_interpretation(self):
        with tempfile.TemporaryDirectory() as folder:
            q=Path(folder).resolve()
            data=q/'sd';live=data/'catalog/current'
            a=q/'first';b=q/'mirror';a.mkdir();b.mkdir()
            item=a/'old_form.md';mirror=b/'新名.md';page=a/'view.md'
            item.write_bytes(b'original');mirror.write_bytes(item.read_bytes())
            page.write_bytes(b'pointer to an original')
            src=q/'roots.json'
            c.write(src,c.pack({'version':1,'roots':[{'label':p.name,'path':str(p),'format':'markdown'}for p in (a,b)]}))
            draft={'sha256':c.sha(item.read_bytes()),'method':'正文','summary':'两个条件各自成立。'}
            via={'sha256':c.sha(page.read_bytes()),'method':'指向','ref':draft['sha256'],'via':'阅读副本','summary':draft['summary']}
            changes=q/'batch.jsonl'
            def edit(*lines):
                changes.write_text(c.jsonlines(lines),encoding='utf8')
                return c.run(data,'build',changes=changes)
            c.run(data,'build',src)
            with self.assertRaises(ValueError):edit(via)
            with self.assertRaises(ValueError):edit(draft,{**via,'summary':'两个条件同时成立。'})
            self.assertEqual(edit(via,draft)['pending'],0)
            self.assertIn('old_form.md',next((live/'条目').glob('*.md')).read_text('utf8'))
            self.assertIn('新名.md',next((live/'同版').glob('*.md')).read_text('utf8'))
            changed='两个条件分别成立，同时成立仍待核对。'
            edit({**draft,'previous':draft['summary'],'summary':changed})
            self.assertEqual([r['summary']for r in c.lines(live/'位置.jsonl')],[changed,changed])
            self.assertIn(changed,next((live/'同版').glob('*.md')).read_text('utf8'))
            next((live/'同版').glob('*.md')).write_text('手工变更',encoding='utf8')
            self.assertFalse(c.run(data,'check')['current'])
            c.run(data,'build')
            self.assertTrue(c.intact(live))
            item.rename(q/'hold1.md')
            self.assertEqual(c.run(data,'build')['pending'],0)
            mirror.rename(q/'hold2.md')
            self.assertEqual(c.run(data,'build')['pending'],1)
            self.assertNotIn(changed,next((live/'条目').glob('*.md')).read_text('utf8'))
            (q/'hold1.md').rename(item)
            self.assertEqual(c.run(data,'build')['pending'],2)
            self.assertEqual(edit({**draft,'summary':changed})['pending'],0)
            self.assertEqual([r['summary']for r in c.lines(live/'位置.jsonl')],[changed,changed])
    def test_private_editions(self):
        with tempfile.TemporaryDirectory() as folder:
            tmp=Path(folder).resolve()
            vault=tmp/'本地数学资料'
            vault.mkdir()
            item=vault/'A 与 B (17) #1.md'
            item.write_bytes('早期试算'.encode())
            (vault/'同版.md').write_bytes(item.read_bytes())
            (vault/'图片.png').write_bytes(b'not a note')
            (vault/'.obsidian').mkdir()
            (vault/'.obsidian'/'hidden.md').write_bytes(b'excluded')
            sources=tmp/'config.json'
            c.write(sources,c.pack({'version':1,'roots':[{'path':str(vault),'label':'笔记','format':'markdown'}]}))
            data=tmp/'sd'
            live=data/'catalog/current'
            first=c.run(data,'build',sources)
            self.assertEqual((first['locations'],first['unique'],first['pending']),(2,1,1))
            note={'sha256':c.sha(item.read_bytes()),'method':'正文','summary':'先固定端点再求交，第二轮改变了端点。'}
            def change(*rows):
                path=tmp/'edits.jsonl'
                path.write_text(c.jsonlines(rows),encoding='utf8')
                return c.run(data,'build',changes=path)
            self.assertEqual(change(note)['pending'],0)
            self.assertEqual(change(note)['edited'],0)
            current=(live/'位置.jsonl').read_bytes()
            rev={**note,'previous':note['summary'],'summary':'先求交后固定端点，前一轮的交集仍非空。'}
            for faulty in [{**rev,'previous':'另一条'},{**rev,'summary':'甲\n乙'},{**rev,'summary':'适用领域只限于甲'},{**rev,'summary':'a'*97}]:
                with self.assertRaises(ValueError):change(faulty)
            with self.assertRaises(ValueError):change(rev,{**note,'sha256':'1'*64})
            self.assertEqual((live/'位置.jsonl').read_bytes(),current)
            self.assertEqual(change(rev)['edited'],1)
            self.assertTrue(c.run(data,'check')['current'])
            item.write_text('本次条件已经变化',encoding='utf8')
            self.assertFalse(c.run(data,'check')['current'])
            self.assertEqual(c.run(data,'build')['pending'],1)
            fresh=list(c.lines(live/'待概括.jsonl'))
            self.assertEqual(fresh[0]['where'][0]['path'],item.name)
            self.assertNotEqual(fresh[0]['summary'],rev['summary'])
            self.assertEqual(item.read_text(encoding='utf8'),'本次条件已经变化')
            self.assertIn('%23',next((live/'条目').glob('*.md')).read_text(encoding='utf8'))
            self.assertFalse(c.valid_path('../跳出目录.md'))
if __name__=='__main__':unittest.main()
