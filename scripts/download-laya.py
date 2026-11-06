"""Install only the pinned official multilingual checkpoint, verifying Hub hashes."""
import hashlib
import json
from pathlib import Path
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
MODEL = "convaiinnovations/laya-multilingual"
REVISION = "1720e3e3357cfe1e281542e223f8273b0890ca34"
DESTINATION = ROOT / "runtime" / "laya-model"


def fetch_json(url):
    with urllib.request.urlopen(url, timeout=60) as response:
        return json.load(response)


def main():
    metadata = fetch_json(f"https://huggingface.co/api/models/{MODEL}/revision/{REVISION}?blobs=true")
    if metadata["sha"] != REVISION or metadata.get("cardData", {}).get("license") != "apache-2.0":
        raise RuntimeError("Official model revision or license did not match")
    manifest = {"repository": "https://github.com/NandhaKishorM/laya", "model": MODEL,
                "revision": REVISION, "license": "Apache-2.0", "files": []}
    for entry in metadata["siblings"]:
        relative = entry["rfilename"]
        if relative == ".gitattributes":
            continue
        target = DESTINATION / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        expected = entry.get("lfs", {}).get("sha256")
        size = entry.get("size", entry.get("lfs", {}).get("size", 0))
        if not target.exists() or target.stat().st_size != size or (expected and hashlib.file_digest(target.open("rb"), "sha256").hexdigest() != expected):
            print(f"Downloading official {relative} ({size} bytes)", flush=True)
            temporary = target.with_suffix(target.suffix + ".download")
            digest = hashlib.sha256()
            with urllib.request.urlopen(f"https://huggingface.co/{MODEL}/resolve/{REVISION}/{relative}", timeout=90) as response, temporary.open("wb") as output:
                while chunk := response.read(1024 * 1024):
                    digest.update(chunk)
                    output.write(chunk)
            if temporary.stat().st_size != size or (expected and digest.hexdigest() != expected):
                raise RuntimeError(f"Model checksum mismatch: {relative}")
            temporary.replace(target)
        with target.open("rb") as source:
            checksum = hashlib.file_digest(source, "sha256").hexdigest()
        manifest["files"].append({"path": relative, "bytes": size, "sha256": checksum})
    # Verify the released wheel independently of the installed package metadata.
    package = fetch_json("https://pypi.org/pypi/laya/0.4.27/json")
    wheel = next(item for item in package["urls"] if item["filename"].endswith(".whl"))
    with urllib.request.urlopen(wheel["url"], timeout=60) as response:
        digest = hashlib.sha256(response.read()).hexdigest()
    if digest != "68851194dd461c16534c8223bc6530dbcec35ade4e9c6dfc8aefb330de7094f7" or digest != wheel["digests"]["sha256"]:
        raise RuntimeError("Official Laya wheel checksum mismatch")
    manifest["package"] = {"name": "laya", "version": "0.4.27", "wheel_sha256": digest, "source": wheel["url"]}
    (DESTINATION / "source-manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(json.dumps({"ok": True, "model": MODEL, "revision": REVISION, "bytes": sum(item["bytes"] for item in manifest["files"])}), flush=True)


if __name__ == "__main__":
    main()
