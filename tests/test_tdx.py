"""TDX 抓資料流程的測試：python3 -m unittest discover -s tests
git 與 fetch_tdx.py 都換成假的（用資料夾當遠端），不會連網路、也不會真的推送。"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))
import check_tdx  # noqa: E402

TW = 8 * 3600
DAY = 1796083200  # 某天 UTC 0 點


def at(hour):
    """台灣時間 hour 點的時間戳"""
    return DAY + 86400 + hour * 3600 - TW


def meta(minutes_old, now):
    return {"files": {check_tdx.DELAY: now - minutes_old * 60}, "updated": now}


class Check(unittest.TestCase):
    def test_fresh_and_stale(self):
        now = at(12)
        self.assertEqual(check_tdx.check(meta(44, now), {}, now)[0], 0)
        self.assertEqual(check_tdx.check(meta(46, now), {}, now)[0], 1)

    def test_ignores_meta_updated(self):
        now = at(12)  # updated 是剛剛，但誤點檔案兩小時沒動
        self.assertEqual(check_tdx.check(meta(120, now), {}, now)[0], 1)

    def test_missing_entry_is_a_problem(self):
        self.assertEqual(check_tdx.check({}, {}, at(12))[0], 1)
        self.assertEqual(check_tdx.check({"files": {}, "updated": at(12)}, {}, at(12))[0], 1)

    def test_night_is_not_judged(self):
        for h, want in [(0.9, 1), (1, 2), (3, 2), (4.9, 2), (5.4, 2), (5.6, 1)]:
            self.assertEqual(check_tdx.check(meta(300, at(h)), {}, at(h))[0], want, h)

    def test_relay_status(self):
        now = at(12)
        for status, want in [({"ok": False, "fails": 2, "reason": "fetch"}, 0), ({"ok": False, "fails": 3, "reason": "fetch"}, 1),
                             ({"ok": False, "fails": 1, "reason": "auth"}, 1), ({"ok": True, "fails": 0}, 0)]:
            self.assertEqual(check_tdx.check(meta(5, now), status, now)[0], want, status)

    def test_key_matches_fetch_tdx(self):
        import fetch_tdx
        self.assertEqual(check_tdx.DELAY, fetch_tdx.fname(fetch_tdx.JOBS[0][0]))


GIT = r"""#!/usr/bin/env bash
case "$1" in
  clone) [ -e "$T/no_clone" ] && exit 128; [ -d "$T/remote" ] || exit 128; cp -r "$T/remote" "${@: -1}"; mkdir "${@: -1}/.git" ;;
  ls-remote) [ -e "$T/no_clone" ] && exit 128; [ -d "$T/remote" ] || exit 2 ;;
  init) mkdir .git ;;
  push) echo push >> "$T/pushes"; [ -e "$T/no_push" ] && exit 1; rm -rf "$T/remote"; cp -r . "$T/remote"; rm -rf "$T/remote/.git" ;;
