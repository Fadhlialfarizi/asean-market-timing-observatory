"""Twice-weekly orchestrator: Google Trends shard refresh + stats recomputation."""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path

from pipeline.fetch_trends import run_fetch_trends

ROOT = Path(__file__).resolve().parent.parent


def main() -> int:
    parser = argparse.ArgumentParser(description="Run weekly Trends refresh & stats pipeline.")
    parser.add_argument("--mode", choices=["ci", "local"], default="ci")
    parser.add_argument("--max-series", type=int, default=60)
    parser.add_argument("--countries", type=str, default="")
    parser.add_argument("--skip-stats", action="store_true")
    args = parser.parse_args()

    # PRD §4.5: gentler pacing in CI to avoid datacenter 429s
    if args.mode == "ci":
        j_min, j_max, cd_min, cd_max = 8.0, 18.0, 45.0, 90.0
    else:
        j_min, j_max, cd_min, cd_max = 3.0, 6.0, 20.0, 35.0

    c_filter = {x.strip().upper() for x in args.countries.split(",") if x.strip()} or None
    summary = run_fetch_trends(
        root=ROOT,
        max_series=args.max_series,
        countries_filter=c_filter,
        jitter_min_s=j_min,
        jitter_max_s=j_max,
        batch_size=15,
        batch_cooldown_min_s=cd_min,
        batch_cooldown_max_s=cd_max,
    )
    print("[run_weekly] fetch summary:", json.dumps(summary, indent=2))

    if not args.skip_stats and (ROOT / "stats" / "run_stats.py").exists():
        rc = subprocess.call([sys.executable, "-m", "stats.run_stats"], cwd=str(ROOT))
        if rc != 0:
            return rc

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
