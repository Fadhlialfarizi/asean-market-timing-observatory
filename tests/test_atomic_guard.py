"""AC-03: Zero-mock atomic write and strict never-overwrite snapshot guard tests."""

from __future__ import annotations

from pathlib import Path

import pytest

from pipeline.atomic_io import (
    atomic_write_json,
    file_sha256,
    save_trends_snapshot_guarded,
)


def _make_valid_snapshot(n_rows: int = 200) -> dict:
    return {
        "schema_version": "1.0.0",
        "iso2": "ID",
        "sector_id": "fashion_apparel",
        "trends_cat_id": 68,
        "fetched_at_utc": "2026-12-30T00:00:00Z",
        "points": [{"date": f"2022-01-{(i % 28) + 1:02d}", "value": 20 + (i % 50)} for i in range(n_rows)],
    }


def test_ac03_never_overwrite_guard_preserves_sha256(tmp_path: Path) -> None:
    """Reject HTTP 429, 5xx, empty payload, <80% row drop, and all-zeros; keep exact sha256."""
    snap_path = tmp_path / "id" / "fashion_apparel.json"
    initial = _make_valid_snapshot(200)
    saved, reason = save_trends_snapshot_guarded(snap_path, initial, http_status=200)
    assert saved is True
    assert reason == "ok"
    sha_before = file_sha256(snap_path)

    # 1. HTTP 429 rate-limited response
    ok, r1 = save_trends_snapshot_guarded(snap_path, _make_valid_snapshot(200), http_status=429)
    assert ok is False and "429" in r1
    assert file_sha256(snap_path) == sha_before

    # 2. HTTP 503 server error
    ok, r2 = save_trends_snapshot_guarded(snap_path, _make_valid_snapshot(200), http_status=503)
    assert ok is False and "503" in r2
    assert file_sha256(snap_path) == sha_before

    # 3. Empty payload
    ok, r3 = save_trends_snapshot_guarded(snap_path, {"points": []}, http_status=200)
    assert ok is False and r3 == "empty_payload"
    assert file_sha256(snap_path) == sha_before

    # 4. Row drop < 80% of valid snapshot (159 < 160)
    ok, r4 = save_trends_snapshot_guarded(snap_path, _make_valid_snapshot(159), http_status=200)
    assert ok is False and r4.startswith("row_drop_")
    assert file_sha256(snap_path) == sha_before

    # 5. All-zeros series when previous snapshot had >10 nonzero weeks
    all_zeros = {
        "iso2": "ID",
        "sector_id": "fashion_apparel",
        "points": [{"date": f"2022-01-{(i % 28) + 1:02d}", "value": 0} for i in range(200)],
    }
    ok, r5 = save_trends_snapshot_guarded(snap_path, all_zeros, http_status=200)
    assert ok is False and r5.startswith("all_zero_")
    assert file_sha256(snap_path) == sha_before

    # 6. Valid refreshed snapshot (>=80% rows & nonzero) IS accepted and atomically replaces
    refreshed = _make_valid_snapshot(205)
    ok, r6 = save_trends_snapshot_guarded(snap_path, refreshed, http_status=200)
    assert ok is True and r6 == "ok"
    assert file_sha256(snap_path) != sha_before


def test_atomic_write_rejects_nan_and_inf(tmp_path: Path) -> None:
    """atomic_write_json must refuse NaN/Infinity without creating or corrupting target file."""
    target = tmp_path / "out.json"
    atomic_write_json(target, {"ok": 1.0})
    sha_before = file_sha256(target)

    with pytest.raises(ValueError, match="Non-finite"):
        atomic_write_json(target, {"bad": float("nan")})
    assert file_sha256(target) == sha_before

    with pytest.raises(ValueError, match="Non-finite"):
        atomic_write_json(target, {"bad": [1.0, float("inf")]})
    assert file_sha256(target) == sha_before
