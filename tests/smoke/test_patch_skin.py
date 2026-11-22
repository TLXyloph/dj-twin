"""Tests for scripts/patch_skin.py. Run: .venv/bin/python -I tests/smoke/test_patch_skin.py"""
import glob
import os
import shlex
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPT = os.path.join(HERE, "..", "..", "scripts", "patch_skin.py")
NAMES = os.path.join(HERE, "..", "..", "scripts", "skin_attributes.txt")
DEPLOY = os.path.join(HERE, "..", "..", "scripts", "deploy_mapping.sh")
SAMPLE = (
    '<skin>\n'
    '  <attributes>\n'
    '      <attribute config_key="[PhraseCounter],enabled">1</attribute>\n'
    '      <attribute config_key="[PhraseCounter],brake_out_deck1">0</attribute>\n'
    '      <attribute config_key="[PhraseCounter],brake_out_deck2">0</attribute>\n'
    '      <attribute config_key="[PhraseCounter],brain_owner">0</attribute>\n'
    '  </attributes>\n'
    '</skin>\n'
)


def run(*args):
    return subprocess.run([sys.executable, "-I", SCRIPT, *args], capture_output=True, text=True)


def wanted():
    with open(NAMES) as f:
        return [l.strip().split(",", 1)[1] for l in f if l.strip()]


class PatchSkin(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.skin = os.path.join(self.tmp.name, "skin.xml")
        with open(self.skin, "w") as f:
            f.write(SAMPLE)

    def tearDown(self):
        self.tmp.cleanup()

    def read(self):
        with open(self.skin) as f:
            return f.read()

    def baks(self):
        return glob.glob(self.skin + ".bak-*")

    def test_list_has_20_names(self):
        self.assertEqual(len(wanted()), 20)

    def test_check_lists_the_16_missing(self):
        r = run(self.skin, "--check")
        self.assertEqual(r.returncode, 1)
        missing = [w for w in wanted() if w in r.stdout.split()]
        self.assertEqual(len(missing), 16)
        self.assertNotIn("brain_owner", r.stdout.split())
        self.assertEqual(self.read(), SAMPLE)
        self.assertEqual(self.baks(), [])

    def test_patch_adds_16_lines_after_the_last_one(self):
        r = run(self.skin)
        self.assertEqual(r.returncode, 0, r.stderr)
        lines = self.read().splitlines(True)
        self.assertEqual(len(lines), len(SAMPLE.splitlines()) + 16)
        self.assertEqual(lines[:6], SAMPLE.splitlines(True)[:6])
        self.assertEqual(lines[-2:], SAMPLE.splitlines(True)[-2:])
        self.assertEqual(lines[6], '      <attribute config_key="[PhraseCounter],cmd_knob_deck1">0</attribute>\n')
        self.assertEqual(len(self.baks()), 1)
        with open(self.baks()[0]) as f:
            self.assertEqual(f.read(), SAMPLE)

    def test_second_patch_changes_nothing(self):
        run(self.skin)
        once = self.read()
        r = run(self.skin)
        self.assertEqual(r.returncode, 0)
        self.assertEqual(self.read(), once)
        self.assertEqual(len(self.baks()), 1)

    def test_check_passes_after_patching(self):
        run(self.skin)
        self.assertEqual(run(self.skin, "--check").returncode, 0)

    def test_deploy_hint_is_a_runnable_command(self):
        # Only deploy_mapping.sh's hint line runs (the script itself runs these tests), with paths that need quoting.
        with open(DEPLOY, encoding="utf-8") as f:
            hint = [l for l in f if l.strip().startswith("echo") and "patch_skin.py" in l]
        self.assertEqual(len(hint), 1, hint)
        root = os.path.join(self.tmp.name, "my repo")
        skin = os.path.join(self.tmp.name, "Application Support", "skin.xml")
        out = subprocess.run(["bash", "-c", hint[0]], env={"ROOT": root, "SKIN": skin}, capture_output=True,
                             text=True).stdout
        self.assertIn("with Mixxx closed: ", out)
        cmd = shlex.split(out.split("with Mixxx closed: ", 1)[1])
        self.assertEqual(cmd, ["python3", "-I", os.path.join(root, "scripts", "patch_skin.py"), skin])


def tests(suite):
    for t in suite:
        if isinstance(t, unittest.TestSuite):
            yield from tests(t)
        else:
            yield t


if __name__ == "__main__":
    good = True
    for t in tests(unittest.defaultTestLoader.loadTestsFromTestCase(PatchSkin)):
        r = unittest.TestResult()
        t.run(r)
        ok = r.wasSuccessful()
        good = good and ok
        print(("ok   " if ok else "FAIL ") + t.id().split(".")[-1])
        for _, tb in r.failures + r.errors:
            print(tb)
    print("ALL OK" if good else "FAILURES")
    sys.exit(0 if good else 1)
