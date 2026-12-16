"""Verify the base Cloud Foundry release archive without extracting it."""
import io
import json
import re
import sys
import zipfile
from pathlib import Path, PurePosixPath

SERVER = "arc1-mcp-server/data.zip"
BASE = {"META-INF/MANIFEST.MF", "META-INF/mtad.yaml", "xs-security.json", SERVER}
RUNTIME = {"bin/start-cf.sh", "dist/index.js", "package.json", "package-lock.json"}


def files(archive):
    names = archive.namelist()
    if len(set(names)) != len(names):
        raise SystemExit("Duplicate ZIP entry")
    damaged = archive.testzip()
    if damaged:
        raise SystemExit(f"Corrupt ZIP entry: {damaged}")
    return {entry.filename for entry in archive.infolist() if not entry.is_dir()}


def private_file(path):
    name = PurePosixPath(path).name.lower()
    return (
        name.startswith((".arc1", "default-env", "cookies.txt"))
        or ".env" in name or ".npmrc" in name
        or (name.endswith(".json") and ("key" in name or name.startswith(".mcp")))
        or "service-key" in name
        or name.endswith((".key", ".pem", ".p12", ".pfx", ".pse", ".jks", ".keystore", ".mtaext"))
    )


def check(version):
    if not re.fullmatch(r"\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.+-]+)?", version):
        raise SystemExit("Expected a release version")
    path = Path(f"mta_archives/arc1-mcp_{version}.mtar")
    with zipfile.ZipFile(path) as outer:
        if files(outer) != BASE:
            raise SystemExit("Expected only the base server, MTA metadata and xs-security.json")
        payload = outer.read(SERVER)
    with zipfile.ZipFile(io.BytesIO(payload)) as server:
        names = files(server)
        if missing := RUNTIME - names:
            raise SystemExit(f"Missing runtime files: {sorted(missing)}")
        for name in names:
            if private_file(name):
                raise SystemExit(f"Denied server file: {name}")
        if json.loads(server.read("package.json"))["version"] != version:
            raise SystemExit("Server package version does not match the release")
    print(f"Verified {path} with {len(names)} server files")


if __name__ == "__main__":
    check(sys.argv[1])
