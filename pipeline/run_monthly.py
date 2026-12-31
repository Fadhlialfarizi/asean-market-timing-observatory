"""Monthly orchestrator: World Bank WDI + official retail + UN Comtrade + stats."""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path

from pipeline.fetch_comtrade import fetch_comtrade
from pipeline.fetch_retail import fetch_retail
from pipeline.fetch_worldbank import fetch_worldbank

ROOT = Path(__file__).resolve().parent.parent


def main() -> int:
    parser = argparse.ArgumentParser(description="Run monthly macro/retail/trade refresh & stats pipeline.")
    parser.add_argument("--skip-comtrade", action="store_true")
    parser.add_argument("--skip-stats", action="store_true")
    args = parser.parse_args()

    results = {
        "worldbank": fetch_worldbank(root=ROOT),
        "retail": fetch_retail(root=ROOT),
    }
    if not args.skip_comtrade:
        results["comtrade"] = fetch_comtrade(root=ROOT)

    print("[run_monthly] summary:", json.dumps(results, indent=2))

    if not args.skip_stats and (ROOT / "stats" / "run_stats.py").exists():
        rc = subprocess.call([sys.executable, "-m", "stats.run_stats"], cwd=str(ROOT))
        if rc != 0:
            return rc

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
