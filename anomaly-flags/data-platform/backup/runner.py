"""Runs PostgreSQL client tools INSIDE a named container with `docker exec`, so pg_dump/pg_restore always match the server
version. The password (if any) is forwarded from an environment variable NAME and never appears on a command line, in a log,
or in an error message. Command text and tool stderr are never surfaced: only exit codes and counts."""
from __future__ import annotations

import json
import os
import shlex
import subprocess
import threading

from .safety import Refused, check_names

CHUNK = 1 << 20
STDERR_CAP = 1 << 16


class RunnerError(Exception):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


class DockerRunner:
    def __init__(self, container: str, user: str, password_env: str | None = None, docker_cmd: str | None = None):
        check_names(container, None, user, password_env)
        self.container, self.user, self.password_env = container, user, password_env
        self.docker = shlex.split(docker_cmd or os.environ.get("NIRAMAYA_DOCKER_CMD", "docker"))

    # ------------------------------------------------------------------------------------------------ plumbing
    def _env(self) -> dict:
        env = dict(os.environ)
        if self.password_env:
            if not env.get(self.password_env):
                raise Refused("password_env_not_set")
            env["PGPASSWORD"] = env[self.password_env]
            parts = [p for p in env.get("WSLENV", "").split(":") if p]
            if "PGPASSWORD" not in parts:
                parts.append("PGPASSWORD")
            env["WSLENV"] = ":".join(parts)             # lets wsl.exe pass the variable to the Linux side (no-op elsewhere)
        return env

    def _exec(self, args: list[str], stdin=None, stdout=subprocess.PIPE, interactive=False):
        cmd = [*self.docker, "exec"]
        if interactive:
            cmd.append("-i")
        if self.password_env:
            cmd += ["-e", "PGPASSWORD"]                  # value is copied from the environment, never written here
        cmd += [self.container, *args]
        return subprocess.Popen(cmd, stdin=stdin, stdout=stdout, stderr=subprocess.PIPE, env=self._env())

    @staticmethod
    def _drain(proc) -> tuple[threading.Thread, list]:
        buf: list[bytes] = []

        def run():
            size = 0
            for chunk in iter(lambda: proc.stderr.read(4096), b""):
                if size < STDERR_CAP:
                    buf.append(chunk)
                size += len(chunk)
        t = threading.Thread(target=run, daemon=True)
        t.start()
        return t, buf

    # ------------------------------------------------------------------------------------------------ operations
    def sql(self, db: str, sql: str) -> str:
        p = self._exec(["psql", "-U", self.user, "-d", db, "-X", "-A", "-t", "-q", "-v", "ON_ERROR_STOP=1", "-f", "-"],
                       stdin=subprocess.PIPE, interactive=True)
        out, _err = p.communicate(sql.encode("utf-8"))           # communicate() drains stderr itself; its text is discarded
        if p.returncode != 0:
            raise RunnerError("sql_failed")
        return out.decode("utf-8", "replace")

    def tool_versions(self) -> str:
        outs = []
        for tool in ("pg_dump", "pg_restore"):
            p = self._exec([tool, "--version"])
            out, _ = p.communicate()
            if p.returncode != 0:
                raise RunnerError("tool_version_failed")
            outs.append(out.decode().strip())
        return " | ".join(outs)

    def dump_to(self, db: str, fileobj) -> int:
        """Stream `pg_dump -Fc` to fileobj. Returns the exit code."""
        p = self._exec(["pg_dump", "-Fc", "--no-password", "-U", self.user, "-d", db])
        t, _ = self._drain(p)
        for chunk in iter(lambda: p.stdout.read(CHUNK), b""):
            fileobj.write(chunk)
        p.stdout.close()
        t.join(5)
        return p.wait()

    def toc(self, path) -> tuple[int, str]:
        with open(path, "rb") as fh:
            p = self._exec(["pg_restore", "-l"], stdin=fh, interactive=True)
            out, _err = p.communicate()
        return p.returncode, out.decode("utf-8", "replace")

    def restore_from(self, db: str, path) -> tuple[int, int]:
        """pg_restore into an EXISTING empty database, in one transaction, stopping at the first error.
        Returns (exit code, number of stderr lines). stderr text is discarded: it can contain object names or row fragments."""
        with open(path, "rb") as fh:
            p = self._exec(["pg_restore", "--exit-on-error", "--single-transaction", "--no-password", "-U", self.user,
                            "-d", db], stdin=fh, interactive=True)
            _out, err = p.communicate()
        return p.returncode, err.count(b"\n")

    def inspect_target(self) -> dict:
        """Facts about THIS container only, via narrow --format templates (never the environment)."""
        fmt = ("{{json .State.Running}}|{{json .HostConfig.PortBindings}}|{{range .Mounts}}{{.Name}} {{end}}|"
               "{{range $k,$v := .NetworkSettings.Networks}}{{$k}} {{end}}|"
               "{{index .Config.Labels \"com.docker.compose.project\"}}|{{.Name}}")
        p = subprocess.Popen([*self.docker, "container", "inspect", "--format", fmt, self.container], stdout=subprocess.PIPE,
                             stderr=subprocess.PIPE)
        out, _ = p.communicate()
        if p.returncode != 0:
            raise Refused("target_container_not_found")
        running, ports, mounts, nets, project, name = out.decode().strip().split("|", 5)
        bound = json.loads(ports) if ports and ports != "null" else {}
        host_ports = set()
        for binds in bound.values():
            for b in binds or []:
                if str(b.get("HostPort", "")).isdigit():
                    host_ports.add(int(b["HostPort"]))
        return {"running": json.loads(running), "ports": sorted(host_ports), "volumes": mounts.split(),
                "networks": nets.split(), "project": project or None, "name": name.lstrip("/")}
