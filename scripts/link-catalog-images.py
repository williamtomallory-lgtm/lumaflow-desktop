"""Import the verified Tianzhao image index into the local knowledge preview."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import uuid


def json_lines(file):
    with file.open(encoding="utf-8") as stream:
        for line in stream:
            yield json.loads(line)


def unique_index(rows, key):
    result = {}
    for row in rows:
        identity = key(row)
        if identity in result:
            raise ValueError(f"Duplicate catalog identity: {identity}")
        result[identity] = row
    return result


def product_identity(product):
    return product.get("model", ""), product.get("product_code", "")


def image_extension(header):
    if header.startswith(b"\xff\xd8\xff"):
        return "jpg"
    if header.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if header.startswith((b"GIF89a", b"GIF87a")):
        return "gif"
    if header[:4] == b"RIFF" and header[8:12] == b"WEBP":
        return "webp"
    if header[4:8] == b"ftyp" and header[8:12] in (b"avif", b"avis"):
        return "avif"
    raise ValueError("Unsupported source image format")


def install_image(record, destination):
    source = Path(record["image_path"])
    digest = record["sha256"]
    if not re.fullmatch(r"[0-9a-f]{64}", digest):
        raise ValueError(f"Invalid image digest: {source}")
    with source.open("rb") as stream:
        extension = image_extension(stream.read(16))
        stream.seek(0)
        actual = hashlib.file_digest(stream, "sha256").hexdigest()
    if actual != digest or not 0 < source.stat().st_size == record["size_bytes"] <= 30 * 1024 * 1024:
        raise ValueError(f"Image differs from the verified index: {source}")
    name = f"{digest}.{extension}"
    target = destination / digest[:2] / name
    if target.exists():
        if not source.samefile(target):
            with target.open("rb") as stream:
                if hashlib.file_digest(stream, "sha256").hexdigest() != digest:
                    raise ValueError(f"Existing image differs from the verified index: {target}")
        return name
    temporary = target.with_name(f"{name}.{uuid.uuid4().hex}.tmp")
    try:
        try:
            os.link(source, temporary)
        except OSError:
            shutil.copyfile(source, temporary)
        os.replace(temporary, target)
    finally:
        temporary.unlink(missing_ok=True)
    return name


def main(kb, data):
    state = json.loads((data / "local-state.json").read_bytes())
    media = data / "knowledge-media"
    manifest = {"version": 1, "documents": {}}
    for prefix in range(256):
        (media / "images" / f"{prefix:02x}").mkdir(parents=True, exist_ok=True)

    image_index = unique_index(json_lines(kb / "images.jsonl"), lambda row: row["image_path"])
    records = list(json_lines(kb / "products.jsonl"))
    by_membership = {
        "current": unique_index((row for row in records if row["catalog_membership"] == "current"),
                                lambda row: row["source_product_id"]),
        "historical_unmatched": unique_index((row for row in records if row["catalog_membership"] == "historical_unmatched"),
                                             product_identity),
    }
    installed = {}
    for membership, file_name in (("current", "Tianzhao-current-catalog-01.json"),
                                  ("historical_unmatched", "Tianzhao-historical-records.json")):
        catalog_keys = by_membership[membership]
        documents = [doc for doc in state["knowledge"] if doc["file_name"] == file_name]
        if len(documents) != 1:
            raise ValueError(f"Expected one installed document named {file_name}")
        document = documents[0]
        original = (data / "files" / document["storage_name"]).read_bytes()
        if hashlib.sha256(original).hexdigest() != document["sha256"]:
            raise ValueError(f"Installed catalog has changed: {file_name}")
        products = json.loads(original)["products"]
        entries = []
        for product in products:
            key = product.get("source_product_id") if membership == "current" else product_identity(product)
            source = catalog_keys.pop(key)
            if product_identity(product) != product_identity(source):
                raise ValueError(f"Product identity differs for {key}")
            images = [image_index[image] for image in source["image_paths"]]
            if not images:
                raise ValueError(f"No images for {key}")
            if membership == "current":
                verified_images = {row["sha256"]: row for row in images}
                evidence = product["evidence"]
                if {Path(row["path"]).stem for row in evidence} != verified_images.keys():
                    raise ValueError(f"Product image references differ for {key}")
                roles = {Path(row["path"]).stem: row["role"] for row in reversed(evidence)}
            else:
                roles = {}
            media_entries = []
            for image in images:
                digest = image["sha256"]
                if digest not in installed:
                    installed[digest] = install_image(image, media / "images")
                media_entries.append({"file": installed[digest], "role": roles.get(digest, "historical")})
            entries.append({"model": product["model"], "code": product["product_code"], "images": media_entries})
        if catalog_keys:
            raise ValueError(f"Some source products are missing from {file_name}")
        manifest["documents"][document["sha256"]] = entries
        print(f"{file_name}: {len(entries)} products, {len(installed)} unique images imported so far", flush=True)

    temporary = media / f"index.{uuid.uuid4().hex}.tmp"
    try:
        temporary.write_text(json.dumps(manifest, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        os.replace(temporary, media / "index.json")
    finally:
        temporary.unlink(missing_ok=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("knowledge_base", type=Path)
    parser.add_argument("data", type=Path)
    arguments = parser.parse_args()
    main(arguments.knowledge_base, arguments.data)
