"""Pluggable Google Trends client with anti-429 resilience & circuit breaker.

Notes:
- GeneralMills/pytrends was officially archived on 2025-04-17.
- This module exposes an abstract TrendsClient interface plus:
  1. ManagedHttpTrendsClient: self-contained requests.Session client hitting
     /trends/api/explore + /trends/api/widgetdata/multiline with cookie warmup,
     XSSI prefix stripping, randomized jitter, exponential backoff + full jitter,
     and circuit breaker (consecutive_429 >= 5).
  2. Proxy/official API hook via env vars TRENDS_PROXY_URL / GOOGLE_TRENDS_API_KEY
     so switching to a proxy or Google Trends Official API Alpha requires zero code edits.
"""

from __future__ import annotations

import json
import os
import random
import time
from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any

import requests

USER_AGENTS = [
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:132.0) Gecko/20100101 Firefox/132.0",
]

XSSI_PREFIX = ")]}'"


class CircuitBreakerOpen(RuntimeError):
    """Raised when consecutive HTTP 429 responses trip the circuit breaker."""


@dataclass
class TrendsFetchResult:
    ok: bool
    http_status: int | None
    status: str  # "ok", "rate_limited", "http_error", "empty", "parse_error", "circuit_open"
    points: list[dict[str, Any]] = field(default_factory=list)
    data_through_date: str | None = None
    error_message: str | None = None
    attempts: int = 1


class TrendsClient(ABC):
    """Abstract interface for fetching Google Trends Category ID interest-over-time."""

    @abstractmethod
    def fetch_category_series(
        self,
        *,
        geo: str,
        cat_id: int,
        timeframe: str = "today 5-y",
        hl: str = "en-US",
        tz: int = -420,
    ) -> TrendsFetchResult:
        raise NotImplementedError


def _strip_xssi(text: str) -> str:
    s = text.lstrip()
    if s.startswith(XSSI_PREFIX):
        nl = s.find("\n")
        if nl != -1:
            return s[nl + 1 :]
        return s[len(XSSI_PREFIX) :].lstrip(",").lstrip()
    return s


def _parse_multiline_points(payload: dict[str, Any]) -> list[dict[str, Any]]:
    timeline = payload.get("default", {}).get("timelineData", [])
    points: list[dict[str, Any]] = []
    for item in timeline:
        ts_raw = item.get("time")
        vals = item.get("value") or []
        fvals = item.get("formattedValue") or []
        if ts_raw is None or not vals:
            continue
        dt = datetime.fromtimestamp(int(ts_raw), tz=timezone.utc).date()
        # Preserve raw "<1" vs "0" distinction honestly for downstream stats
        raw_formatted = str(fvals[0]).strip() if fvals else str(vals[0])
        if raw_formatted == "<1":
            parsed_val: Any = "<1"
        else:
            try:
                parsed_val = int(vals[0])
            except (TypeError, ValueError):
                parsed_val = str(vals[0])
        points.append(
            {
                "date": dt.isoformat(),
                "value": parsed_val,
                "formatted_value": raw_formatted,
                "is_partial": bool(item.get("isPartial", False)),
            }
        )
    return points


