"""Exercise the launcher and asset sync using isolated, short-lived fixture processes."""
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
MAIN = "com.jujin.point.boot.PointApp"


class LauncherTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.bin = self.root / "bin"
        self.bin.mkdir()
        shutil.copy2(ROOT / "point.sh", self.root)
        self.env = dict(PATH=f"{self.bin}:{os.environ['PATH']}", JAR="point.jar")
        (self.root / "point.jar").touch()
        self.script("java", """if [ "$1" = "-version" ]; then
          echo 'openjdk version "'"${TEST_JAVA_VERSION:-25}"'"' >&2
          exit 0
        fi
        echo called >> java-started
        exec /bin/sleep 10""")
        self.script("curl", """echo "$@" >> health-checks; exit "${CURL_STATUS:-0}" """)
        self.script("sleep", "exit 0")

    def script(self, name, content):
        path = self.bin / name
        path.write_text("#!/bin/sh\n" + content + "\n")
        path.chmod(0o755)

    def call(self, *args, **env):
        return subprocess.run(
            [self.root / "point.sh", *args], cwd=self.root, env={**self.env, **env},
            capture_output=True, text=True, timeout=8,
        )

    def live(self, extra=()):
        child = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(15)", *extra])
        self.addCleanup(self.reap, child)
        pid_file = self.root / "logs/point.pid"
        pid_file.parent.mkdir(exist_ok=True)
        pid_file.write_text(str(child.pid))
        return child

    @staticmethod
    def reap(child):
        if child.poll() is None:
            child.kill()
        child.wait()

    def start(self, **env):
        result = self.call("start", **env)
        pid_file = self.root / env.get("PID_FILE", "logs/point.pid")
        if pid_file.is_file() and (self.root / "java-started").exists():
            # Only the stub launched in this test can own this freshly created PID.
            pid = int(pid_file.read_text())
            self.addCleanup(self.stop_fixture, pid)
        return result

    @staticmethod
    def stop_fixture(pid):
        try:
            os.kill(pid, 15)
        except ProcessLookupError:
            pass

    def test_fresh_checkout_and_custom_output_directories(self):
        r = self.start(PID_FILE="run/point.pid", LOG_FILE="out/point.log")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertTrue((self.root / "run/point.pid").exists())

    def test_previous_startup_output_survives(self):
        log = self.root / "logs/point.out"
        log.parent.mkdir()
        log.write_text("previous startup\n")
        self.assertEqual(self.start().returncode, 0)
        self.assertIn("previous startup", log.read_text())

    def test_unrelated_live_pid_is_not_reported_as_point(self):
        self.live()
        self.assertNotEqual(self.call("status").returncode, 0)

    def test_unhealthy_status_fails(self):
        self.live([MAIN])
        self.assertNotEqual(self.call("status", CURL_STATUS="1").returncode, 0)

    def test_readiness_timeout_fails(self):
        (self.root / "logs").mkdir()
        result = self.start(CURL_STATUS="1")
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(len((self.root / "health-checks").read_text().splitlines()), 30)

    def test_status_probes_running_bind_address(self):
        self.live(["-DF2.http.server.host=127.0.0.2", "-DF2.http.server.port=8312", MAIN])
        self.assertEqual(self.call("status").returncode, 0)
        self.assertIn("http://127.0.0.2:8312/healthz", (self.root / "health-checks").read_text())

    def test_rejected_restart_preserves_running_application(self):
        child = self.live([MAIN])
        self.assertNotEqual(self.call("restart", "--jar", "missing.jar").returncode, 0)
        self.assertIsNone(child.poll())

    def test_invalid_mode_is_not_silently_started_as_monolith(self):
        (self.root / "logs").mkdir()
        self.assertNotEqual(self.start(MODE="clod").returncode, 0)

    def test_out_of_range_port_is_rejected_before_launch(self):
        (self.root / "logs").mkdir()
        self.assertNotEqual(self.start(PORT="70000").returncode, 0)

    def test_failed_generated_config_prevents_start(self):
        (self.root / "logs").mkdir()
        (self.root / "occupied").write_text("existing file")
        r = self.start(UPLOAD_DIR="uploads", RUNTIME_CONFIG="occupied/runtime.json")
        self.assertNotEqual(r.returncode, 0)
        self.assertFalse((self.root / "java-started").exists())

    def test_config_alias_cannot_overwrite_operator_config(self):
        (self.root / "logs").mkdir()
        config = self.root / "settings.json"
        config.write_text('{"setting":true}')
        self.start(POINT_CONFIG="./settings.json", RUNTIME_CONFIG="settings.json", UPLOAD_DIR="uploads")
        self.assertEqual(config.read_text(), '{"setting":true}')

    def test_frontend_sync_updates_public_files(self):
        (self.root / "tools").mkdir()
        shutil.copy2(ROOT / "tools/sync-frontend.sh", self.root / "tools")
        self.script("npm", "exit 0")
        dist = self.root / "point-frontend/dist"
        dest = self.root / "point-boot/src/main/resources/static"
        for folder in [dist, dest]:
            (folder / "assets").mkdir(parents=True)
        (dist / "assets/current.js").write_text("current")
        (dist / "index.html").write_text("index")
        (dist / "favicon.svg").write_text("updated")
        (dest / "assets/old.js").write_text("old")
        subprocess.run(["bash", "tools/sync-frontend.sh"], cwd=self.root, env=self.env,
                       check=True, capture_output=True)
        self.assertFalse((dest / "assets/old.js").exists())
        self.assertEqual((dest / "favicon.svg").read_text(), "updated")


if __name__ == "__main__":
    unittest.main()
