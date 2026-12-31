"""AC-13: GitHub Actions workflow YAML integrity & CI quality-gate verification."""

from __future__ import annotations

from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parent.parent
WF_DIR = ROOT / ".github" / "workflows"


def _load_wf(filename: str) -> dict:
    path = WF_DIR / filename
    assert path.exists(), f"Missing workflow file: {path}"
    data = yaml.safe_load(path.read_text(encoding="utf-8"))
    assert isinstance(data, dict)
    return data


def _check_common_workflow_invariants(wf: dict, expected_cron: str) -> None:
    # PyYAML parses bare `on:` as boolean True in YAML 1.1
    triggers = wf.get("on") if "on" in wf else wf.get(True)
    assert isinstance(triggers, dict), "Missing workflow trigger block"
    assert "workflow_dispatch" in triggers
    crons = [s["cron"] for s in triggers.get("schedule", [])]
    assert expected_cron in crons, f"Expected cron {expected_cron}, got {crons}"

    assert wf.get("permissions", {}).get("contents") == "write"
    assert "concurrency" in wf and wf["concurrency"].get("cancel-in-progress") is False

    jobs = wf.get("jobs", {})
    assert len(jobs) >= 1
    job = next(iter(jobs.values()))
    assert job.get("runs-on") == "ubuntu-latest"

    steps = job.get("steps", [])
    py_step = next((s for s in steps if str(s.get("uses", "")).startswith("actions/setup-python@")), None)
    assert py_step is not None
    assert str(py_step.get("with", {}).get("python-version")) == "3.12"

    all_run_cmds = "\n".join(str(s.get("run", "")) for s in steps)
    assert "pytest tests/ -q" in all_run_cmds
    assert "scripts/validate_contracts.py" in all_run_cmds
    assert "github-actions[bot]" in all_run_cmds
    assert "git diff --staged --quiet" in all_run_cmds

    # Ensure quality gate runs BEFORE git commit
    idx_gate = next(i for i, s in enumerate(steps) if "validate_contracts.py" in str(s.get("run", "")))
    idx_commit = next(i for i, s in enumerate(steps) if "git commit" in str(s.get("run", "")))
    assert idx_gate < idx_commit, "Quality gate must run BEFORE git commit"


def test_ac13_weekly_trends_workflow_yaml() -> None:
    wf = _load_wf("weekly-trends-update.yml")
    _check_common_workflow_invariants(wf, expected_cron="0 3 * * 1,4")


def test_ac13_monthly_macro_trade_workflow_yaml() -> None:
    wf = _load_wf("monthly-macro-trade-update.yml")
    _check_common_workflow_invariants(wf, expected_cron="0 4 5 * *")
