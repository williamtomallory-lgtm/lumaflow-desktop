import json
import os
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

import install_updates


def make_package(folder: Path, version: str = "1.0.0", path: str = "server/example.js", content: bytes = b"new"):
    package = folder / "LumaFlow-V1.0-program-update.zip"
    digest = __import__("hashlib").sha256(content).hexdigest()
    manifest = {"version": version, "artifact": package.name, "files": {path: {"sha256": digest, "bytes": len(content)}}}
    with zipfile.ZipFile(package, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr(path, content)
        archive.writestr("update-manifest.json", json.dumps(manifest))
    row = {"name": package.name, "version": version, "bytes": package.stat().st_size, "sha256": install_updates.sha256(package)}
    report = folder / "package-report.json"
    report.write_text(json.dumps({"version": version, "artifacts": [row]}), encoding="utf-8")
    return package, report


class ReleaseUpdateTests(unittest.TestCase):
    def test_delta_requires_the_exact_installed_base_and_original_file(self):
        with tempfile.TemporaryDirectory() as raw:
            folder=Path(raw);root=folder/'install';(root/'data').mkdir(parents=True);(root/'server').mkdir()
            (root/'data/local-token.txt').write_text('synthetic-token',encoding='utf8');(root/'data/local-state.json').write_text('{}',encoding='utf8')
            original=root/'server/example.js';original.write_text('old',encoding='utf8')
            package,report=make_package(folder,version='1.1.0')
            with zipfile.ZipFile(package) as archive:
                manifest=json.loads(archive.read('update-manifest.json'));content=archive.read('server/example.js')
            manifest['baseVersion']='1.0.0';manifest['files']['server/example.js']['previousSha256']=install_updates.sha256(original)
            with zipfile.ZipFile(package,'w') as archive:
                archive.writestr('server/example.js',content);archive.writestr('update-manifest.json',json.dumps(manifest))
            row={'name':package.name,'version':'1.1.0','bytes':package.stat().st_size,'sha256':install_updates.sha256(package)}
            report.write_text(json.dumps({'version':'1.1.0','artifacts':[row]}),encoding='utf8')
            with patch.object(install_updates,'installed_version',return_value='0.9.0'):
                with self.assertRaisesRegex(install_updates.UpdateError,'requires installed version'):
                    install_updates.run(root,package,report,'1.1.0',None)
            original.write_text('modified',encoding='utf8')
            with patch.object(install_updates,'installed_version',return_value='1.0.0'):
                with self.assertRaisesRegex(install_updates.UpdateError,'differs'):
                    install_updates.run(root,package,report,'1.1.0',None)
            original.write_text('old',encoding='utf8')
            with patch.object(install_updates,'installed_version',return_value='1.0.0'), patch.object(install_updates,'wait_idle'),patch.object(install_updates,'close_app'),patch.object(install_updates,'stop_backend'),patch.object(install_updates,'start_backend',return_value=1),patch.object(install_updates,'launch_app',return_value=None):
                result=install_updates.run(root,package,report,'1.1.0',None)
            self.assertEqual(result['status'],'PASS');self.assertEqual(original.read_bytes(),content)

    def test_desktop_processes_do_not_inherit_github_job_credentials(self):
        with patch.dict(os.environ, {'GITHUB_TOKEN':'synthetic-secret', 'ACTIONS_RUNTIME_TOKEN':'synthetic-action', 'RUNNER_TEMP':'synthetic-temp', 'LUMAFLOW_SETTING':'preserved'}):
            value = install_updates.application_environment()
        self.assertNotIn('GITHUB_TOKEN', value)
        self.assertNotIn('ACTIONS_RUNTIME_TOKEN', value)
        self.assertNotIn('RUNNER_TEMP', value)
        self.assertEqual(value['LUMAFLOW_SETTING'], 'preserved')

    def test_rejects_traversal_and_corrupt_archive(self):
        with tempfile.TemporaryDirectory() as raw:
            folder = Path(raw)
            package, report = make_package(folder)
            with zipfile.ZipFile(package, "a") as archive:
                archive.writestr("../data/local-token.txt", b"bad")
            row = install_updates.load_report(report, package.name, "1.0.0")
            row["bytes"] = package.stat().st_size
            row["sha256"] = install_updates.sha256(package)
            with self.assertRaises(install_updates.UpdateError):
                install_updates.verify_package(package, row, "1.0.0")
            for unsafe in ("../data/state.json", "C:/data/state.json", "data:stream", "/absolute/path", "runtime/laya-python/python.exe", "CON.txt", "server/name. "):
                with self.assertRaises(install_updates.UpdateError):
                    install_updates.safe_member(unsafe)
            package.write_bytes(b"not a zip")
            row["bytes"] = package.stat().st_size
            row["sha256"] = install_updates.sha256(package)
            with self.assertRaises(install_updates.UpdateError):
                install_updates.verify_package(package, row, "1.0.0")

    def test_backup_failure_preserves_files_that_were_never_replaced(self):
        with tempfile.TemporaryDirectory() as raw:
            folder = Path(raw)
            root = folder / 'install'
            (root / 'data').mkdir(parents=True)
            (root / 'server').mkdir()
            (root / 'data/local-state.json').write_text('{"requests":[]}', encoding='utf8')
            (root / 'data/local-token.txt').write_text('synthetic-token', encoding='utf8')
            (root / 'release.mjs').write_text("export default {version: '1.0.0'}", encoding='utf8')
            original = root / 'server/example.js'
            original.write_text('original-preserved', encoding='utf8')
            package, report = make_package(folder, version='1.1.0')
            config = folder / 'config.json'
            config.write_text(json.dumps({'root':str(root),'token_file':str(root/'data/local-token.txt'),'backup_root':str(folder/'backups')}), encoding='utf8')
            with patch.object(install_updates, 'wait_idle'), patch.object(install_updates, 'close_app'), patch.object(install_updates, 'stop_backend'), patch.object(install_updates, 'local_json', return_value=None), patch.object(install_updates, 'start_backend', return_value=7) as restart, patch.object(install_updates, 'launch_app'), patch.object(install_updates.shutil, 'copy2', side_effect=OSError('synthetic backup failure')):
                with self.assertRaises(OSError):
                    install_updates.run(root, package, report, '1.1.0', config)
                restart.assert_called_with(root, '1.0.0', root/'data/local-token.txt')
            self.assertEqual(original.read_text(), 'original-preserved')
            self.assertFalse((root/'data/build-in-progress.json').exists())

    def test_rejects_version_mismatch(self):
        with tempfile.TemporaryDirectory() as raw:
            package, report = make_package(Path(raw), version="1.1.0")
            with self.assertRaises(install_updates.UpdateError):
                install_updates.load_report(report, package.name, "1.0.0")

    def test_update_preserves_data_and_rolls_back_if_health_fails(self):
        with tempfile.TemporaryDirectory() as raw:
            folder = Path(raw)
            root = folder / "install"
            (root / "data").mkdir(parents=True)
            (root / "server").mkdir(parents=True)
            (root / "runtime").mkdir()
            (root / "data" / "local-state.json").write_text('{"requests":[{"id":1}]}', encoding="utf-8")
            (root / "data" / "local-token.txt").write_text("secret-token", encoding="utf-8")
            (root / "server" / "example.js").write_text("old", encoding="utf-8")
            (root / "release.mjs").write_text("export default { version: '0.9.0' };", encoding="utf-8")
            package, report = make_package(folder)
            config = folder / "update.json"
            config.write_text(json.dumps({"root": str(root), "token_file": str(root / "data" / "local-token.txt"), "health_url": "http://127.0.0.1:18745/local/health", "backup_root": str(folder / "backups"), "max_wait_seconds": 30}), encoding="utf-8")
            no_op = lambda *args, **kwargs: None
            with patch.object(install_updates, "local_json", return_value=None), patch.object(install_updates, "wait_idle", no_op), patch.object(install_updates, "close_app", no_op), patch.object(install_updates, "stop_backend", no_op), patch.object(install_updates, "start_backend", side_effect=[install_updates.UpdateError("health"), 901]) as backend:
                with self.assertRaises(install_updates.UpdateError):
                    install_updates.run(root, package, report, "1.0.0", config)
                self.assertEqual(backend.call_count, 2)
            self.assertEqual((root / "server" / "example.js").read_text(encoding="utf-8"), "old")
            self.assertEqual((root / "data" / "local-state.json").read_text(encoding="utf-8"), '{"requests":[{"id":1}]}')
            self.assertEqual((root / "data" / "local-token.txt").read_text(encoding="utf-8"), "secret-token")


if __name__ == "__main__":
    unittest.main()
