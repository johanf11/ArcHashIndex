"""Unit tests for collector.discord_alerts (#arc-hash-alerts notifier)."""

from __future__ import annotations

import json
from pathlib import Path

import httpx
import pytest
import respx

from collector.discord_alerts import (
    EMBED_FOOTER_TEXT,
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
    assert embed["footer"]["text"] == EMBED_FOOTER_TEXT
    assert embed["timestamp"] == shift_input.timestamp
    field_names = [f["name"] for f in embed["fields"]]
    assert field_names == [
        "Median Rental (P50)",
        "Clearing Band (P10–P90)",
        "Hashprice",
        "Arbitrage Spread",
        "XBT Spot",
        "Network Difficulty",
    ]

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

    # First run: RENT_HASH -> posts and persists state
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
        assert load_last_regime_state(state_file)["regime"] == "RENT_HASH"

        # Second run with same regime -> skipped under on_shift_only
        r2 = notify_arc_hash_alert(
            first_alert,
            webhook_url=webhook_url,
            role_id="555",
            on_shift_only=True,
            state_file=state_file,
            client=client,
        )
        assert r2["skipped"] is True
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
        assert load_last_regime_state(state_file)["regime"] == "BUY_SPOT"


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
        "snapshot_ts": "2026-12-28T14:45:00Z",
        "regime_signal": "NEUTRAL",
        "network_yield_native": 3992,
        "rent_p10": 2510,
        "rent_p50_median": 2641,
        "rent_p90": 3580,
        "arb_spread_pct_p50": 12.5,
        "xbt_difficulty": 5588258188.78,
        "xbt_usd": 168.91,
    }

    # Case 1: Fresh runner, no state file, latest 2 rows both NEUTRAL -> MUST skip (no spam)
    unchanged_alert = TelemetryAlertInput.from_snapshot_row(
        base_row, previous_regime="NEUTRAL"
    )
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
        assert res_skip["reason"] == "regime_unchanged"
        assert route.call_count == 0

        # Case 2: Fresh runner, no state file, latest 2 rows flipped NEUTRAL -> RENT_HASH -> fires!
        flipped_row = {**base_row, "regime_signal": "RENT_HASH", "arb_spread_pct_p50": 52.08}
        shifted_alert = TelemetryAlertInput.from_snapshot_row(
            flipped_row, previous_regime="NEUTRAL"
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
