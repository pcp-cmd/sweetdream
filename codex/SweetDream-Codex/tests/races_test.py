"""Deterministic interleavings of two catalog builders, without timers or real user data."""
import sys, tempfile, unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import catalog as c

class CatalogRace(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        base=Path(tmp.name).resolve()
        self.data=base/'data'
        self.docs=base/'docs'
        self.docs.mkdir()
        (self.docs/'a.md').write_bytes(b'first')
        src=base/'roots.json'
        c.write(src,c.pack({'version':1,'roots':[{'label':'资料','path':str(self.docs),'format':'markdown'}]}))
        c.run(self.data,'build',src)
        self.batch=base/'update.jsonl'
        c.write(self.batch,c.pack(dict(sha256=c.sha(b'first'),method='正文',summary='已核对原件。'))+'\n')

    def interleave(self,action):
        scan=c.scan
        def during_scan(spec):
            result=scan(spec)
            with patch.object(c,'scan',scan):
                c.run(self.data,'build',changes=self.batch)
            return result
        with patch.object(c,'scan',during_scan):
            return c.run(self.data,action)

    def test_rebuild_cannot_overwrite_concurrent_caption(self):
        (self.docs/'b.md').write_bytes(b'second')
        with self.assertRaisesRegex(ValueError,'目录已被另一进程更新'):
            self.interleave('build')
        info=c.run(self.data,'check')
        self.assertTrue(info['current'])
        self.assertEqual((info['unique'],info['pending']),(2,1))

    def test_noop_build_detects_edition_changed_during_scan(self):
        with self.assertRaisesRegex(ValueError,'目录已被另一进程更新'):
            self.interleave('build')
        self.assertEqual(c.run(self.data,'check')['pending'],0)

    def test_check_does_not_certify_a_superseded_edition(self):
        self.assertFalse(self.interleave('check')['current'])
        self.assertTrue(c.run(self.data,'check')['current'])

