#!/usr/bin/env python3
"""Install a verified LumaFlow program update without touching local data.

This helper uses the standard library plus psutil (for process safety), so the
Windows updater runner can use the existing utility Python.  It accepts a program ZIP plus the
release package-report entry and performs all validation before replacing one
file.  The Laya model and Python runtime are separate release artifacts and
are deliberately outside this updater's scope.
"""

from __future__ import annotations

import argparse
import ctypes
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import shutil
import subprocess
import sys
import tempfile
import time
import zipfile
from urllib.request import Request, urlopen


PROGRAM_ROOTS = {
    "app", "server", "client", "branding", "scripts", "docs", "runtime",
    "package.json", "package-lock.json", "release.mjs", "README.md",
    "CHANGELOG.md", "NOTICE.md", "DESIGN.md",
}
PROGRAM_FILES = {"启动LumaFlow.ps1", "启动本地版.ps1", "启动免费模型网关.ps1", "停止本地版.ps1"}
PROTECTED_DIRS = {"data", "gateway", "logs", "verification", ".local-data"}


class UpdateError(RuntimeError):
    pass


def application_environment() -> dict:
    # A desktop service outlives the Actions job; it must never inherit job credentials.
    return {key: value for key, value in os.environ.items()
            if not key.upper().startswith(('GITHUB_', 'ACTIONS_', 'RUNNER_', 'ACTIONS_RUNNER_INPUT_'))}


