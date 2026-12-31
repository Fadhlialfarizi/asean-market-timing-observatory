"""Atomic JSON I/O and strict never-overwrite snapshot guards.

Guarantees:
- Temp file write -> flush -> fsync() -> JSON parse/validate (no NaN/Infinity) -> os.replace()
- Never overwrites a valid existing snapshot with:
  - HTTP error / empty payload
  - < 80% row count compared to the valid existing snapshot
  - All-zero series when the valid existing snapshot had non_zero_weeks > 10
"""

from __future__ import annotations

import hashlib
import json
import math
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


class SnapshotGuardError(ValueError):
    """Raised when a candidate snapshot violates the never-overwrite guard."""


def _assert_no_nan_inf(obj: Any, path: str = "$") -> None:
    if isinstance(obj, float):
        if math.isnan(obj) or math.isinf(obj):
            raise ValueError(f"Non-finite float ({obj}) found at {path}")
    elif isinstance(obj, dict):
        for k, v in obj.items():
            _assert_no_nan_inf(v, f"{path}.{k}")
    elif isinstance(obj, list):
        for i, v in enumerate(obj):
            _assert_no_nan_inf(v, f"{path}[{i}]")


def atomic_write_json(path: Path, payload: Any, *, indent: int | None = 2) -> None:
    """Atomically write JSON with strict finite-number checking and fsync."""
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    _assert_no_nan_inf(payload)
    serialized = json.dumps(
        payload,
        ensure_ascii=False,
        allow_nan=False,
        indent=indent,
        separators=(",", ":") if indent is None else None,
    )
    # Re-parse round-trip validation before committing to disk
    json.loads(serialized)

    tmp_path = target.with_name(f"{target.name}.{os.getpid()}.tmp")
    try:
        with tmp_path.open("w", encoding="utf-8") as fh:
            fh.write(serialized)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp_path, target)
    except Exception:
        if tmp_path.exists():
            try:
                tmp_path.unlink()
            except OSError:
                pass
        raise


def atomic_write_bytes(path: Path, data: bytes) -> None:
    """Atomically write binary bytes with fsync and os.replace."""
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = target.with_name(f"{target.name}.{os.getpid()}.tmp")
    try:
        with tmp_path.open("wb") as fh:
            fh.write(data)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp_path, target)
    except Exception:
        if tmp_path.exists():
            try:
                tmp_path.unlink()
            except OSError:
                pass
        raise


def read_json_if_exists(path: Path) -> Any | None:
    """Load JSON file if present and valid; return None otherwise."""
    p = Path(path)
    if not p.exists():
        return None
    try:
        with p.open("r", encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, json.JSONDecodeError):
        return None


def file_sha256(path: Path) -> str:
    h = hashlib.sha256()
    with Path(path).open("rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def _parse_numeric_value(val: Any) -> float:
    if val is None:
        return 0.0
    if isinstance(val, (int, float)):
        return float(val) if math.isfinite(val) else 0.0
    s = str(val).strip()
    if s in ("", "-"):
        return 0.0
    if s == "<1":
        return 0.5
    try:
        v = float(s)
        return v if math.isfinite(v) else 0.0
    except ValueError:
        return 0.0


def count_nonzero_rows(rows: list[dict[str, Any]], value_key: str = "value") -> int:
    return sum(1 for r in rows if _parse_numeric_value(r.get(value_key)) > 0.0)


def validate_trends_candidate(
    candidate_rows: list[dict[str, Any]] | None,
    existing_snapshot: dict[str, Any] | None,
    *,
    http_status: int | None = 200,
    value_key: str = "value",
) -> tuple[bool, str]:
    """Check whether a fetched Trends series may replace an existing snapshot.

    Returns (allowed, reason).
    """
    if http_status is not None and (http_status == 429 or http_status >= 400):
        return False, f"http_error_{http_status}"

    if not candidate_rows:
        return False, "empty_payload"

    if existing_snapshot:
        prev_rows = existing_snapshot.get("points") or existing_snapshot.get("rows") or []
        prev_n = len(prev_rows)
        new_n = len(candidate_rows)
        if prev_n > 0 and new_n < math.ceil(0.80 * prev_n):
            return False, f"row_drop_{new_n}_vs_{prev_n}"

        prev_nz = count_nonzero_rows(prev_rows, value_key=value_key)
        new_nz = count_nonzero_rows(candidate_rows, value_key=value_key)
        if prev_nz > 10 and new_nz == 0:
            return False, f"all_zero_vs_prev_nonzero_{prev_nz}"

    return True, "ok"


def save_trends_snapshot_guarded(
    path: Path,
    candidate_payload: dict[str, Any],
    *,
    http_status: int | None = 200,
    points_key: str = "points",
    value_key: str = "value",
) -> tuple[bool, str]:
    """Atomically save a Trends snapshot ONLY if it passes the never-overwrite guard.

    If rejected and a valid existing snapshot is present, the existing file is
    left strictly byte-for-byte untouched.
    """
    existing = read_json_if_exists(path)
    candidate_rows = candidate_payload.get(points_key) if isinstance(candidate_payload, dict) else None
    allowed, reason = validate_trends_candidate(
        candidate_rows,
        existing,
        http_status=http_status,
        value_key=value_key,
    )
    if not allowed:
        return False, reason

    atomic_write_json(path, candidate_payload, indent=2)
    return True, "ok"


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
