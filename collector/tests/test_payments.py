"""Unit tests for the 15-minute XBT treasury payment auto-watcher."""

from collector.payments import (
    extract_qualifying_payments,
    is_placeholder_address,
    resolve_pass_duration_days,
)


def test_resolve_pass_duration_days() -> None:
    assert resolve_pass_duration_days(0) is None
    assert resolve_pass_duration_days(49_999) is None
    assert resolve_pass_duration_days(50_000) == 30
    assert resolve_pass_duration_days(90_000) == 60
    assert resolve_pass_duration_days(125_000) == 90


def test_is_placeholder_address() -> None:
    assert is_placeholder_address(None) is True
    assert is_placeholder_address("") is True
    assert is_placeholder_address("xbt1q_PLACEHOLDER_SET_NEXT_PUBLIC_PRO_PAYMENT_XBT_ADDRESS") is True
    assert is_placeholder_address("xbt1qrealaddress1234567890") is False


def test_extract_qualifying_payments() -> None:
    treasury = "xbt1qtreasury0000000000000000000000"
    txs = [
        {
            "txid": "a" * 64,
            "vin": [{"prevout": {"scriptpubkey_address": "xbt1qbuyer111111111111111111111"}}],
            "vout": [
                {"scriptpubkey_address": treasury, "value": 90_000},
                {"scriptpubkey_address": "xbt1qbuyer111111111111111111111", "value": 5_000},
            ],
        },
        {
            # Below minimum (20,000 sats) -> ignored
            "txid": "b" * 64,
            "vin": [{"prevout": {"scriptpubkey_address": "xbt1qbuyer222222222222222222222"}}],
            "vout": [{"scriptpubkey_address": treasury, "value": 20_000}],
        },
        {
            # Self-transfer from treasury -> ignored
            "txid": "c" * 64,
            "vin": [{"prevout": {"scriptpubkey_address": treasury}}],
            "vout": [{"scriptpubkey_address": treasury, "value": 125_000}],
        },
    ]

    payments = extract_qualifying_payments(txs, treasury)
    assert len(payments) == 1
    assert payments[0].txid == "a" * 64
    assert payments[0].sender_address == "xbt1qbuyer111111111111111111111"
    assert payments[0].paid_sats == 90_000
    assert payments[0].duration_days == 60
