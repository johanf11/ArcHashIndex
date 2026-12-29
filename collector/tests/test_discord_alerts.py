"""Unit tests for collector.discord_alerts (#arc-hash-alerts notifier)."""

from __future__ import annotations

import json
from pathlib import Path

import httpx
import pytest
import respx

from collector.discord_alerts import (
    FRESHNESS_TIER_DELAYED_PUBLIC,
    FRESHNESS_TIER_LIVE_PRO,
    REGIME_COLORS,
    TelemetryAlertInput,
    build_discord_alert_payload,
    load_last_regime_state,
    notify_arc_hash_alert,
    post_discord_webhook,
    sample_test_input,
)


def test_embed_colors_titles_fields_and_role_ping_only_on_shift() -> None:
    assert REGIME_COLORS["RENT_HASH"] == 1477206   # #168A56
    assert REGIME_COLORS["NEUTRAL"] == 16733952    # #FF5700
    assert REGIME_COLORS["BUY_SPOT"] == 13187883   # #C93B2B

    # 1. Regime shift: BUY_SPOT -> RENT_HASH (MUST ping role and use shift title)
    shift_input = TelemetryAlertInput.from_dict(sample_test_input())
    shift_payload = build_discord_alert_payload(shift_input, role_id="999888777")
    assert shift_payload["content"] == "<@&999888777>"
    assert shift_payload["allowed_mentions"] == {"roles": ["999888777"]}
    embed = shift_payload["embeds"][0]
    assert embed["title"] == "Regime Shift: BUY_SPOT → RENT_HASH"
    assert embed["color"] == 1477206
    assert "EFFECTIVE_85_EFF" in embed["footer"]["text"]
    assert FRESHNESS_TIER_LIVE_PRO in embed["footer"]["text"]
    assert embed["timestamp"] == shift_input.timestamp
    field_names = [f["name"] for f in embed["fields"]]
    assert field_names == [
        "Median Rental (P50)",
        "Clearing Band (P10–P90)",
        "Hashprice",
        "Arbitrage Spread",
        "XBT Spot",
        "Network Difficulty",
        "Signal Basis & Tier",
    ]
    spread_field = next(f for f in embed["fields"] if f["name"] == "Arbitrage Spread")
    assert "effective all-in" in spread_field["value"]
    assert "Raw baseline:" in spread_field["value"]

    # 2. Periodic snapshot (no shift): MUST NOT ping role
    periodic_input = TelemetryAlertInput.from_dict(
        {**sample_test_input(), "regime": "NEUTRAL", "previous_regime": "NEUTRAL"}
    )
    periodic_payload = build_discord_alert_payload(periodic_input, role_id="999888777")
    assert "content" not in periodic_payload
    assert periodic_payload["embeds"][0]["title"] == "Arc Hash Index Update — NEUTRAL"
    assert periodic_payload["embeds"][0]["color"] == 16733952


@respx.mock
def test_anti_spam_state_persistence_and_on_shift_only(tmp_path: Path) -> None:
    state_file = tmp_path / ".last_regime.json"
    webhook_url = "https://discord.com/api/webhooks/111/test-token"
    route = respx.post(webhook_url).mock(return_value=httpx.Response(204))

    # First run: RENT_HASH -> posts and persists (chain_id, regime_basis, regime_signal)
    first_alert = TelemetryAlertInput.from_dict(
        {**sample_test_input(), "regime": "RENT_HASH", "previous_regime": None}
    )
    with httpx.Client() as client:
        r1 = notify_arc_hash_alert(
            first_alert,
            webhook_url=webhook_url,
            role_id="555",
            on_shift_only=True,
            state_file=state_file,
            client=client,
        )
        assert r1["ok"] is True
        assert r1["is_regime_shift"] is False
        saved = load_last_regime_state(state_file)
        assert saved["chain_id"] == "xbt_blake2b"
        assert saved["regime_basis"] == "EFFECTIVE_85_EFF"
        assert saved["regime_signal"] == "RENT_HASH"
        assert saved["regime"] == "RENT_HASH"

        # Second run with same regime -> skipped under on_shift_only with NO_CHANGE
        r2 = notify_arc_hash_alert(
            first_alert,
            webhook_url=webhook_url,
            role_id="555",
            on_shift_only=True,
            state_file=state_file,
            client=client,
        )
        assert r2["skipped"] is True
        assert r2["reason"] == "NO_CHANGE"
        assert route.call_count == 1

        # Third run flips RENT_HASH -> BUY_SPOT -> fires with role ping!
        flip_alert = TelemetryAlertInput.from_dict(
            {**sample_test_input(), "regime": "BUY_SPOT", "previous_regime": None}
        )
        r3 = notify_arc_hash_alert(
            flip_alert,
            webhook_url=webhook_url,
            role_id="555",
            on_shift_only=True,
            state_file=state_file,
            client=client,
        )
        assert r3["ok"] is True
        assert r3["is_regime_shift"] is True
        assert route.call_count == 2
        sent_body = json.loads(route.calls[1].request.content.decode("utf-8"))
        assert sent_body["content"] == "<@&555>"
        assert sent_body["embeds"][0]["title"] == "Regime Shift: RENT_HASH → BUY_SPOT"
        assert sent_body["embeds"][0]["color"] == 13187883
        assert load_last_regime_state(state_file)["regime_signal"] == "BUY_SPOT"


