"""Configuration, xbt_blake2b silo specification, and environment settings.

Scope note: Arc Hash Index is strictly exclusive to Bitcoin XBT (blake2b /
chain_id = 'xbt_blake2b'). SHA-256 (BTC), Scrypt (LTC), and Ethash (ETC) are
intentionally excluded.
"""

from __future__ import annotations

import os
from dataclasses import dataclass

from dotenv import load_dotenv

PRIMARY_CHAIN_ID = "xbt_blake2b"
SCHEMA_VERSION = "v2.0"
DEFAULT_TENANT_ID = "00000000-0000-0000-0000-000000000001"
MARKETPLACE_FEE_RATE = 0.03
MIN_DELIVERY_EFFICIENCY = 0.75
MAX_DELIVERY_EFFICIENCY = 0.90
DEFAULT_DELIVERY_EFFICIENCY = 0.85
# Headline Effective Spread execution friction (3.00% fee, 75.00% delivered efficiency -> 1.03 / 0.75)
EFFECTIVE_DELIVERY_EFFICIENCY = 0.75
STANDBY_ASK_MEDIAN_MULTIPLIER = 3.0
SATS_PER_BTC = 100_000_000.0
DEFAULT_BLOCKS_PER_DAY = 144.0
DIFFICULTY_1_HASHES = 4_294_967_296  # 2^32
SECONDS_PER_DAY = 86_400
HASHES_PER_TH = 1_000_000_000_000  # 10^12

# Public upstream API URLs
MRR_API_BASE = "https://www.miningrigrentals.com/api/v2"
NICEHASH_API_BASE = "https://api2.nicehash.com/main/api/v2"
PYBLOCK_CANDLES_URL = "https://exchange.pyblock.xyz/api/exchange_bot.php?a=candles&tf=5m"
XBT_LIVE_WIDGET_URL = "https://xbt.live/api/widget"
KILOMBINO_WIDGET_URL = "https://mempool.kilombino.com/api/v1/blake2b/widget"
TIDEHASH_API_BASE = "https://tidehash.com/api"
TIDEHASH_PARTNER_API_BASE = "https://tidehash.com/api/v1"
TIDEHASH_ORDER_URL = "https://tidehash.com/?ref=arcxbt#place"

USER_AGENT = "ArcHashIndex-Collector/1.0"


@dataclass(frozen=True)
class ChainSiloConfig:
    """Configuration for the Bitcoin XBT (Blake2b) market survey silo."""

    chain_id: str
    display_label: str
    mrr_algo: str
    nicehash_algos: tuple[str, ...]
    native_unit: str
    btc_unit: str
    price_hash_unit: str
    btc_to_native_multiplier: float
    min_hash_th: float | None


XBT_BLAKE2B_SILO = ChainSiloConfig(
    chain_id=PRIMARY_CHAIN_ID,
    display_label="XBT (Blake2b)",
    mrr_algo="blake2b",
    nicehash_algos=("BLAKE2B_SIA",),
    native_unit="sats/TH/day",
    btc_unit="BTC/TH/day",
    price_hash_unit="th",
    btc_to_native_multiplier=SATS_PER_BTC,
    min_hash_th=0.1,  # 100 GH/s micro-rig floor (TRS §4E.1)
)

CHAIN_SILOS: dict[str, ChainSiloConfig] = {
    PRIMARY_CHAIN_ID: XBT_BLAKE2B_SILO,
}


@dataclass(frozen=True)
class Settings:
    """Runtime settings loaded from environment variables."""

    supabase_url: str | None
    supabase_service_role_key: str | None
    tenant_id: str
    mrr_api_key: str | None
    mrr_api_secret: str | None
    http_timeout_seconds: float
    http_max_retries: int
    mrr_max_pages: int
    enable_kilombino_fallback: bool
    log_level: str
    pro_payment_xbt_address: str | None = None
    xbt_explorer_api_base: str = "https://mempool.kilombino.com/api"
    hashprice_feed_url: str | None = None
    hashprice_api_key: str | None = None
    hashprice_max_stale_seconds: int = 3600
    revenue_sqlite_path: str = os.path.join(
        os.path.dirname(__file__), "data", "revenue_observations.db"
    )
    enable_tidehash: bool = True
    include_tidehash_in_cap_weighted: bool = False
    tidehash_partner_api_key: str | None = None


def _parse_bool(raw: str | None, default: bool = True) -> bool:
    if raw is None:
        return default
    return raw.strip().lower() not in ("0", "false", "no", "off")


def load_settings() -> Settings:
    """Load settings from `.env` (if present) and process environment."""
    # Check both repo root .env and collector/.env without overriding explicit env vars
    load_dotenv(override=False)
    load_dotenv(dotenv_path=os.path.join(os.path.dirname(__file__), ".env"), override=False)

    return Settings(
        supabase_url=os.getenv("SUPABASE_URL") or None,
        supabase_service_role_key=os.getenv("SUPABASE_SERVICE_ROLE_KEY") or None,
        tenant_id=os.getenv("DEFAULT_TENANT_ID", DEFAULT_TENANT_ID).strip() or DEFAULT_TENANT_ID,
        mrr_api_key=os.getenv("MRR_API_KEY") or None,
        mrr_api_secret=os.getenv("MRR_API_SECRET") or None,
        http_timeout_seconds=float(os.getenv("HTTP_TIMEOUT_SECONDS", "15.0")),
        http_max_retries=int(os.getenv("HTTP_MAX_RETRIES", "3")),
        mrr_max_pages=int(os.getenv("MRR_MAX_PAGES", "25")),
        enable_kilombino_fallback=_parse_bool(os.getenv("ENABLE_KILOMBINO_FALLBACK"), default=True),
        log_level=os.getenv("LOG_LEVEL", "INFO").upper(),
        pro_payment_xbt_address=(
            os.getenv("PRO_PAYMENT_XBT_ADDRESS")
            or os.getenv("NEXT_PUBLIC_PRO_PAYMENT_XBT_ADDRESS")
            or None
        ),
        xbt_explorer_api_base=(
            os.getenv("XBT_EXPLORER_API_BASE", "https://mempool.kilombino.com/api").strip()
            or "https://mempool.kilombino.com/api"
        ),
        hashprice_feed_url=os.getenv("HASHPRICE_FEED_URL") or None,
        hashprice_api_key=os.getenv("HASHPRICE_API_KEY") or None,
        hashprice_max_stale_seconds=int(os.getenv("HASHPRICE_MAX_STALE_SECONDS", "3600")),
        revenue_sqlite_path=(
            os.getenv("REVENUE_SQLITE_PATH")
            or os.path.join(os.path.dirname(__file__), "data", "revenue_observations.db")
        ),
        enable_tidehash=_parse_bool(os.getenv("ENABLE_TIDEHASH"), default=True),
        include_tidehash_in_cap_weighted=_parse_bool(
            os.getenv("INCLUDE_TIDEHASH_IN_CAP_WEIGHTED"), default=False
        ),
        tidehash_partner_api_key=os.getenv("TIDEHASH_PARTNER_API_KEY") or None,
    )