def sha256(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def canonical(value: object) -> str:
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")).hexdigest()


def safe_member(name: str) -> str:
    if not name or "\\" in name or "\x00" in name:
        raise UpdateError(f"不安全的压缩包路径: {name!r}")
    path = PurePosixPath(name)
    if path.is_absolute() or ".." in path.parts or path.parts[0] in PROTECTED_DIRS:
        raise UpdateError(f"不安全的压缩包路径: {name!r}")
    device_names = {"con", "prn", "aux", "nul"} | {f"com{i}" for i in range(1, 10)} | {f"lpt{i}" for i in range(1, 10)}
    if any(":" in part or part.endswith((".", " ")) or part.split(".", 1)[0].casefold() in device_names for part in path.parts):
        raise UpdateError(f"不安全的压缩包路径: {name!r}")
    root = path.parts[0]
    if root not in PROGRAM_ROOTS and name not in PROGRAM_FILES:
        raise UpdateError(f"更新包包含未允许的路径: {name}")
    if root == "runtime" and name not in {"runtime/node.exe", "runtime/LICENSE"}:
        raise UpdateError(f"运行环境文件不允许由程序包覆盖: {name}")
    return path.as_posix()


def safe_target(root: Path, name: str) -> Path:
    target = (root / Path(name)).resolve(strict=False)
    if not target.is_relative_to(root.resolve()) or target == root.resolve():
        raise UpdateError(f"更新目标越出安装目录: {name}")
    return target


def load_report(path: Path, package_name: str, expected_version: str) -> dict:
    try:
        report = json.loads(path.read_text(encoding="utf-8"))
    except Exception as error:
        raise UpdateError(f"无法读取发布清单: {error}") from error
    if str(report.get("version")) != expected_version:
        raise UpdateError("发布清单版本与目标版本不一致")
    rows = [row for row in report.get("artifacts", []) if row.get("name") == package_name]
    if len(rows) != 1:
        raise UpdateError(f"发布清单中没有唯一的程序包 {package_name}")
    row = rows[0]
    if str(row.get("version")) != expected_version or int(row.get("bytes", -1)) <= 0 or len(str(row.get("sha256", ""))) != 64:
        raise UpdateError("程序包清单字段无效")
    return row


def verify_package(package: Path, row: dict, expected_version: str) -> dict:
    if not package.is_file() or package.stat().st_size != int(row["bytes"]):
        raise UpdateError("程序更新包大小不匹配")
    if sha256(package) != str(row["sha256"]):
        raise UpdateError("程序更新包 SHA-256 不匹配")
    try:
        with zipfile.ZipFile(package) as bundle:
            if bundle.testzip() is not None:
                raise UpdateError("程序更新包存在损坏文件")
            names = bundle.namelist()
            if len(names) != len(set(names)):
                raise UpdateError("程序更新包包含重复路径")
            if "update-manifest.json" not in names:
                raise UpdateError("程序更新包缺少逐文件清单")
            manifest = json.loads(bundle.read("update-manifest.json"))
            if manifest.get("version") != expected_version or manifest.get("artifact") != package.name:
                raise UpdateError("更新包逐文件清单版本或名称不匹配")
            files = manifest.get("files")
            if not isinstance(files, dict) or not files:
                raise UpdateError("更新包逐文件清单为空")
            checked = {}
            for raw_name, item in files.items():
                name = safe_member(str(raw_name))
                if name != raw_name or name == "update-manifest.json" or name not in names:
                    raise UpdateError(f"更新包清单路径无效: {raw_name}")
                if not isinstance(item, dict) or int(item.get("bytes", -1)) < 0 or len(str(item.get("sha256", ""))) != 64:
                    raise UpdateError(f"更新包清单字段无效: {name}")
                previous = item.get('previousSha256')
                if previous is not None and (not isinstance(previous,str) or len(previous)!=64 or any(c not in '0123456789abcdef' for c in previous)):
                    raise UpdateError('Invalid update base checksum')
                info = bundle.getinfo(name)
                if info.is_dir() or info.file_size != int(item["bytes"]):
                    raise UpdateError(f"更新包文件大小不匹配: {name}")
                digest = hashlib.sha256()
                with bundle.open(info) as source:
                    for block in iter(lambda: source.read(1024 * 1024), b""):
                        digest.update(block)
                if digest.hexdigest() != str(item["sha256"]):
                    raise UpdateError(f"更新包文件 SHA-256 不匹配: {name}")
                checked[name] = {"sha256": str(item["sha256"]), "bytes": int(item["bytes"]), **({"previousSha256": item.get("previousSha256")} if "previousSha256" in item else {})}
            extra = set(names) - set(files) - {"update-manifest.json"}
            if extra:
                raise UpdateError(f"更新包有未列入清单的文件: {sorted(extra)[0]}")
            return {"version": expected_version, "artifact": package.name, "files": checked, "baseVersion": manifest.get("baseVersion")}
    except zipfile.BadZipFile as error:
        raise UpdateError(f"程序更新包不是有效 ZIP: {error}") from error


def read_config(path: Path) -> dict:
    if not path.is_file():
        raise UpdateError(f"远程更新配置不存在: {path}")
    config = json.loads(path.read_text(encoding="utf-8"))
    root = Path(config.get("root", "")).expanduser().resolve()
    if not root.is_dir() or root == Path(root.anchor):
        raise UpdateError("远程更新根目录无效")
    token_file = Path(config.get("token_file", root / "data" / "local-token.txt")).resolve()
    health_url = str(config.get("health_url", "http://127.0.0.1:18745/local/health"))
    if health_url != "http://127.0.0.1:18745/local/health":
        raise UpdateError("health_url 必须固定为本机 127.0.0.1:18745/local/health")
    if not token_file.is_relative_to(root / "data") or not token_file.is_file():
        raise UpdateError("本地访问令牌路径无效")
    return {
        "root": root,
        "token_file": token_file,
        "health_url": health_url,
        "max_wait_seconds": max(30, min(3600, int(config.get("max_wait_seconds", 900)))),
        "backup_root": Path(config.get("backup_root", root / ".local-data" / "auto-update" / "backups")).resolve(),
        "heartbeat": Path(config.get("heartbeat", root / "data" / "client" / "update-state.json")).resolve(),
    }


def local_json(config: dict, route: str) -> dict | None:
    try:
        token = config["token_file"].read_text(encoding="utf-8").strip()
        request = Request(config["health_url"].replace("/local/health", route), headers={"Authorization": f"Bearer {token}"})
        with urlopen(request, timeout=5) as response:
            body = json.loads(response.read().decode("utf-8"))
        return body.get("data", body) if isinstance(body, dict) else None
    except Exception:
        return None


def wait_idle(config: dict) -> None:
    deadline = time.monotonic() + config["max_wait_seconds"]
    while time.monotonic() < deadline:
        app_exists = bool(app_processes(config["root"]))
        heartbeat = config.get("heartbeat")
        heartbeat_known = False
        if heartbeat and heartbeat.is_file():
            try:
                state = json.loads(heartbeat.read_text(encoding="utf-8"))
                fresh = (time.time() * 1000 - float(state.get("updatedAt", 0))) < 15_000
                busy = any(bool(state.get(key)) for key in ("running", "working", "pending", "recording", "quitting"))
                heartbeat_known = fresh
                if fresh and busy:
                    time.sleep(5)
                    continue
            except (OSError, ValueError, TypeError):
                pass
        if app_exists and not heartbeat_known:
            time.sleep(5)
            continue
        state = local_json(config, "/client/yijian/tasks")
        if state is None:
            # A stopped service is idle; it will be restarted after install.
            return
        tasks = state.get("tasks", []) if isinstance(state, dict) else []
        if not any(str(task.get("status", "")).lower() in {"running", "sending", "waitingforplatform"} for task in tasks if isinstance(task, dict)):
            return
        time.sleep(5)
    raise UpdateError("远程电脑仍有运行中的任务，已停止更新以保护当前接待")


def app_processes(root: Path) -> list:
    exe = (root / "app" / "LumaFlow.exe").resolve()
    try:
        import psutil  # type: ignore
    except ImportError:
        raise UpdateError("自动更新需要远程 Python 的 psutil，以便安全等待并关闭 LumaFlow")
    result = []
    for process in psutil.process_iter(["pid", "exe"]):
        try:
            if Path(process.info.get("exe") or "").resolve() == exe:
                result.append(process)
        except (OSError, psutil.Error):
            continue
    return result


def close_app(root: Path) -> None:
    exe = (root / "app" / "LumaFlow.exe").resolve()
    if not exe.is_file():
        return
    processes = app_processes(root)
    if not processes:
        return
    user32 = ctypes.windll.user32
    wanted = {process.pid for process in processes}
    callback_type = ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_void_p, ctypes.c_ssize_t)

    @callback_type
    def close_window(hwnd, _param):
        pid = ctypes.c_ulong()
        user32.GetWindowThreadProcessId(ctypes.c_void_p(hwnd), ctypes.byref(pid))
        if pid.value in wanted and user32.IsWindowVisible(ctypes.c_void_p(hwnd)):
            user32.PostMessageW(ctypes.c_void_p(hwnd), 0x0010, 0, 0)  # WM_CLOSE; allows a user confirmation
        return True

    user32.EnumWindows(close_window, 0)
    deadline = time.monotonic() + 20
    while time.monotonic() < deadline:
        if all(not process.is_running() for process in processes):
            return
        time.sleep(0.25)
    raise UpdateError("LumaFlow 窗口未正常关闭，已取消更新；不会强制结束接待")