class ManagedHttpTrendsClient(TrendsClient):
    """Self-contained HTTP session client for Google Trends explore/multiline."""

    BASE_URL = "https://trends.google.com"

    def __init__(
        self,
        *,
        proxy_url: str | None = None,
        api_key: str | None = None,
        timeout_s: float = 25.0,
        max_retries: int = 3,
        backoff_base_s: float = 20.0,
        backoff_cap_s: float = 180.0,
        circuit_breaker_threshold: int = 5,
    ) -> None:
        self.proxy_url = proxy_url if proxy_url is not None else os.environ.get("TRENDS_PROXY_URL", "").strip() or None
        self.api_key = api_key if api_key is not None else os.environ.get("GOOGLE_TRENDS_API_KEY", "").strip() or None
        self.timeout_s = timeout_s
        self.max_retries = max_retries
        self.backoff_base_s = backoff_base_s
        self.backoff_cap_s = backoff_cap_s
        self.circuit_breaker_threshold = circuit_breaker_threshold
        self.consecutive_429 = 0
        self._session: requests.Session | None = None
        self._warmed_up = False
        self._requests_since_warmup = 0

    def _new_session(self) -> requests.Session:
        sess = requests.Session()
        ua = random.choice(USER_AGENTS)
        sess.headers.update(
            {
                "User-Agent": ua,
                "Accept": "application/json, text/plain, */*",
                "Accept-Language": "en-US,en;q=0.9",
                "Referer": "https://trends.google.com/trends/explore",
            }
        )
        if self.proxy_url:
            sess.proxies.update({"http": self.proxy_url, "https": self.proxy_url})
        self._session = sess
        self._warmed_up = False
        self._requests_since_warmup = 0
        return sess

    def _ensure_warmup(self) -> requests.Session:
        if self._session is None or self._requests_since_warmup >= 20:
            self._new_session()
        assert self._session is not None
        if not self._warmed_up:
            try:
                resp = self._session.get(
                    f"{self.BASE_URL}/trends/explore",
                    params={"geo": "ID", "hl": "en-US"},
                    timeout=self.timeout_s,
                )
                if resp.status_code == 200 or "NID" in self._session.cookies:
                    self._warmed_up = True
            except requests.RequestException:
                # Proceed; explore call will surface real error if blocked
                self._warmed_up = True
        return self._session

    def _sleep_backoff(self, attempt: int) -> None:
        exp = min(self.backoff_cap_s, self.backoff_base_s * (2 ** max(0, attempt - 1)))
        # Full jitter
        delay = random.uniform(0.5 * exp, exp)
        time.sleep(delay)

    def fetch_category_series(
        self,
        *,
        geo: str,
        cat_id: int,
        timeframe: str = "today 5-y",
        hl: str = "en-US",
        tz: int = -420,
    ) -> TrendsFetchResult:
        if self.consecutive_429 >= self.circuit_breaker_threshold:
            return TrendsFetchResult(
                ok=False,
                http_status=429,
                status="circuit_open",
                error_message=f"Circuit breaker open after {self.consecutive_429} consecutive 429s",
                attempts=0,
            )

        # Hook for future official Google Trends Alpha API if GOOGLE_TRENDS_API_KEY is set
        if self.api_key:
            return TrendsFetchResult(
                ok=False,
                http_status=None,
                status="adapter_not_configured",
                error_message="GOOGLE_TRENDS_API_KEY present but official Alpha endpoint contract is not enabled in v1.0",
                attempts=0,
            )

        req_obj = {
            "comparisonItem": [{"keyword": "", "geo": geo, "time": timeframe}],
            "category": int(cat_id),
            "property": "",
        }
        last_status: int | None = None
        last_err: str | None = None

        for attempt in range(1, self.max_retries + 1):
            sess = self._ensure_warmup()
            self._requests_since_warmup += 1
            try:
                explore_resp = sess.get(
                    f"{self.BASE_URL}/trends/api/explore",
                    params={
                        "hl": hl,
                        "tz": str(tz),
                        "req": json.dumps(req_obj, separators=(",", ":")),
                    },
                    timeout=self.timeout_s,
                )
                last_status = explore_resp.status_code

                if explore_resp.status_code == 429:
                    self.consecutive_429 += 1
                    last_err = "HTTP 429 on /trends/api/explore"
                    if self.consecutive_429 >= self.circuit_breaker_threshold:
                        return TrendsFetchResult(
                            ok=False,
                            http_status=429,
                            status="circuit_open",
                            error_message=last_err,
                            attempts=attempt,
                        )
                    self._new_session()
                    if attempt < self.max_retries:
                        self._sleep_backoff(attempt)
                    continue

                if explore_resp.status_code != 200:
                    last_err = f"HTTP {explore_resp.status_code} on /trends/api/explore"
                    if attempt < self.max_retries and explore_resp.status_code >= 500:
                        self._sleep_backoff(attempt)
                        continue
                    return TrendsFetchResult(
                        ok=False,
                        http_status=explore_resp.status_code,
                        status="http_error",
                        error_message=last_err,
                        attempts=attempt,
                    )

                explore_data = json.loads(_strip_xssi(explore_resp.text))
                widgets = explore_data.get("widgets", [])
                ts_widget = next((w for w in widgets if w.get("id") == "TIMESERIES"), None)
                if not ts_widget or "token" not in ts_widget or "request" not in ts_widget:
                    return TrendsFetchResult(
                        ok=False,
                        http_status=200,
                        status="empty",
                        error_message="No TIMESERIES widget returned by explore",
                        attempts=attempt,
                    )

                # Brief human-like pause between explore and multiline
                time.sleep(random.uniform(0.4, 1.1))

                ml_resp = sess.get(
                    f"{self.BASE_URL}/trends/api/widgetdata/multiline",
                    params={
                        "hl": hl,
                        "tz": str(tz),
                        "req": json.dumps(ts_widget["request"], separators=(",", ":")),
                        "token": ts_widget["token"],
                    },
                    timeout=self.timeout_s,
                )
                last_status = ml_resp.status_code

                if ml_resp.status_code == 429:
                    self.consecutive_429 += 1
                    last_err = "HTTP 429 on /trends/api/widgetdata/multiline"
                    if self.consecutive_429 >= self.circuit_breaker_threshold:
                        return TrendsFetchResult(
                            ok=False,
                            http_status=429,
                            status="circuit_open",
                            error_message=last_err,
                            attempts=attempt,
                        )
                    self._new_session()
                    if attempt < self.max_retries:
                        self._sleep_backoff(attempt)
                    continue

                if ml_resp.status_code != 200:
                    last_err = f"HTTP {ml_resp.status_code} on /trends/api/widgetdata/multiline"
                    if attempt < self.max_retries and ml_resp.status_code >= 500:
                        self._sleep_backoff(attempt)
                        continue
                    return TrendsFetchResult(
                        ok=False,
                        http_status=ml_resp.status_code,
                        status="http_error",
                        error_message=last_err,
                        attempts=attempt,
                    )

                ml_data = json.loads(_strip_xssi(ml_resp.text))
                points = _parse_multiline_points(ml_data)
                if not points:
                    return TrendsFetchResult(
                        ok=False,
                        http_status=200,
                        status="empty",
                        error_message="Empty timelineData from multiline endpoint",
                        attempts=attempt,
                    )

                # Reset circuit breaker on real success
                self.consecutive_429 = 0
                # Data through date: last completed (or latest) point date
                complete_pts = [p for p in points if not p.get("is_partial")]
                through = complete_pts[-1]["date"] if complete_pts else points[-1]["date"]
                return TrendsFetchResult(
                    ok=True,
                    http_status=200,
                    status="ok",
                    points=points,
                    data_through_date=through,
                    attempts=attempt,
                )

            except json.JSONDecodeError as exc:
                last_err = f"JSON parse error: {exc}"
                if attempt < self.max_retries:
                    self._sleep_backoff(attempt)
                    continue
                return TrendsFetchResult(
                    ok=False,
                    http_status=last_status,
                    status="parse_error",
                    error_message=last_err,
                    attempts=attempt,
                )
            except requests.RequestException as exc:
                last_err = f"Request error: {exc}"
                if attempt < self.max_retries:
                    self._sleep_backoff(attempt)
                    continue
                return TrendsFetchResult(
                    ok=False,
                    http_status=last_status,
                    status="network_error",
                    error_message=last_err,
                    attempts=attempt,
                )

        return TrendsFetchResult(
            ok=False,
            http_status=last_status,
            status="rate_limited" if last_status == 429 else "http_error",
            error_message=last_err,
            attempts=self.max_retries,
        )


def build_default_trends_client(**kwargs: Any) -> TrendsClient:
    """Factory returning the configured TrendsClient adapter."""
    return ManagedHttpTrendsClient(**kwargs)
