"""Arc Hash Index — Lightweight Discord Webhook Notifier for #arc-hash-alerts.

Posts ArcXBT v2.0 branded Discord embeds on regime shifts (BUY_SPOT <-> NEUTRAL <-> RENT_HASH)
or on scheduled periodic updates, with anti-spam state persistence and HTTP 429 retry/backoff.

Environment variables (never hardcode secrets):
  DISCORD_WEBHOOK_URL   Target Discord webhook URL for #arc-hash-alerts
  DISCORD_ALERT_ROLE_ID Optional Discord role ID (pinged via <@&ID> ONLY on regime shifts)
  DRY_RUN               When true/1/yes, prints JSON payload to stdout without POSTing
  DISCORD_STATE_FILE    Path to local anti-spam state file (default: .last_regime.json)
  SUPABASE_URL          Optional: fetch latest snapshot directly from public.survey_snapshots
  SUPABASE_SERVICE_ROLE_KEY  Optional: paired with SUPABASE_URL
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import sys
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Mapping

import httpx
from dotenv import load_dotenv

from collector.analytics import CANONICAL_REGIME_BASIS, classify_canonical_regime
from collector.config import PRIMARY_CHAIN_ID, SATS_PER_BTC

logger = logging.getLogger(__name__)

FRESHNESS_TIER_LIVE_PRO = "LIVE PRO"
FRESHNESS_TIER_DELAYED_PUBLIC = "DELAYED PUBLIC >=30m"

# Strict ArcXBT v2.0 Brand Palette (decimal integers for Discord embed.color)
REGIME_COLORS: dict[str, int] = {
    "RENT_HASH": 1477206,   # #168A56 — Signal Emerald
    "NEUTRAL": 16733952,    # #FF5700 — Baton Orange
    "BUY_SPOT": 13187883,   # #C93B2B — Alert Red
}

VALID_REGIMES = frozenset(REGIME_COLORS.keys())

EMBED_FOOTER_TEXT = (
    "Arc Hash Index · Basis: EFFECTIVE_85_EFF · Not financial advice"
)

DEFAULT_STATE_FILE = ".last_regime.json"


def _parse_bool(raw: str | None, default: bool = False) -> bool:
    if raw is None:
        return default
    return raw.strip().lower() in ("1", "true", "yes", "on")


def _fmt_btc_rate(val: float | None) -> str:
    if val is None:
        return "—"
    return f"{val:.8f}"


def _fmt_spread(val: float | None) -> str:
    if val is None:
        return "—"
    sign = "+" if val > 0 else ""
    return f"{sign}{val:.2f}%"


def _fmt_usd(val: float | None) -> str:
    if val is None:
        return "—"
    return f"${val:,.2f}"


def _fmt_difficulty(val: str | int | float | None) -> str:
    if val is None or val == "":
        return "—"
    if isinstance(val, str):
        try:
            num = float(val)
        except ValueError:
            return val
    else:
        num = float(val)
    if num >= 1e9:
        return f"{num / 1e9:.3f}G ({num:,.0f})"
    if num >= 1e6:
        return f"{num / 1e6:.3f}M ({num:,.0f})"
    return f"{num:,.2f}"


def _normalize_iso_timestamp(raw: str | datetime | None) -> str:
    if isinstance(raw, datetime):
        return raw.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")
    if isinstance(raw, str) and raw.strip():
        return raw.strip()
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _normalize_regime(raw: Any) -> str | None:
    if raw is None:
        return None
    text = str(raw).strip().upper()
    return text if text in VALID_REGIMES else None


@dataclass(frozen=True)
class TelemetryAlertInput:
    """Normalized telemetry payload accepted by the Discord alert formatter."""

    regime: str
    previous_regime: str | None
    hashprice_btc_th_day: float
    rental_p10: float
    rental_p50: float
    rental_p90: float
    spread_pct: float
    difficulty: str | float | int
    xbt_price_usd: float
    timestamp: str
    chain_id: str = PRIMARY_CHAIN_ID
    regime_basis: str = CANONICAL_REGIME_BASIS
    freshness_tier: str = FRESHNESS_TIER_DELAYED_PUBLIC
    raw_spread_pct: float | None = None

    @classmethod
    def from_dict(
        cls,
        data: Mapping[str, Any],
        *,
        fallback_previous_regime: str | None = None,
    ) -> "TelemetryAlertInput":
        raw_regime = str(data.get("regime") or "").strip().upper()
        if raw_regime not in VALID_REGIMES:
            raise ValueError(f"Invalid regime {raw_regime!r}; expected one of {sorted(VALID_REGIMES)}")

        prev_regime = _normalize_regime(data.get("previous_regime"))
        if prev_regime is None:
            prev_regime = _normalize_regime(fallback_previous_regime)

        raw_spread_val = data.get("raw_spread_pct")
        raw_spread = float(raw_spread_val) if raw_spread_val is not None and raw_spread_val != "" else None

        return cls(
            regime=raw_regime,
            previous_regime=prev_regime,
            hashprice_btc_th_day=float(data["hashprice_btc_th_day"]),
            rental_p10=float(data["rental_p10"]),
            rental_p50=float(data["rental_p50"]),
            rental_p90=float(data["rental_p90"]),
            spread_pct=float(data["spread_pct"]),
            difficulty=data["difficulty"],
            xbt_price_usd=float(data["xbt_price_usd"]),
            timestamp=_normalize_iso_timestamp(data.get("timestamp")),
            chain_id=str(data.get("chain_id") or PRIMARY_CHAIN_ID).strip() or PRIMARY_CHAIN_ID,
            regime_basis=str(data.get("regime_basis") or CANONICAL_REGIME_BASIS).strip() or CANONICAL_REGIME_BASIS,
            freshness_tier=str(data.get("freshness_tier") or FRESHNESS_TIER_DELAYED_PUBLIC).strip() or FRESHNESS_TIER_DELAYED_PUBLIC,
            raw_spread_pct=raw_spread,
        )

    @classmethod
    def from_snapshot_row(
        cls,
        row: Mapping[str, Any],
        *,
        previous_regime: str | None = None,
        freshness_tier: str = FRESHNESS_TIER_LIVE_PRO,
    ) -> "TelemetryAlertInput":
        """Convert a public.survey_snapshots row (sats/TH/day) into BTC/TH/day alert input."""
        eff_spread_raw = row.get("arb_spread_pct_eff_p50")
        eff_spread = float(eff_spread_raw) if eff_spread_raw is not None and eff_spread_raw != "" else None

        raw_spread_val = row.get("arb_spread_pct_p50")
        raw_spread = float(raw_spread_val) if raw_spread_val is not None and raw_spread_val != "" else None

        # Canonical regime from survey_snapshots.regime_signal (or derived strictly from effective spread)
        regime = _normalize_regime(row.get("regime_signal"))
        if regime is None and eff_spread is not None:
            regime = _normalize_regime(classify_canonical_regime(eff_spread))

        def _sats_to_btc(key: str, default: float = 0.0) -> float:
            raw = row.get(key)
            if raw is None or raw == "":
                return default
            return float(raw) / SATS_PER_BTC

        p50_btc = _sats_to_btc("rent_p50_median")
        primary_spread = eff_spread if eff_spread is not None else (raw_spread if raw_spread is not None else 0.0)
        return cls(
            regime=regime or "",
            previous_regime=_normalize_regime(previous_regime),
            hashprice_btc_th_day=_sats_to_btc("network_yield_native"),
            rental_p10=_sats_to_btc("rent_p10", default=p50_btc),
            rental_p50=p50_btc,
            rental_p90=_sats_to_btc("rent_p90", default=p50_btc),
            spread_pct=primary_spread,
            difficulty=row.get("xbt_difficulty") or 0,
            xbt_price_usd=float(row.get("xbt_usd") or 0.0),
            timestamp=_normalize_iso_timestamp(row.get("snapshot_ts")),
            chain_id=str(row.get("chain_id") or PRIMARY_CHAIN_ID).strip() or PRIMARY_CHAIN_ID,
            regime_basis=CANONICAL_REGIME_BASIS,
            freshness_tier=freshness_tier,
            raw_spread_pct=raw_spread,
        )

    @property
    def is_regime_shift(self) -> bool:
        return bool(
            self.previous_regime in VALID_REGIMES
            and self.regime in VALID_REGIMES
            and self.previous_regime != self.regime
        )


def load_last_regime_state(state_file: str | Path = DEFAULT_STATE_FILE) -> dict[str, Any]:
    """Read `.last_regime.json` safely; returns empty dict if absent or corrupt."""
    path = Path(state_file)
    if not path.exists():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, json.JSONDecodeError) as exc:
        logger.warning("Could not read state file %s (%s); starting fresh", path, exc)
        return {}


def extract_matching_prior_regime(
    prior_state: Mapping[str, Any],
    *,
    chain_id: str,
    regime_basis: str,
) -> str | None:
    """Return prior regime only if it matches the same `(chain_id, regime_basis)` tuple."""
    if not prior_state:
        return None
    stored_chain = prior_state.get("chain_id")
    if stored_chain and str(stored_chain).strip() != chain_id:
        return None
    stored_basis = prior_state.get("regime_basis")
    if stored_basis and str(stored_basis).strip() != regime_basis:
        return None
    return _normalize_regime(prior_state.get("regime_signal") or prior_state.get("regime"))


def save_last_regime_state(
    regime: str,
    timestamp: str,
    state_file: str | Path = DEFAULT_STATE_FILE,
    *,
    chain_id: str = PRIMARY_CHAIN_ID,
    regime_basis: str = CANONICAL_REGIME_BASIS,
) -> None:
    """Persist `(chain_id, regime_basis, regime_signal)` atomically to prevent duplicate shift alerts."""
    path = Path(state_file)
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "chain_id": chain_id,
        "regime_basis": regime_basis,
        "regime_signal": regime,
        "regime": regime,
        "timestamp": timestamp,
        "updated_at": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
    }
    tmp_path = path.with_suffix(path.suffix + ".tmp")
    tmp_path.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    tmp_path.replace(path)


def build_discord_alert_payload(
    alert: TelemetryAlertInput,
    *,
    role_id: str | None = None,
) -> dict[str, Any]:
    """Build the strict ArcXBT v2.0 Discord Webhook JSON payload."""
    if alert.regime not in VALID_REGIMES:
        raise ValueError(f"Cannot format Discord embed for missing/invalid regime {alert.regime!r}")

    shifted = alert.is_regime_shift
    title = (
        f"Regime Shift: {alert.previous_regime} → {alert.regime}"
        if shifted
        else f"Arc Hash Index Update — {alert.regime}"
    )

    clean_role = (role_id or "").strip()
    content = f"<@&{clean_role}>" if (shifted and clean_role) else ""

    spread_value = f"**{_fmt_spread(alert.spread_pct)}** *(effective all-in)*"
    if alert.raw_spread_pct is not None:
        spread_value += f"\nRaw baseline: `{_fmt_spread(alert.raw_spread_pct)}`"

    footer_text = (
        f"Arc Hash Index · Basis: {alert.regime_basis} · Tier: {alert.freshness_tier} "
        f"· {alert.chain_id} · Not financial advice"
    )

    embed: dict[str, Any] = {
        "title": title,
        "color": REGIME_COLORS[alert.regime],
        "fields": [
            {
                "name": "Median Rental (P50)",
                "value": f"`{_fmt_btc_rate(alert.rental_p50)} BTC/TH/day`",
                "inline": True,
            },
            {
                "name": "Clearing Band (P10–P90)",
                "value": f"`{_fmt_btc_rate(alert.rental_p10)} – {_fmt_btc_rate(alert.rental_p90)}`",
                "inline": True,
            },
            {
                "name": "Hashprice",
                "value": f"`{_fmt_btc_rate(alert.hashprice_btc_th_day)} BTC/TH/day`",
                "inline": True,
            },
            {
                "name": "Arbitrage Spread",
                "value": spread_value,
                "inline": True,
            },
            {
                "name": "XBT Spot",
                "value": f"`{_fmt_usd(alert.xbt_price_usd)}`",
                "inline": True,
            },
            {
                "name": "Network Difficulty",
                "value": f"`{_fmt_difficulty(alert.difficulty)}`",
                "inline": True,
            },
            {
                "name": "Signal Basis & Tier",
                "value": f"`{alert.regime_basis}` · `{alert.freshness_tier}`",
                "inline": False,
            },
        ],
        "footer": {
            "text": footer_text,
        },
        "timestamp": alert.timestamp,
    }

    payload: dict[str, Any] = {
        "username": "Arc Hash Index",
        "embeds": [embed],
    }
    if content:
        payload["content"] = content
        payload["allowed_mentions"] = {"roles": [clean_role]}
    return payload


def _extract_retry_after(response: httpx.Response, default_delay: float) -> float:
    """Respect Discord's `retry_after` JSON field or `Retry-After` HTTP header."""
    try:
        body = response.json()
        if isinstance(body, dict) and body.get("retry_after") is not None:
            return max(0.25, float(body["retry_after"]))
    except Exception:
        pass
    header_val = response.headers.get("Retry-After") or response.headers.get("retry-after")
    if header_val:
        try:
            return max(0.25, float(header_val))
        except ValueError:
            pass
    return default_delay