def stop_backend(root: Path) -> None:
    """Stop only the LumaFlow service owned by this installation."""
    try:
        import psutil  # type: ignore
    except ImportError:
        raise UpdateError("自动更新需要远程 Python 的 psutil，以便安全停止本地服务")
    node = (root / "runtime" / "node.exe").resolve()
    owned = []
    for process in psutil.process_iter(["pid", "exe", "cmdline"]):
        try:
            exe = Path(process.info.get("exe") or "").resolve()
            cmdline = [str(item) for item in (process.info.get("cmdline") or [])]
            if exe == node and any(str(root / "server" / "app-server.mjs").casefold() == str(Path(item).resolve()).casefold() for item in cmdline[1:]):
                owned.append(process)
        except (OSError, psutil.Error):
            continue
    children = []
    for process in owned:
        children.extend(child for child in process.children(recursive=True) if Path(child.exe()).resolve().is_relative_to(root / 'runtime'))
        process.terminate()
    for child in children:
        try:
            child.terminate()
        except (psutil.NoSuchProcess, psutil.AccessDenied):
            pass
    deadline = time.monotonic() + 15
    while owned and time.monotonic() < deadline:
        if all(not process.is_running() for process in owned):
            return
        time.sleep(0.25)
    if any(process.is_running() for process in owned):
        raise UpdateError("LumaFlow 本地服务未能正常停止，已取消更新")