@respx.mock
def test_http_429_retry_after_backoff() -> None:
    webhook_url = "https://discord.com/api/webhooks/222/rate-limited"
    route = respx.post(webhook_url).mock(
        side_effect=[
            httpx.Response(429, json={"message": "You are being rate limited.", "retry_after": 0.5}),
            httpx.Response(204),
        ]
    )
    slept: list[float] = []
    payload = build_discord_alert_payload(TelemetryAlertInput.from_dict(sample_test_input()))

    with httpx.Client() as client:
        res = post_discord_webhook(
            webhook_url,
            payload,
            client=client,
            max_retries=2,
            sleep_fn=slept.append,
        )

    assert res["ok"] is True
    assert res["attempts"] == 2
    assert route.call_count == 2
    assert slept == [0.5]


def test_dry_run_never_writes_state_or_calls_network(tmp_path: Path) -> None:
    state_file = tmp_path / ".last_regime.json"
    alert = TelemetryAlertInput.from_dict(sample_test_input())
    res = notify_arc_hash_alert(alert, dry_run=True, state_file=state_file)
    assert res["dry_run"] is True
    assert "payload" in res
    assert not state_file.exists()


@respx.mock
def test_stateless_runner_two_row_supabase_shift_detection(tmp_path: Path) -> None:
    """Ephemeral GitHub Actions runners have no .last_regime.json; compare latest 2 Supabase rows."""
    webhook_url = "https://discord.com/api/webhooks/333/stateless-ci"
    route = respx.post(webhook_url).mock(return_value=httpx.Response(204))

    base_row = {
        "chain_id": "xbt_blake2b",
        "snapshot_ts": "2026-12-28T14:45:00Z",
        "regime_signal": "NEUTRAL",
        "network_yield_native": 3992,
        "rent_p10": 2510,
        "rent_p50_median": 2641,
        "rent_p90": 3580,
        "arb_spread_pct_eff_p50": -10.5,
        "arb_spread_pct_p50": 22.8,
        "xbt_difficulty": 5588258188.78,
        "xbt_usd": 168.91,
    }

    # Case 1: Fresh runner, no state file, latest 2 rows both NEUTRAL -> MUST skip (NO_CHANGE)
    unchanged_alert = TelemetryAlertInput.from_snapshot_row(
        base_row, previous_regime="NEUTRAL", freshness_tier=FRESHNESS_TIER_DELAYED_PUBLIC
    )
    assert unchanged_alert.spread_pct == pytest.approx(-10.5)
    assert unchanged_alert.raw_spread_pct == pytest.approx(22.8)
    assert unchanged_alert.freshness_tier == FRESHNESS_TIER_DELAYED_PUBLIC

    with httpx.Client() as client:
        res_skip = notify_arc_hash_alert(
            unchanged_alert,
            webhook_url=webhook_url,
            role_id="777",
            on_shift_only=True,
            state_file=tmp_path / "fresh_runner_1.json",
            client=client,
        )
        assert res_skip["skipped"] is True
        assert res_skip["reason"] == "NO_CHANGE"
        assert route.call_count == 0

        # Case 2: Fresh runner, no state file, latest 2 rows flipped NEUTRAL -> RENT_HASH -> fires!
        flipped_row = {
            **base_row,
            "regime_signal": "RENT_HASH",
            "arb_spread_pct_eff_p50": 18.25,
            "arb_spread_pct_p50": 52.08,
        }
        shifted_alert = TelemetryAlertInput.from_snapshot_row(
            flipped_row, previous_regime="NEUTRAL", freshness_tier=FRESHNESS_TIER_LIVE_PRO
        )
        res_fire = notify_arc_hash_alert(
            shifted_alert,
            webhook_url=webhook_url,
            role_id="777",
            on_shift_only=True,
            state_file=tmp_path / "fresh_runner_2.json",
            client=client,
        )
        assert res_fire["ok"] is True
        assert res_fire["is_regime_shift"] is True
        assert route.call_count == 1
        sent = json.loads(route.calls[0].request.content.decode("utf-8"))
        assert sent["content"] == "<@&777>"
        assert sent["embeds"][0]["title"] == "Regime Shift: NEUTRAL → RENT_HASH"
        assert sent["embeds"][0]["color"] == 1477206
        assert "LIVE PRO" in sent["embeds"][0]["footer"]["text"]


def test_blank_or_missing_regime_guardrail(tmp_path: Path) -> None:
    """Missing/empty regime or blank previous_regime never emits a broken 'Regime Shift:' header."""
    empty_row = {
        "chain_id": "xbt_blake2b",
        "snapshot_ts": "2026-12-28T15:00:00Z",
        "regime_signal": "",
        "network_yield_native": 3992,
        "rent_p10": 2510,
        "rent_p50_median": 2641,
        "rent_p90": 3580,
        "arb_spread_pct_eff_p50": None,
        "arb_spread_pct_p50": 25.0,
        "xbt_difficulty": 5588258188.78,
        "xbt_usd": 168.91,
    }
    blank_alert = TelemetryAlertInput.from_snapshot_row(empty_row, previous_regime="  ")
    res = notify_arc_hash_alert(
        blank_alert,
        webhook_url="https://discord.com/api/webhooks/999/unused",
        on_shift_only=True,
        state_file=tmp_path / "blank_guard.json",
    )
    assert res["skipped"] is True
    assert res["reason"] == "NO_CHANGE"

    # Also verify whitespace previous_regime never produces 'Regime Shift:   -> RENT_HASH'
    valid_with_blank_prev = TelemetryAlertInput.from_dict(
        {**sample_test_input(), "previous_regime": "   "}
    )
    assert valid_with_blank_prev.is_regime_shift is False
    payload = build_discord_alert_payload(valid_with_blank_prev, role_id="555")
    assert payload["embeds"][0]["title"] == "Arc Hash Index Update — RENT_HASH"
    assert "content" not in payload
