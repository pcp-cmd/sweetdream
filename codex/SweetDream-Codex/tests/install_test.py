"""Windows installer and actual user entry points in disposable profiles."""
import json, os, sqlite3, subprocess, sys, tempfile, tomllib, unittest
from contextlib import closing
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


@unittest.skipUnless(os.name == "nt", "Windows user installation")
class Installer(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="sd-local-test-")
        self.addCleanup(self.tmp.cleanup)
        self.p = Path(self.tmp.name) / "试用 用户"
        self.base = self.p / "AppData/Local/SweetDream"
        self.book = self.base / "data/notebooks/shared-v1"
        self.cfg = self.p / ".codex/config.toml"
        self.cfg.parent.mkdir(parents=True)
        self.cfg.write_text("[unrelated]\nuntouched=true\n", encoding="utf8")

    def install(self, *args, profile=None, ok=True):
        proc = subprocess.run([sys.executable, "-B", "-X", "utf8", str(ROOT / "install-global.py"),
                               "--profile-test", str(profile or self.p), *map(str, args)],
                              capture_output=True, timeout=80)
        self.assertEqual(proc.returncode == 0, ok, proc.stderr.decode("utf8", errors="replace"))

    def cli(self, *args, data=None, ok=True, profile=None):
        base = profile / "AppData/Local/SweetDream" if profile else self.base
        proc = subprocess.run([str(base / "sd.cmd"), *map(str, args)], cwd=self.tmp.name,
                              input=json.dumps(data or {}, ensure_ascii=False).encode(),
                              capture_output=True, timeout=45)
        self.assertEqual(proc.returncode == 0, ok, proc.stderr.decode("utf8", errors="replace"))
        return json.loads(proc.stdout or proc.stderr)

    def test_fresh_install_reopen_offline_cold_restore_and_uninstall(self):
        self.install()
        self.assertTrue(self.cli("--storage", "check")["empty"])
        self.assertEqual(len(self.cli("--tools")), 8)
        self.assertFalse((self.base/"runtime/history-source.json").exists())
        a = self.cli("dream_start", data={"question": "跨会话"})
        n = self.cli("dream_note", data={"run":a["run"], "checkpoint":"甲", "text":"本机笔记"})
        self.cli("dream_stop", data={"run":a["run"], "checkpoint":"乙"})
        mirror = Path(n["path"])
        mirror.unlink()
        self.assertEqual(self.cli("--storage","check")["mirrors"]["missing"], 1)
        self.assertEqual(self.cli("--storage","mirrors")["mirrors"]["missing"], 0)
        self.assertIn("本机笔记",mirror.read_text("utf8"))
        saved = self.p / "离线 备份.sqlite"
        info = self.cli("--storage", "backup", saved)
        fresh = self.p.parent/"另一 用户"
        self.install(profile=fresh)
        restored = self.cli("--storage","restore",saved,profile=fresh)
        self.assertEqual(info["contentHash"],restored["contentHash"])
        self.cli("--storage","restore",saved,profile=fresh,ok=False)
        b = self.cli("dream_start", data={"resume":a["goal"]["id"]}, profile=fresh)
        self.assertEqual(b["goal"]["checkpoint"],"乙")
        self.assertEqual(self.cli("dream_memory", data={"run":b["run"],"view":"checkpoints"},
                                  profile=fresh)["checkpoints"][0]["body"],"甲")
        self.assertEqual(self.cli("dream_memory",data={"run":b["run"],"id":n["id"]},profile=fresh)["text"],"本机笔记")
        self.install("--uninstall")
        self.assertTrue((self.book/"state.sqlite").exists())
        self.assertEqual(tomllib.loads(self.cfg.read_text("utf8")), {"unrelated":{"untouched":True}})

    def test_upgrade_preserves_ids_edited_copy_configuration_and_cloud_detachment(self):
        self.install()
        a = self.cli("dream_start",data={"question":"旧版"})
        n = self.cli("dream_note",data={"run":a["run"],"text":"原文","checkpoint":"断点"})
        self.cli("dream_stop",data={"run":a["run"]})
        cfg = self.cfg.read_bytes()
        dbfile = self.book/"state.sqlite"
        with closing(sqlite3.connect(dbfile)) as db:
            db.executescript("DROP TABLE history_source; DROP TABLE description_history;"
                             "DROP TABLE note_documents; PRAGMA user_version=0;")
        old = self.base/"runtime/connection.json"
        old.write_text(json.dumps({"codex":"fixture","app":"asdk_app_sites_"+"a"*32,"library":"1"*64}),"utf8")
        original = Path(n["path"]).read_bytes()
        Path(n["path"]).write_bytes(b"private edit")
        self.install(ok=False)
        self.assertTrue(old.exists())
        self.assertEqual(Path(n["path"]).read_bytes(), b"private edit")
        self.assertEqual(self.cfg.read_bytes(),cfg)
        Path(n["path"]).write_bytes(original)
        self.install()
        self.assertFalse(old.exists())
        self.assertTrue((old.parent/"history-source.json").exists())
        self.assertEqual(self.cfg.read_bytes(),cfg)
        snapshots=list((self.base/"backups").glob("*/notebook-before/state.sqlite"))
        self.assertEqual(len(snapshots),1)
        with closing(sqlite3.connect(snapshots[0].as_uri()+"?mode=ro",uri=True)) as pre:
            self.assertEqual(pre.execute("PRAGMA user_version").fetchone()[0],0)
        self.assertTrue((snapshots[0].parents[1]/"runtime/connection.json").exists())
        Path(n["path"]).write_bytes(b"private edit after upgrade")
        self.install()
        item = self.cli("dream_memory",data={"topic":a["goal"]["id"],"id":n["id"]})
        self.assertEqual(item["text"],"原文")
        self.assertTrue(item["edited"])
        self.assertEqual(Path(n["path"]).read_bytes(),b"private edit after upgrade")
        self.assertTrue(self.cli("dream_sync")["verified"])
        self.install("--from-notebook",self.book,ok=False)
        self.assertEqual(self.cli("dream_status",data={"id":a["goal"]["id"]})["checkpoint"],"断点")


if __name__ == "__main__":
    unittest.main()