def start_backend(root: Path, expected_version: str, token_file: Path) -> int:
    node = root / "runtime" / "node.exe"
    server = root / "server" / "app-server.mjs"
    if not node.is_file() or not server.is_file():
        raise UpdateError("更新后缺少本地服务运行文件")
    logs = root / "logs"
    logs.mkdir(exist_ok=True)
    output = (logs / "auto-update-server-output.log").open("ab")
    error = (logs / "auto-update-server-error.log").open("ab")
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000) | getattr(subprocess, "DETACHED_PROCESS", 0x00000008)
    process = subprocess.Popen([str(node), str(server)], cwd=root, stdout=output, stderr=error, creationflags=flags, env=application_environment())
    token = token_file.read_text(encoding="utf-8").strip()
    request = Request("http://127.0.0.1:18745/local/health", headers={"Authorization": f"Bearer {token}"})
    deadline = time.monotonic() + 45
    while time.monotonic() < deadline:
        try:
            with urlopen(request, timeout=3) as response:
                body = json.loads(response.read().decode("utf-8"))
            version = body.get("data", body).get("version")
            if version == expected_version:
                return process.pid
        except Exception:
            pass
        time.sleep(0.5)
    try:
        process.terminate()
    except OSError:
        pass
    raise UpdateError("升级后本地服务未通过版本健康检查")


def launch_app(root: Path) -> int | None:
    executable = root / "app" / "LumaFlow.exe"
    if not executable.is_file():
        return None
    process = subprocess.Popen([str(executable)], cwd=executable.parent, creationflags=0, env=application_environment())
    return process.pid


def version_tuple(value: str | None) -> tuple[int, int, int] | None:
    if not value:
        return None
    parts = str(value).strip().lstrip("v").split(".")
    if len(parts) != 3 or not all(part.isdigit() for part in parts):
        return None
    return tuple(int(part) for part in parts)  # type: ignore[return-value]


def installed_version(root: Path, config: dict) -> str | None:
    health = local_json(config, "/local/health")
    if isinstance(health, dict) and health.get("version"):
        return str(health["version"])
    source = root / "release.mjs"
    if source.is_file():
        import re
        match = re.search(r"version:\s*['\"]([^'\"]+)", source.read_text(encoding="utf-8", errors="ignore"))
        return match.group(1) if match else None
    return None


