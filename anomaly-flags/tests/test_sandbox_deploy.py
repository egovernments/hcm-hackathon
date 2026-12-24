"""What the hackathon sandbox needs: a PIN of our own on its public address, and settings and an image that fit hack-deploy."""
import os
import re
import subprocess
import sys
from pathlib import Path

import pytest

from app import config as C
from app import main

ROOT = Path(__file__).resolve().parent.parent
EXAMPLE = (ROOT / "deploy" / "flags.env.example").read_text(encoding="utf-8")


def start(tmp_path, **env):
    """The service's own start-up in a fresh process, as the container runs it."""
    clean = {k: v for k, v in os.environ.items() if k not in ("TEAM", "DEMO_PIN")}
    code = ("from fastapi.testclient import TestClient\nfrom app import main\n"
            "with TestClient(main.app) as c:\n    print('health', c.get('/api/health').status_code)")
    return subprocess.run([sys.executable, "-c", code], cwd=ROOT, capture_output=True, text=True, timeout=120,
                          env={**clean, "DB_PATH": str(tmp_path / "x.db"), **env})


@pytest.mark.parametrize("pin", [None, "", "short", "        ", "1234567"])
def test_the_sandbox_refuses_the_built_in_or_a_short_pin(tmp_path, pin):
    out = start(tmp_path, TEAM="niramaya", **({} if pin is None else {"DEMO_PIN": pin}))
    assert out.returncode != 0 and "DEMO_PIN needs at least 8 characters" in out.stderr and "health" not in out.stdout
    assert not pin or not pin.strip() or f"'{pin}'" not in out.stderr


def test_the_sandbox_starts_with_a_pin_and_ignores_the_platforms_database(tmp_path):
    out = start(tmp_path, TEAM="niramaya", DEMO_PIN="a-long-pin", DATABASE_URL="postgresql://nowhere", HCM_URL="https://nowhere")
    assert "health 200" in out.stdout, out.stderr


def test_a_local_start_needs_no_pin(monkeypatch):
    monkeypatch.setattr(C, "ON_SANDBOX", False)
    monkeypatch.setattr(C, "DEMO_PIN_IS_DEFAULT", True)
    main.require_a_pin_on_the_sandbox()


def test_the_example_names_real_settings_and_holds_no_secret():
    config = (ROOT / "app" / "config.py").read_text(encoding="utf-8")
    pairs = re.findall(r"^(?:# )?([A-Z][A-Z_]+)=(.*)$", EXAMPLE, re.M)
    assert len(pairs) >= 10
    for name, value in pairs:
        assert name == "ANTHROPIC_API_KEY" or f'"{name}"' in config, name
        if re.search("(PIN|PASSWORD|KEY|_USER|_FROM|EMAIL)$", name):
            assert value == "", name
        assert name not in ("PORT", "HCM_URL", "TEAM", "DATABASE_URL")       # the platform sets these


def test_secret_files_stay_out_of_git_and_out_of_the_image():
    ignored = (ROOT / ".dockerignore").read_text().split()
    assert {"**/.env*", "**/*.env", "data", "*.db"} <= set(ignored)
    assert "*.env" in (ROOT / ".gitignore").read_text().split()


def test_the_image_runs_without_root_and_can_use_the_ai_package():
    code = (ROOT / "Dockerfile").read_text()
    assert re.search(r"^USER app$", code, re.M) and "requirements-ai.txt" in code
    assert "--host 0.0.0.0 --port ${PORT:-8080}" in code
