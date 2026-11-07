#!/usr/bin/env python3
"""Download only the published assets for one exact, stable release tag."""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
from pathlib import Path
import re
from urllib.parse import quote, urlsplit
from urllib.error import HTTPError
from urllib.request import HTTPRedirectHandler, Request, build_opener, ProxyHandler
from hashlib import sha256

REPOSITORY = "williamtomallory-lgtm/lumaflow-desktop"
API = "https://api.github.com"
TAG_PATTERN = re.compile(r"^v(?P<major>\d+)\.(?P<minor>\d+)\.(?P<patch>\d+)$")


def request_json(path: str, token: str) -> dict:
    request = Request(API + path, headers={"Accept": "application/vnd.github+json", "Authorization": f"Bearer {token}", "X-GitHub-Api-Version": "2022-11-28"})
    with API_OPENER.open(request, timeout=30) as response:
        return json.loads(response.read().decode("utf-8"))


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, request, response, code, msg, headers, newurl):
        return None


API_OPENER = build_opener(ProxyHandler({}), NoRedirect())
CDN_HOSTS = {"release-assets.githubusercontent.com", "objects.githubusercontent.com"}


def download(asset: dict, target: Path, token: str, maximum: int | None = None) -> str:
    request = Request(f"{API}/repos/{REPOSITORY}/releases/assets/{int(asset['id'])}", headers={"Accept": "application/octet-stream", "Authorization": f"Bearer {token}", "X-GitHub-Api-Version": "2022-11-28"})
    try:
        response = API_OPENER.open(request, timeout=60)
    except HTTPError as error:
        if error.code not in {301, 302, 303, 307, 308}:
            raise
        location = error.headers.get("Location", "")
        parsed = urlsplit(location)
        if parsed.scheme != "https" or parsed.hostname not in CDN_HOSTS:
            raise RuntimeError("GitHub asset redirect did not target an approved GitHub CDN")
        response = API_OPENER.open(Request(location, headers={"Accept": "application/octet-stream"}), timeout=120)
    digest = sha256()
    total = 0
    started = time.monotonic()
    last_progress = started
    print("Downloading "+str(asset.get("name")),flush=True)
    with response, target.open("wb") as output:
        while block := response.read(256 * 1024):
            total += len(block)
            if maximum is not None and total > maximum:
                raise RuntimeError(f"GitHub asset exceeds expected size limit: {asset.get('name')}")
            output.write(block)
            digest.update(block)
            if time.monotonic()-last_progress>=10:
                print('Downloaded '+str(total)+' bytes of '+str(asset.get('size','unknown'))+' for '+str(asset.get('name')),flush=True)
                last_progress=time.monotonic()
            if time.monotonic()-started>1200:
                raise RuntimeError('Release download exceeded 20 minutes; retry when the network is available')
    actual = digest.hexdigest()
    declared = str(asset.get("digest", ""))
    if declared.startswith("sha256:") and actual != declared[7:]:
        raise RuntimeError(f"GitHub asset digest mismatch: {asset.get('name')}")
    return actual


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--tag", required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    token = os.environ.get("GITHUB_TOKEN", "")
    if not token:
        raise SystemExit("GITHUB_TOKEN is required and is used only for this process")
    match = TAG_PATTERN.fullmatch(args.tag)
    if not match:
        raise SystemExit("tag must be a semantic release tag such as v1.0.0")
    release = request_json(f"/repos/{REPOSITORY}/releases/tags/{quote(args.tag, safe='')}", token)
    if release.get("tag_name") != args.tag or release.get("draft") or release.get("prerelease"):
        raise SystemExit("release is not a published stable release")
    expected_version = ".".join(match.group(name) for name in ("major", "minor", "patch"))
    assets = {asset.get("name"): asset for asset in release.get("assets", [])}
    if "package-report.json" not in assets:
        raise SystemExit("release is missing required asset: package-report.json")
    args.output.mkdir(parents=True, exist_ok=True)
    report_path = args.output / "package-report.json"
    download(assets["package-report.json"], report_path, token, maximum=16 * 1024 * 1024)
    package_report = json.loads(report_path.read_text(encoding="utf-8"))
    rows = [row for row in package_report.get("artifacts", []) if str(row.get("name", "")).endswith("program-update.zip") and str(row.get("version")) == expected_version]
    if len(rows) != 1:
        raise SystemExit("package-report.json does not contain one program update artifact for this version")
    package_row = rows[0]
    package_name = str(package_row["name"])
    if Path(package_name).name != package_name or ":" in package_name or "\\" in package_name:
        raise SystemExit("Invalid program asset filename")
    if package_name not in assets:
        raise SystemExit("release is missing required program asset: " + package_name)
    package_path = args.output / package_name
    actual = download(assets[package_name], package_path, token, maximum=int(package_row["bytes"]) + 1)
    if actual != str(package_row["sha256"]):
        raise SystemExit("program asset digest does not match package-report.json")
    result = {"status": "PASS", "tag": args.tag, "version": expected_version, "release_id": release.get("id"), "package": str(package_path), "report": str(report_path)}
    (args.output / "release.json").write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as error:
        print(json.dumps({"status": "FAIL", "message": str(error)}, ensure_ascii=False))
        raise SystemExit(2)
