"""The reporting marts (files 16-19) build on the hackathon server's own table structure.

Each mart file runs in an offline ClickHouse of the server's version, against the analytics
tables it reads as they are on the server (analytics_sources.sql, structure only, no data),
filled with fixed-seed random rows for two tenants and two campaigns (build_marts.sh).
The tests check what the files promise: a build writes only the tenant and campaign asked
for, building again replaces rows instead of adding them, and building one tenant leaves
the others alone.

Needs Docker and the image clickhouse/clickhouse-server:25.7 (or CLICKHOUSE_IMAGE);
skipped without them. No network: the container runs with --network none.

    python3 -m pytest hackathon/ddl/tests
"""

import os
import re
import shutil
import subprocess
from pathlib import Path

import pytest

TESTS = Path(__file__).resolve().parent
DDL = TESTS.parent
IMAGE = os.environ.get("CLICKHOUSE_IMAGE", "clickhouse/clickhouse-server:25.7")

# (mart file, campaign). File 16 also builds every campaign of a tenant at once ('').
CASES = [
    ("16_reporting_child_marts.sql", "CMP-A"),
    ("16_reporting_child_marts.sql", ""),
    ("17_reporting_stock_marts.sql", "CMP-A"),
    ("18_reporting_household_marts.sql", "CMP-A"),
    ("19_reporting_user_marts.sql", "CMP-A"),
]


def docker_ready():
    if not shutil.which("docker"):
        return "Docker is not installed"
    found = subprocess.run(["docker", "image", "inspect", IMAGE], capture_output=True)
    return None if found.returncode == 0 else f"image {IMAGE} not present (docker pull {IMAGE})"


pytestmark = pytest.mark.skipif(bool(docker_ready()), reason=docker_ready() or "")


@pytest.fixture(scope="module", params=CASES, ids=lambda case: f"{case[0][:2]}-{case[1] or 'all-campaigns'}")
def build(request):
    """Run build_marts.sh once per case; return {phase: {table: (rows, t1, other tenants, other campaigns)}}."""
    file, campaign = request.param
    run = subprocess.run(
        [
            "docker",
            "run",
            "--rm",
            "--network",
            "none",
            "-v",
            f"{DDL}:/ddl:ro",
            "-v",
            f"{TESTS}:/tests:ro",
            IMAGE,
            "bash",
            "/tests/build_marts.sh",
            file,
            campaign,
        ],
        capture_output=True,
        text=True,
        timeout=600,
    )
    if run.returncode:
        pytest.fail(f"{file} did not build (campaign {campaign!r}):\n{run.stderr[-2000:]}")
    phases = {}
    for line in run.stdout.splitlines():
        kind, phase, table, *counts = line.split("\t")
        if kind == "rows":
            phases.setdefault(phase, {})[table] = tuple(int(c) for c in counts)
    expected = set(re.findall(r"CREATE TABLE IF NOT EXISTS unifyhack_workspace\.(\w+)", (DDL / file).read_text()))
    return {"file": file, "campaign": campaign, "expected": expected, **phases}


def test_build_creates_every_table_of_the_file(build):
    assert build["expected"], "no CREATE TABLE found in the file"
    assert set(build["first"]) == build["expected"]


def test_build_writes_rows(build):
    # Not every table gets rows from random data (some filter on fixed status words),
    # but a file that writes nothing at all would make the other checks empty.
    assert sum(rows for rows, *_ in build["first"].values()) > 0


def test_build_writes_only_the_requested_tenant(build):
    for table, (rows, t1, other_tenants, _) in build["first"].items():
        if t1 >= 0:
            assert (rows, other_tenants) == (t1, 0), table


def test_build_writes_only_the_requested_campaign(build):
    if not build["campaign"]:
        pytest.skip("every campaign was asked for")
    for table, (*_, other_campaigns) in build["first"].items():
        assert other_campaigns <= 0, table


def test_building_again_replaces_rows(build):
    assert build["second"] == build["first"]


def test_building_another_tenant_keeps_the_first(build):
    for table, (_, t1, *_) in build["first"].items():
        assert build["after_t2"][table][1] == t1, table