def post_discord_webhook(
    webhook_url: str,
    payload: dict[str, Any],
    *,
    client: httpx.Client | None = None,
    max_retries: int = 3,
    base_backoff: float = 1.5,
    timeout: float = 15.0,
    sleep_fn: Callable[[float], None] = time.sleep,
) -> dict[str, Any]:
    """POST payload to Discord with HTTP 429 (`retry_after`) and 5xx exponential backoff."""
    url = webhook_url.strip()
    if not url:
        raise ValueError("DISCORD_WEBHOOK_URL is required when not in DRY_RUN mode")

    owns_client = client is None
    http = client if client is not None else httpx.Client(timeout=timeout)
    try:
        for attempt in range(max_retries + 1):
            resp = http.post(url, json=payload)
            status = resp.status_code

            if 200 <= status < 300:
                logger.info("Discord alert delivered (HTTP %d)", status)
                return {"ok": True, "status_code": status, "attempts": attempt + 1}

            if status == 429 and attempt < max_retries:
                wait_s = _extract_retry_after(resp, base_backoff * (2**attempt))
                logger.warning(
                    "Discord rate limited (HTTP 429); retrying in %.2fs (attempt %d/%d)",
                    wait_s,
                    attempt + 1,
                    max_retries,
                )
                sleep_fn(wait_s)
                continue

            if status >= 500 and attempt < max_retries:
                wait_s = base_backoff * (2**attempt)
                logger.warning(
                    "Discord server error (HTTP %d); retrying in %.2fs (attempt %d/%d)",
                    status,
                    wait_s,
                    attempt + 1,
                    max_retries,
                )
                sleep_fn(wait_s)
                continue

            logger.error("Discord webhook failed (HTTP %d): %s", status, resp.text[:300])
            resp.raise_for_status()
    finally:
        if owns_client:
            http.close()

    raise RuntimeError("Discord webhook exhausted retries")


