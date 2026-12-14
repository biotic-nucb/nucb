#!/usr/bin/env python3
"""Exercise the pull script in an isolated checkout with no network or database."""

import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest


ROOT = Path(__file__).resolve().parent.parent
LOCAL_URL = "postgresql://nucb:nucb@localhost:5432/nucb?schema=public"
MOCK = r'''#!/usr/bin/env python3
import hashlib, json, os, pathlib, sys
tool = pathlib.Path(sys.argv[0]).name
args = sys.argv[1:]
mode = os.environ.get("TEST_MODE", "")
with open(os.environ["TEST_LOG"], "a") as log:
    log.write(json.dumps([tool, args, os.environ.get("DATABASE_URL")]) + "\n")
assert os.environ["AWS_PROFILE"] == os.environ.get("TEST_EXPECT_PROFILE", "fixture-deploy")
assert os.environ["AWS_DEFAULT_PROFILE"] == os.environ["AWS_PROFILE"]
key = "nucb/production/2026-10-24-test.dump"
data = b"PGDMP production fixture"
if tool == "aws":
    if args[:2] == ["sts", "get-caller-identity"]:
        if mode == "expired_sso" and not pathlib.Path(os.environ["TEST_LOG"] + ".login").exists():
            sys.exit("SSO token expired")
        print("111111111111" if mode == "wrong_account" else "222222222222")
    elif args[:2] == ["sso", "login"]:
        pathlib.Path(os.environ["TEST_LOG"] + ".login").touch()
    elif args[:2] == ["ec2", "describe-addresses"]:
        print("192.0.2.1")
    elif args[:2] == ["s3", "cp"]:
        assert args[2].startswith("s3://actual-production-backups/")
        dest = pathlib.Path(args[3])
        if args[2].endswith(".verified.json"):
            dest.write_text(json.dumps({"objectKey": key,
                "verification": "wrong" if mode == "bad_manifest" else "restored-sentinel-exact-match",
                "sha256": hashlib.sha256(data).hexdigest()}))
        else:
            dest.write_bytes(b"corrupt" if mode == "bad_checksum" else data)
    else: sys.exit("Unexpected AWS command")
elif tool == "ssh":
    if mode == "backup_failure": sys.exit(1)
    if mode != "missing_bucket":
        print("production backup bucket: " + ("bad/path" if mode == "bad_bucket" else "actual-production-backups"))
    if mode != "missing_asset_bucket":
        print("production asset bucket: actual-production-assets")
    print("production asset region: us-west-2")
    if "STORAGE_ONLY='1'" not in args[-1]: print("verified backup: " + key)
elif tool == "docker":
    if args[:2] == ["context", "show"]: print("default")
    elif args[:2] == ["context", "inspect"]: print("unix:///tmp/test-docker.sock")
    elif "info" in args: pass
    elif "compose" in args:
        op = args[args.index("--env-file") + 2:]
        if op[:1] == ["up"]: pass
        elif op[:1] == ["port"]: print("127.0.0.1:5432")
        elif op[:4] == ["exec", "-T", "postgres", "pg_dump"]:
            if mode == "local_backup_failure": sys.exit(1)
            sys.stdout.buffer.write(b"PGDMP local fixture")
        elif op[:4] == ["exec", "-T", "postgres", "psql"]:
            if "-c" not in op: sys.stdin.read()
        elif op[:4] == ["exec", "-T", "postgres", "pg_restore"]:
            assert sys.stdin.buffer.read() == data
            if mode == "restore_failure": sys.exit(1)
        else: sys.exit("Unexpected Compose command")
    else: sys.exit("Unexpected Docker command")
elif tool == "pnpm":
    if args[:2] == ["exec", "dotenv"]:
        env = dict(os.environ)
        for line in pathlib.Path(args[args.index("-e") + 1]).read_text().splitlines():
            name, value = line.split("=", 1)
            env.setdefault(name, value)
        cmd = args[args.index("--") + 1:]
        os.execvpe(cmd[0], cmd, env)
    elif args == ["--filter", "@nucb/database", "prisma:migrate"]:
        assert os.environ["DATABASE_URL"] == "postgresql://nucb:nucb@127.0.0.1:5432/nucb?schema=public"
        if mode == "migration_failure": sys.exit(1)
    elif args[:5] == ["--filter", "@nucb/api", "exec", "tsx", "src/sync-production-assets.ts"]:
        assert args[5] == "actual-production-assets"
        assert os.environ["AWS_REGION"] == "us-west-2"
        assert os.environ["DATABASE_URL"] == "postgresql://nucb:nucb@127.0.0.1:5432/nucb?schema=public"
        if mode == "asset_copy_failure": sys.exit(1)
    elif args != ["--filter", "@nucb/database", "prisma:generate"]:
        sys.exit("Unexpected pnpm command")
'''


class PullProductionDatabaseTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        for name in ("scripts", "deploy", "infra/aws/environments", "bin",
                     "node_modules/.bin", "packages/database/node_modules/.bin", "apps/api/node_modules/.bin"):
            (self.root / name).mkdir(parents=True)
        for name in ("scripts/pull-prod-db.sh", "deploy/backup-production.sh", "deploy_confirm_env.sh", "compose.yaml"):
            shutil.copy2(ROOT / name, self.root / name)
        (self.root / ".env").write_text("DATABASE_URL=" + LOCAL_URL + "\n")
        (self.root / ".env.example").write_text("DATABASE_URL=" + LOCAL_URL + "\n")
        (self.root / "key").touch()
        (self.root / "infra/aws/environments/production.tfvars").write_text(
            'aws_region = "us-west-2"\nproject = "nucb"\n'
            f'ssh_public_key_path = "{self.root}/key.pub"\n'
        )
        for name in ("node_modules/.bin/dotenv", "packages/database/node_modules/.bin/prisma", "apps/api/node_modules/.bin/tsx"):
            path = self.root / name
            path.touch(mode=0o700)
        for name in ("aws", "ssh", "docker", "pnpm"):
            path = self.root / "bin" / name
            path.write_text(MOCK)
            path.chmod(0o700)
        self.env = dict(os.environ)
        for name in ("DATABASE_URL", "DOCKER_HOST", "DOCKER_CONTEXT", "NUCB_DEBUG", "ASSET_S3_BUCKET"):
            self.env.pop(name, None)
        self.env.update(PATH=str(self.root / "bin") + os.pathsep + os.environ["PATH"],
                        TEST_LOG=str(self.root / "calls.jsonl"),
                        AWS_PROFILE="fixture-deploy",
                        NUCB_AWS_ACCOUNT_ID="222222222222")

    def run_pull(self, mode="", args=("--replace-local",)):
        self.env["TEST_MODE"] = mode
        result = subprocess.run(
            ["bash", str(self.root / "scripts/pull-prod-db.sh"), *args],
            cwd="/tmp", env=self.env, text=True, capture_output=True,
        )
        log = self.root / "calls.jsonl"
        calls = [json.loads(line) for line in log.read_text().splitlines()] if log.exists() else []
        return result, calls

    def test_success_preserves_backup_and_migrates_after_restore(self):
        result, calls = self.run_pull()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        commands = [" ".join(args) for _, args, _ in calls]
        dump = next(i for i, cmd in enumerate(commands) if " pg_dump " in cmd)
        drop = next(i for i, cmd in enumerate(commands) if " psql " in cmd and "-d postgres" in cmd)
        restore = next(i for i, cmd in enumerate(commands) if " pg_restore " in cmd)
        migrate = commands.index("--filter @nucb/database prisma:migrate")
        self.assertLess(dump, drop)
        self.assertLess(drop, restore)
        self.assertLess(restore, migrate)
        asset_sync = next(i for i, cmd in enumerate(commands) if cmd.startswith("--filter @nucb/api exec tsx"))
        self.assertLess(migrate, asset_sync)
        self.assertIn("--single-transaction", commands[restore])
        self.assertFalse(any("seed" in cmd for cmd in commands))
        backup = next(self.root.glob("_local/backups/*/local-before-pull.dump"))
        self.assertEqual(backup.read_bytes(), b"PGDMP local fixture")
        self.assertEqual(backup.stat().st_mode & 0o777, 0o600)

    def test_confirmation_is_required_before_any_commands(self):
        result, calls = self.run_pull(args=())
        self.assertEqual(result.returncode, 2)
        self.assertEqual(calls, [])

    def test_assets_only_never_replaces_database_or_runs_a_production_backup(self):
        result, calls = self.run_pull(args=("--assets-only",))
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertFalse(any("compose" in args or "prisma:migrate" in args for _, args, _ in calls))
        ssh = next(args for tool, args, _ in calls if tool == "ssh")
        self.assertIn("STORAGE_ONLY='1'", ssh[-1])
        self.assertTrue(any("src/sync-production-assets.ts" in args for _, args, _ in calls))

    def test_rejects_combining_both_modes(self):
        result, calls = self.run_pull(args=("--replace-local", "--assets-only"))
        self.assertEqual(result.returncode, 2)
        self.assertEqual(calls, [])

    def test_asset_failures_do_not_report_success(self):
        for mode in ("missing_asset_bucket", "asset_copy_failure"):
            with self.subTest(mode=mode):
                result, _ = self.run_pull(mode, args=("--assets-only",))
                self.assertNotEqual(result.returncode, 0)
                self.assertNotIn("Production assets copied locally.", result.stdout)

    def test_rejects_s3_backed_local_api(self):
        self.env["ASSET_S3_BUCKET"] = "production-assets"
        result, calls = self.run_pull(args=("--assets-only",))
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse(any(tool in ("aws", "ssh", "docker") for tool, _, _ in calls))

    def test_configured_profile_takes_precedence_over_ambient_default(self):
        self.env["AWS_DEFAULT_PROFILE"] = "ambient-profile"
        result, calls = self.run_pull()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertFalse(any("list-buckets" in args for _, args, _ in calls))

    def test_requires_the_shared_account_before_contacting_aws(self):
        self.env.pop("NUCB_AWS_ACCOUNT_ID")
        result, calls = self.run_pull()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("NUCB_AWS_ACCOUNT_ID is required", result.stderr)
        self.assertEqual(calls, [])

    def test_explicit_profile_override(self):
        self.env["TEST_EXPECT_PROFILE"] = "production-admin"
        result, _ = self.run_pull(args=("--replace-local", "--profile", "production-admin"))
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_expired_sso_session_logs_in_and_retries(self):
        result, calls = self.run_pull("expired_sso")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertTrue(any(args[:2] == ["sso", "login"] for _, args, _ in calls))

    def test_wrong_account_never_contacts_production_or_changes_local_data(self):
        result, calls = self.run_pull("wrong_account")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("expected 222222222222", result.stderr)
        self.assertFalse(any(tool == "ssh" or "compose" in args or "describe-addresses" in args
                             for tool, args, _ in calls))

    def test_rejects_unsafe_database_urls_before_aws_or_docker(self):
        for url in (LOCAL_URL.replace("localhost", "production.example.com"),
                    LOCAL_URL + "&host=production.example.com", LOCAL_URL.replace("5432", "5433")):
            with self.subTest(url=url):
                self.env["DATABASE_URL"] = url
                result, calls = self.run_pull()
                self.assertNotEqual(result.returncode, 0)
                self.assertFalse(any(tool in ("aws", "docker", "ssh") for tool, _, _ in calls))

    def test_rejects_remote_docker(self):
        self.env["DOCKER_HOST"] = "ssh://production.example.com"
        result, calls = self.run_pull()
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse(any(tool in ("aws", "docker", "ssh") for tool, _, _ in calls))

    def test_verification_failures_never_start_local_database(self):
        for mode in ("backup_failure", "bad_manifest", "bad_checksum", "missing_bucket", "bad_bucket"):
            with self.subTest(mode=mode):
                result, calls = self.run_pull(mode)
                self.assertNotEqual(result.returncode, 0)
                self.assertFalse(any(tool == "docker" and "compose" in args for tool, args, _ in calls))

    def test_failed_local_backup_never_replaces_database(self):
        result, calls = self.run_pull("local_backup_failure")
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse(any("psql" in args or "pg_restore" in args for _, args, _ in calls))

    def test_failed_restore_never_runs_migrations(self):
        result, calls = self.run_pull("restore_failure")
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse(any("prisma:migrate" in args for _, args, _ in calls))
        self.assertIn("previous database is in local-before-pull.dump", result.stderr)

    def test_failed_migrations_do_not_report_success(self):
        result, _ = self.run_pull("migration_failure")
        self.assertNotEqual(result.returncode, 0)
        self.assertNotIn("Production database copied and migrated locally.", result.stdout)
        self.assertIn("previous database is in local-before-pull.dump", result.stderr)


if __name__ == "__main__":
    unittest.main()
