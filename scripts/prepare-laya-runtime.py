"""Materialize a project-owned CPython runtime from python.org, with no global sites."""
import base64
import hashlib
import io
import json
from pathlib import Path
import urllib.request
import zipfile

root = Path(__file__).resolve().parents[1]
destination = root / "runtime" / "laya-python"
url = "https://www.python.org/ftp/python/3.11.9/python-3.11.9-embed-amd64.zip"
expected = base64.b64decode("AJ1r9+Oy3co9eE+gn5D+VDNtW2Dw4PMFw39AC/g8/Ts=").hex()
destination.mkdir(parents=True, exist_ok=True)
if not (destination / "python.exe").exists():
    with urllib.request.urlopen(url, timeout=60) as response:
        archive = response.read()
    if hashlib.sha256(archive).hexdigest() != expected:
        raise RuntimeError("Official embedded Python checksum mismatch")
    with zipfile.ZipFile(io.BytesIO(archive)) as bundle:
        for name in bundle.namelist():
            target = (destination / name).resolve()
            if not target.is_relative_to(destination.resolve()):
                raise RuntimeError("Unexpected archive path")
        bundle.extractall(destination)
(destination / "Lib" / "site-packages").mkdir(parents=True, exist_ok=True)
(destination / "python311._pth").write_text("python311.zip\n.\nLib/site-packages\nimport site\n", encoding="utf-8")
(destination / "runtime-source.json").write_text(json.dumps({"source": url, "sha256": expected,
    "version": "3.11.9", "global_site_packages": False}, indent=2), encoding="utf-8")
print(json.dumps({"ok": True, "python": str(destination / "python.exe"), "global_site_packages": False}))
