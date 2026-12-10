import importlib.util
import io
import json
import tarfile
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

SOURCE = Path(__file__).parents[1] / "receive.py"
spec = importlib.util.spec_from_file_location("receive", SOURCE)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
SHA = "a" * 40


def archive(entries):
    stream = io.BytesIO()
    with tarfile.open(fileobj=stream, mode="w:gz") as tar:
        for name, content, kind in entries:
            info = tarfile.TarInfo(name)
            info.type = kind
            info.size = len(content) if kind == tarfile.REGTYPE else 0
            info.linkname = "/etc/passwd"
            tar.addfile(info, io.BytesIO(content) if kind == tarfile.REGTYPE else None)
    stream.seek(0)
    return stream


def good_entries():
    return [
        ("frontend/index.html", b"<html>application</html>", tarfile.REGTYPE),
        ("frontend/health.json", b'{"status":"ok"}', tarfile.REGTYPE),
        ("backend-image.tar.gz", b"image-placeholder", tarfile.REGTYPE),
        ("release.json", json.dumps({"commit": SHA}).encode(), tarfile.REGTYPE),
    ]


class ReleaseTests(unittest.TestCase):
    def test_proxy_reload_failure_restores_previous_config(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            state = {"commit": "b" * 40, "port": 8111, "container": "previous-api"}
            (base / "config.json").write_text('{"domain":"example.duckdns.org"}')
            (base / "current.json").write_text(json.dumps(state))
            caddy = base / "Caddyfile"
            caddy.write_text("previous configuration")
            reloads = []

            def run(args, **kwargs):
                if args[:3] == ["docker", "image", "inspect"]:
                    return SHA
                if args == ["systemctl", "reload", "caddy"]:
                    reloads.append(args)
                    if len(reloads) == 1:
                        raise module.ReleaseError("Proxy reload failed")

            with (
                patch.object(module, "BASE", base),
                patch.object(module, "CADDYFILE", caddy),
                patch.object(module, "run", side_effect=run),
                patch.object(module, "health", return_value=True),
                patch.object(module.subprocess, "run"),
                self.assertRaises(module.ReleaseError),
            ):
                module.activate(SHA, base / SHA, migrate=False)
            self.assertEqual(len(reloads), 2)
            self.assertEqual(json.loads((base / "current.json").read_text()), state)
            self.assertEqual(caddy.read_text(), "previous configuration")

    def test_database_failure_keeps_previous_release_and_proxy(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            state = {"commit": "b" * 40, "port": 8111, "container": "previous-api"}
            (base / "config.json").write_text('{"domain":"example.duckdns.org"}')
            (base / "current.json").write_text(json.dumps(state))
            caddy = base / "Caddyfile"
            caddy.write_text("previous configuration")

            def run(args, **kwargs):
                if args[:3] == ["docker", "image", "inspect"]:
                    return SHA
                if args[:2] == ["docker", "exec"]:
                    raise module.ReleaseError("Database unavailable")

            with (
                patch.object(module, "BASE", base),
                patch.object(module, "CADDYFILE", caddy),
                patch.object(module, "run", side_effect=run),
                patch.object(module, "health", return_value=True),
                patch.object(module.subprocess, "run") as docker,
                self.assertRaises(module.ReleaseError),
            ):
                module.activate(SHA, base / SHA, migrate=False)
            self.assertEqual(json.loads((base / "current.json").read_text()), state)
            self.assertEqual(caddy.read_text(), "previous configuration")
            self.assertTrue(
                any(
                    call.args[0] == ["docker", "rm", "-f", "qldapm-api-" + SHA[:12]]
                    for call in docker.call_args_list
                )
            )

    def test_accepts_complete_release(self):
        with tempfile.TemporaryDirectory() as directory:
            module.extract_release(archive(good_entries()), Path(directory), SHA)
            self.assertTrue((Path(directory) / "frontend/index.html").is_file())

    def test_rejects_unsafe_members(self):
        for name, kind in [
            ("../escape", tarfile.REGTYPE),
            ("/etc/passwd", tarfile.REGTYPE),
            ("frontend/link", tarfile.SYMTYPE),
            ("frontend/link", tarfile.LNKTYPE),
            ("backend.env", tarfile.REGTYPE),
        ]:
            with (
                self.subTest(name=name, kind=kind),
                tempfile.TemporaryDirectory() as directory,
            ):
                with self.assertRaises(module.ReleaseError):
                    module.extract_release(
                        archive(good_entries() + [(name, b"bad", kind)]),
                        Path(directory),
                        SHA,
                    )

    def test_rejects_duplicate_and_missing_files(self):
        for entries in [good_entries() + [good_entries()[0]], good_entries()[1:]]:
            with (
                tempfile.TemporaryDirectory() as directory,
                self.assertRaises(module.ReleaseError),
            ):
                module.extract_release(archive(entries), Path(directory), SHA)

    def test_rejects_wrong_commit(self):
        with (
            tempfile.TemporaryDirectory() as directory,
            self.assertRaises(module.ReleaseError),
        ):
            module.extract_release(archive(good_entries()), Path(directory), "b" * 40)

    def test_rejects_command_injection(self):
        for command in [
            "deploy main",
            "deploy " + SHA + "; id",
            "rollback ../../etc",
            "bash",
            "deploy " + SHA + " extra",
        ]:
            with self.subTest(command=command), self.assertRaises(module.ReleaseError):
                module.parse_command(command)

    def test_accepts_only_commit_commands(self):
        self.assertEqual(module.parse_command("deploy " + SHA), ("deploy", SHA))
        self.assertEqual(module.parse_command("rollback " + SHA), ("rollback", SHA))

    def test_proxy_keeps_api_paths_and_spa_routes_separate(self):
        rendered = module.caddy_config(
            "example.duckdns.org", Path("/opt/qldapm/releases") / SHA, 8111
        )
        self.assertIn("/auth/*", rendered)
        self.assertIn("/users/*", rendered)
        self.assertIn("/workspaces/*", rendered)
        self.assertIn("/ws /ws/*", rendered)
        self.assertIn("reverse_proxy 127.0.0.1:8111", rendered)
        self.assertIn("try_files {path} /index.html", rendered)
        self.assertNotIn("handle_path", rendered)
        self.assertIn("no-store", rendered)


if __name__ == "__main__":
    unittest.main()