esac
"""
FETCH = """import json, os, sys
out, T = sys.argv[1], os.environ['T']
open(T + '/fetched', 'a').write('x')
open(out + '/half.json', 'w').write('{"half')  # 抓到一半的檔案
rc = int(os.environ.get('RC', 0))
if rc == 0: json.dump(json.load(open(T + '/new_meta.json')), open(out + '/meta.json', 'w')); os.rename(out + '/half.json', out + '/new.json')
sys.exit(rc)
"""


class Round(unittest.TestCase):
    """tools/tdx_round.sh"""

    def setUp(self):
        self.t = Path(tempfile.mkdtemp()); self.addCleanup(shutil.rmtree, self.t)
        (self.t / "bin").mkdir(); (self.t / "tools").mkdir()
        (self.t / "bin/git").write_text(GIT); (self.t / "bin/git").chmod(0o755)
        (self.t / "tools/fetch_tdx.py").write_text(FETCH)
        shutil.copy(ROOT / "tools/tdx_round.sh", self.t / "tools")
        # 測試不能受執行當下的時間影響（夜間不判斷）
        src = (ROOT / "tools/check_tdx.py").read_text(encoding="utf-8")
        (self.t / "tools/check_tdx.py").write_text(src.replace("time.time())\n", "%d)\n" % at(12)), encoding="utf-8")
        self.remote({"old.json": "1"}); self.meta(5)

    def remote(self, files):
        (self.t / "remote").mkdir(exist_ok=True)
        for k, v in files.items():
            (self.t / "remote" / k).write_text(v)

    def meta(self, minutes):
        (self.t / "new_meta.json").write_text(json.dumps(meta(minutes, at(12))))

    def run_round(self, rc=0):
        env = {**os.environ, "PATH": f"{self.t}/bin:{os.environ['PATH']}", "T": str(self.t), "REPO_URL": "fake", "RC": str(rc),
               "TDX_FAILS_FILE": str(self.t / "fails"), "GITHUB_STEP_SUMMARY": str(self.t / "summary")}
        return subprocess.run(["bash", "tools/tdx_round.sh"], cwd=self.t, env=env, capture_output=True, text=True)

    def files(self):
        return sorted(p.name for p in (self.t / "remote").iterdir())

    def status(self):
        return json.loads((self.t / "remote/status.json").read_text())

    def fails(self):
        return int((self.t / "fails").read_text())

    def test_success(self):
        r = self.run_round()
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(self.files(), ["meta.json", "new.json", "old.json", "status.json"])
        self.assertTrue(self.status()["ok"]); self.assertEqual(self.fails(), 0)

    def test_clone_failure_never_fetches_or_pushes(self):
        (self.t / "no_clone").touch()
        r = self.run_round()
        self.assertEqual(r.returncode, 1)
        self.assertEqual(self.files(), ["old.json"])  # 舊資料原封不動
        self.assertFalse((self.t / "pushes").exists()); self.assertFalse((self.t / "fetched").exists())
        self.assertIn("::warning", r.stdout); self.assertEqual(self.fails(), 1)

    def test_first_run_without_branch(self):
        shutil.rmtree(self.t / "remote")
        self.assertEqual(self.run_round().returncode, 0)
        self.assertIn("new.json", self.files())

    def test_fetch_failure_keeps_old_data_and_records_status(self):
        r = self.run_round(rc=1)
        self.assertEqual(r.returncode, 1)
        self.assertEqual(self.files(), ["old.json", "status.json"])  # 抓到一半的 half.json 沒有推上去
        self.assertEqual((self.status()["ok"], self.status()["reason"], self.status()["fails"]), (False, "fetch", 1))
        self.run_round(rc=1); self.assertEqual(self.status()["fails"], 2)
        self.assertIn("第 2 輪", (self.t / "summary").read_text())
        self.run_round(); self.assertTrue(self.status()["ok"]); self.assertEqual(self.fails(), 0)

    def test_auth_rejected(self):
        self.assertEqual(self.run_round(rc=3).returncode, 3)
        self.assertEqual(self.status()["reason"], "auth")

    def test_night_is_not_a_failure(self):
        self.run_round(rc=1)
        before = (self.t / "pushes").read_text()
        self.assertEqual(self.run_round(rc=2).returncode, 2)
        self.assertEqual(self.fails(), 1); self.assertEqual((self.t / "pushes").read_text(), before)

    def test_push_failure_is_visible_and_not_retried_with_old_data(self):
        (self.t / "no_push").touch()
        r = self.run_round()
        self.assertEqual(r.returncode, 1); self.assertIn("推不上", r.stdout)
        self.assertEqual((self.t / "pushes").read_text().split(), ["push"])

    def test_stale_delay_counts_as_failure_but_new_data_is_kept(self):
        self.meta(120)
        r = self.run_round()
        self.assertEqual(r.returncode, 1); self.assertIn("台鐵誤點已經 120 分鐘", r.stdout)
        self.assertIn("new.json", self.files())
        self.assertEqual((self.status()["reason"], self.status()["fails"]), ("stale", 1))

    def test_fail_count_continues_across_relay_runs(self):
        self.run_round(rc=1); self.run_round(rc=1)
        (self.t / "fails").unlink()  # 下一輪接力是全新的機器
        self.run_round(rc=1); self.assertEqual(self.fails(), 3)


if __name__ == "__main__":
    unittest.main()