def fetch_latest_pair_from_supabase(
    supabase_url: str,
    service_role_key: str,
    *,
    chain_id: str = PRIMARY_CHAIN_ID,
) -> tuple[dict[str, Any], dict[str, Any] | None]:
    """Fetch the latest 2 snapshot rows from public.survey_snapshots for stateless shift detection."""
    from supabase import create_client

    client = create_client(supabase_url, service_role_key)
    resp = (
        client.table("survey_snapshots")
        .select(
            "chain_id,snapshot_ts,regime_signal,network_yield_native,rent_p10,rent_p50_median,"
            "rent_p90,arb_spread_pct_eff_p50,arb_spread_pct_p50,raw_premium_pct_p50,"
            "xbt_difficulty,xbt_usd"
        )
        .eq("chain_id", chain_id)
        .order("snapshot_ts", desc=True)
        .limit(2)
        .execute()
    )
    rows = getattr(resp, "data", None) or []
    if not rows:
        raise RuntimeError(f"No survey_snapshots found for chain_id={chain_id!r}")
    latest = rows[0]
    previous = rows[1] if len(rows) >= 2 else None
    return latest, previous


def fetch_latest_from_supabase(
    supabase_url: str,
    service_role_key: str,
    *,
    chain_id: str = PRIMARY_CHAIN_ID,
) -> dict[str, Any]:
    """Fetch the most recent snapshot row from public.survey_snapshots."""
    latest, _ = fetch_latest_pair_from_supabase(
        supabase_url, service_role_key, chain_id=chain_id
    )
    return latest


