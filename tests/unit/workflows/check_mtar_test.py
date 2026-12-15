"""Exercise the release gate with small, in-memory MBT-shaped archives."""
import io
import json
import subprocess
import sys
import tempfile
import unittest
import warnings
import zipfile
from pathlib import Path

CHECK = Path(__file__).resolve().parents[3] / "scripts/ci/check-mtar.py"
SERVER = "arc1-mcp-server/data.zip"


def archive(entries):
    data = io.BytesIO()
    with zipfile.ZipFile(data, "w") as target:
        for path, content in entries:
            target.writestr(path, content)
    return data.getvalue()


class CheckMtar(unittest.TestCase):
    def check(self, *, extra=(), outer=(), omit="", version="1.2.3", damage=False):
        files = [
            ("package.json", json.dumps({"version": version})),
            ("package-lock.json", "{}"),
            ("bin/start-cf.sh", "exec node dist/index.js"),
            ("dist/index.js", "runtime"),
        ]
        payload = archive([(k, v) for k, v in files if k != omit] + list(extra))
        if damage:
            # Keep the outer CRC valid and break only the nested file.
            payload = payload.replace(b"runtime", b"damaged")
        entries = [
            ("META-INF/MANIFEST.MF", "manifest"),
            ("META-INF/mtad.yaml", "version: 1.2.3"),
            ("xs-security.json", "{}"),
            (SERVER, payload),
        ]
        with tempfile.TemporaryDirectory() as root:
            directory = Path(root) / "mta_archives"
            directory.mkdir()
            (directory / "arc1-mcp_1.2.3.mtar").write_bytes(archive(entries + list(outer)))
            return subprocess.run([sys.executable, CHECK, "1.2.3"], cwd=root, capture_output=True, text=True)

    def test_base_archive(self):
        result = self.check()
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_unexpected_outer_files(self):
        for path in [".env", "arc1-ui-router/data.zip"]:
            with self.subTest(path=path):
                self.assertNotEqual(self.check(outer=[(path, "")]).returncode, 0)

    def test_private_files_at_any_depth(self):
        for path in [".env.local", "src/.NPMRC", "local/cookies.txt", "a/b/service-key.json",
                     "a/cert.PEM", ".arc1.json", "local/settings.mtaext"]:
            with self.subTest(path=path):
                self.assertNotEqual(self.check(extra=[(path, "")]).returncode, 0)

    def test_incomplete_or_corrupt_payload(self):
        for changes in [dict(omit="dist/index.js"), dict(version="1.2.4"), dict(damage=True)]:
            with self.subTest(changes=changes):
                self.assertNotEqual(self.check(**changes).returncode, 0)

    def test_duplicate_path(self):
        with warnings.catch_warnings():
            warnings.filterwarnings("ignore", "Duplicate name")
            for key, name in [("outer", SERVER), ("extra", "package.json")]:
                with self.subTest(path=name):
                    self.assertNotEqual(self.check(**{key: [(name, "{}")]}).returncode, 0)


if __name__ == "__main__":
    unittest.main()