def run(root: Path, package: Path, report: Path, expected_version: str, config_path: Path | None, verify_only: bool = False, allow_same_version: bool = False) -> dict:
    config = read_config(config_path) if config_path else {"root": root, "token_file": root / "data" / "local-token.txt", "health_url": "http://127.0.0.1:18745/local/health", "max_wait_seconds": 900, "backup_root": root / ".local-data" / "auto-update" / "backups", "heartbeat": root / "data" / "client" / "update-state.json"}
    root = config["root"]
    package_name = package.name
    row = load_report(report, package_name, expected_version)
    manifest = verify_package(package, row, expected_version)
    if verify_only:
        return {"status": "PASS", "verifiedOnly": True, "version": expected_version, "package": package.name, "verifiedFiles": len(manifest["files"])}
    previous_version = installed_version(root, config)
    previous_number = version_tuple(previous_version)
    target_number = version_tuple(expected_version)
    if previous_number and target_number and previous_number > target_number:
        raise UpdateError(f"远程电脑版本 {previous_version} 高于目标版本 {expected_version}，拒绝降级")
    if previous_number and target_number and previous_number == target_number and not allow_same_version:
        return {"status": "PASS", "alreadyUpToDate": True, "version": expected_version, "root": str(root), "hostingStarted": False}
    if manifest.get('baseVersion'):
        if previous_version != manifest['baseVersion']:
            raise UpdateError('This update requires installed version '+str(manifest['baseVersion']))
        for name, row in manifest['files'].items():
            target = safe_target(root, name)
            expected = row.get('previousSha256')
            current = sha256(target) if target.is_file() else None
            if current not in {expected, row['sha256']}:
                raise UpdateError('Installed file differs from the reviewed update base: '+name)
    wait_idle(config)
    marker = root / "data" / "build-in-progress.json"
    marker.write_text(json.dumps({"startedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ"), "reason": "release-update"}), encoding="utf-8")
    try:
        close_app(root)
        stop_backend(root)
    except Exception:
        marker.unlink(missing_ok=True)
        raise
    backup = config["backup_root"] / time.strftime("%Y%m%d-%H%M%S")
    try:
        backup.mkdir(parents=True, exist_ok=False)
        shutil.copytree(root / "data", backup / "data")
    except Exception:
        marker.unlink(missing_ok=True)
        if previous_version:
            try:
                start_backend(root, previous_version, config['token_file'])
                launch_app(root)
            except Exception:
                pass
        raise
    before = json.loads((root / "data" / "local-state.json").read_text(encoding="utf-8-sig")) if (root / "data" / "local-state.json").is_file() else {}
    token_before = sha256(config["token_file"])
    files = list(manifest["files"])
    written = []
    def restore_files() -> None:
        for name in reversed(written):
            source = backup / "files" / Path(name)
            target = safe_target(root, name)
            if source.is_file():
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(source, target)
            elif target.is_file():
                target.unlink()

    def restore_data() -> None:
        current_data = root / "data"
        if current_data.is_dir():
            if not current_data.resolve().is_relative_to(root.resolve()) or current_data.resolve() == root.resolve():
                raise UpdateError("Data rollback target leaves the installation")
            shutil.rmtree(current_data)
        shutil.copytree(backup / "data", current_data)

    try:
        for name in files:
            source = safe_target(root, name)
            if source.is_file():
                target = backup / "files" / Path(name)
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(source, target)
        with zipfile.ZipFile(package) as bundle:
            for name in files:
                target = safe_target(root, name)
                target.parent.mkdir(parents=True, exist_ok=True)
                temporary = target.with_name(target.name + ".update-new")
                with bundle.open(name) as source, temporary.open("wb") as output:
                    shutil.copyfileobj(source, output, 1024 * 1024)
                os.replace(temporary, target)
                written.append(name)
        after = json.loads((root / "data" / "local-state.json").read_text(encoding="utf-8-sig")) if (root / "data" / "local-state.json").is_file() else {}
        if canonical(before) != canonical(after) or token_before != sha256(config["token_file"]):
            raise UpdateError("升级意外改变了本机数据或令牌")
    except Exception:
        restore_files()
        restore_data()
        if previous_version:
            try:
                start_backend(root, previous_version, config["token_file"])
            except Exception:
                pass
        marker.unlink(missing_ok=True)
        try:
            launch_app(root)
        except Exception:
            pass
        raise
    try:
        server_pid = start_backend(root, expected_version, config["token_file"])
    except Exception:
        restore_files()
        restore_data()
        if previous_version:
            try:
                start_backend(root, previous_version, config["token_file"])
            except Exception:
                pass
        marker.unlink(missing_ok=True)
        try:
            launch_app(root)
        except Exception:
            pass
        raise
    finally:
        marker.unlink(missing_ok=True)
    app_pid = None
    try:
        app_pid = launch_app(root)
    except Exception:
        pass
    return {"status": "PASS", "version": expected_version, "root": str(root), "backup": str(backup), "verifiedFiles": len(files), "serverPid": server_pid, "appPid": app_pid, "hostingStarted": False}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path)
    parser.add_argument("--config", type=Path)
    parser.add_argument("--package", type=Path, required=True)
    parser.add_argument("--report", type=Path, required=True)
    parser.add_argument("--expected-version", required=True)
    parser.add_argument("--verify-only", action="store_true", help="仅验证发布包，不关闭或修改本机")
    parser.add_argument("--allow-same-version", action="store_true", help="允许手动重复安装相同版本（不会允许降级）")
    args = parser.parse_args()
    try:
        result = run(args.root.resolve() if args.root else Path.cwd().resolve(), args.package.resolve(), args.report.resolve(), args.expected_version, args.config.resolve() if args.config else None, args.verify_only, args.allow_same_version)
    except (UpdateError, OSError, ValueError, json.JSONDecodeError) as error:
        print(json.dumps({"status": "FAIL", "message": str(error)}, ensure_ascii=False))
        return 2
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