def sample_test_input() -> dict[str, Any]:
    """Deterministic sample payload for `--test` / `DRY_RUN=true` verification."""
    return {
        "chain_id": PRIMARY_CHAIN_ID,
        "regime_basis": CANONICAL_REGIME_BASIS,
        "freshness_tier": FRESHNESS_TIER_LIVE_PRO,
        "regime": "RENT_HASH",
        "previous_regime": "BUY_SPOT",
        "hashprice_btc_th_day": 0.00003992,
        "rental_p10": 0.00002510,
        "rental_p50": 0.00002641,
        "rental_p90": 0.00003580,
        "spread_pct": 18.45,
        "raw_spread_pct": 52.08,
        "difficulty": 5588258188.78,
        "xbt_price_usd": 168.91,
        "timestamp": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
    }


def notify_arc_hash_alert(
    alert: TelemetryAlertInput,
    *,
    webhook_url: str | None = None,
    role_id: str | None = None,
    dry_run: bool = False,
    on_shift_only: bool = False,
    state_file: str | Path = DEFAULT_STATE_FILE,
    client: httpx.Client | None = None,
) -> dict[str, Any]:
    """Evaluate anti-spam state, build embed, and dispatch (or print in dry-run)."""
    normalized_regime = _normalize_regime(alert.regime)
    if normalized_regime is None:
        logger.warning(
            "Missing or invalid regime (%r) for %s [%s]; skipping Discord post (NO_CHANGE)",
            alert.regime,
            alert.chain_id,
            alert.regime_basis,
        )
        return {
            "ok": True,
            "skipped": True,
            "reason": "NO_CHANGE",
            "detail": "missing_or_invalid_regime",
            "chain_id": alert.chain_id,
            "regime_basis": alert.regime_basis,
            "regime": None,
            "previous_regime": _normalize_regime(alert.previous_regime),
        }

    prior_state = load_last_regime_state(state_file)
    stored_regime = extract_matching_prior_regime(
        prior_state,
        chain_id=alert.chain_id,
        regime_basis=alert.regime_basis,
    )

    # Resolve previous_regime from persisted state when caller did not supply a valid one
    explicit_prev = _normalize_regime(alert.previous_regime)
    effective_prev = explicit_prev if explicit_prev is not None else stored_regime

    # Anti-spam: if persisted state for the same (chain_id, regime_basis) already recorded
    # this exact regime, suppress shift re-alerting across periodic/heartbeat or delayed runs.
    if stored_regime == normalized_regime and explicit_prev != normalized_regime:
        effective_prev = stored_regime

    resolved = TelemetryAlertInput(
        regime=normalized_regime,
        previous_regime=effective_prev,
        hashprice_btc_th_day=alert.hashprice_btc_th_day,
        rental_p10=alert.rental_p10,
        rental_p50=alert.rental_p50,
        rental_p90=alert.rental_p90,
        spread_pct=alert.spread_pct,
        difficulty=alert.difficulty,
        xbt_price_usd=alert.xbt_price_usd,
        timestamp=alert.timestamp,
        chain_id=alert.chain_id,
        regime_basis=alert.regime_basis,
        freshness_tier=alert.freshness_tier,
        raw_spread_pct=alert.raw_spread_pct,
    )

    if on_shift_only and not resolved.is_regime_shift and resolved.previous_regime is not None:
        logger.info(
            "NO_CHANGE (%s on %s / %s); skipping Discord post (--on-shift-only)",
            resolved.regime,
            resolved.chain_id,
            resolved.regime_basis,
        )
        return {
            "ok": True,
            "skipped": True,
            "reason": "NO_CHANGE",
            "chain_id": resolved.chain_id,
            "regime_basis": resolved.regime_basis,
            "regime": resolved.regime,
            "previous_regime": resolved.previous_regime,
        }

    payload = build_discord_alert_payload(resolved, role_id=role_id)

    if dry_run:
        return {
            "ok": True,
            "dry_run": True,
            "is_regime_shift": resolved.is_regime_shift,
            "chain_id": resolved.chain_id,
            "regime_basis": resolved.regime_basis,
            "freshness_tier": resolved.freshness_tier,
            "payload": payload,
        }

    if not webhook_url:
        raise ValueError("DISCORD_WEBHOOK_URL is not set")

    result = post_discord_webhook(webhook_url, payload, client=client)
    save_last_regime_state(
        resolved.regime,
        resolved.timestamp,
        state_file=state_file,
        chain_id=resolved.chain_id,
        regime_basis=resolved.regime_basis,
    )
    return {
        **result,
        "dry_run": False,
        "is_regime_shift": resolved.is_regime_shift,
        "chain_id": resolved.chain_id,
        "regime_basis": resolved.regime_basis,
        "freshness_tier": resolved.freshness_tier,
        "regime": resolved.regime,
        "previous_regime": resolved.previous_regime,
    }


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Post Arc Hash Index telemetry embeds to #arc-hash-alerts via Discord Webhook."
    )
    parser.add_argument("--input", help="Path to JSON file containing telemetry payload")
    parser.add_argument("--json", dest="json_str", help="Inline JSON telemetry payload string")
    parser.add_argument(
        "--test",
        action="store_true",
        help="Use a sample BUY_SPOT -> RENT_HASH payload and force DRY_RUN=true (no network POST)",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Print Discord webhook JSON payload to stdout instead of POSTing",
    )
    parser.add_argument(
        "--on-shift-only",
        action="store_true",
        help=(
            "Only post when regime differs from the previous Supabase snapshot "
            "(or .last_regime.json when running locally)"
        ),
    )
    parser.add_argument(
        "--state-file",
        default=None,
        help=f"Path to persisted regime state JSON (default: {DEFAULT_STATE_FILE})",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    logging.basicConfig(
        level=os.getenv("LOG_LEVEL", "INFO").upper(),
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )
    load_dotenv(override=False)
    load_dotenv(dotenv_path=Path(".env.local"), override=False)
    load_dotenv(dotenv_path=Path("collector/.env"), override=False)

    args = build_arg_parser().parse_args(argv)
    dry_run = args.test or args.dry_run or _parse_bool(os.getenv("DRY_RUN"), default=False)
    state_file = args.state_file or os.getenv("DISCORD_STATE_FILE") or DEFAULT_STATE_FILE
    webhook_url = os.getenv("DISCORD_WEBHOOK_URL")
    role_id = os.getenv("DISCORD_ALERT_ROLE_ID")

    alert: TelemetryAlertInput | None = None
    if args.test:
        alert = TelemetryAlertInput.from_dict(sample_test_input())
    elif args.json_str:
        alert = TelemetryAlertInput.from_dict(json.loads(args.json_str))
    elif args.input:
        alert = TelemetryAlertInput.from_dict(
            json.loads(Path(args.input).read_text(encoding="utf-8"))
        )
    elif not sys.stdin.isatty():
        raw_stdin = sys.stdin.read().strip()
        if raw_stdin:
            alert = TelemetryAlertInput.from_dict(json.loads(raw_stdin))

    if alert is None:
        supabase_url = os.getenv("SUPABASE_URL") or os.getenv("NEXT_PUBLIC_SUPABASE_URL")
        service_key = os.getenv("SUPABASE_SERVICE_ROLE_KEY")
        if supabase_url and service_key:
            latest_row, prev_row = fetch_latest_pair_from_supabase(supabase_url, service_key)
            prev_regime: str | None = None
            if prev_row is not None:
                prev_regime = _normalize_regime(prev_row.get("regime_signal"))
                if prev_regime is None and prev_row.get("arb_spread_pct_eff_p50") is not None:
                    prev_regime = _normalize_regime(
                        classify_canonical_regime(float(prev_row["arb_spread_pct_eff_p50"]))
                    )
            alert = TelemetryAlertInput.from_snapshot_row(
                latest_row,
                previous_regime=prev_regime,
                freshness_tier=FRESHNESS_TIER_LIVE_PRO,
            )
        else:
            raise RuntimeError(
                "No input provided and SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set. "
                "Use --test, --input <file.json>, or --json '<payload>'."
            )

    res = notify_arc_hash_alert(
        alert,
        webhook_url=webhook_url,
        role_id=role_id,
        dry_run=dry_run,
        on_shift_only=args.on_shift_only,
        state_file=state_file,
    )
    # In DRY_RUN / --test mode, print the exact Discord JSON payload cleanly to stdout
    if dry_run and "payload" in res:
        print(json.dumps(res["payload"], indent=2))
    else:
        print(json.dumps(res, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
