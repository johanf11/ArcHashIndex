export interface ArcPoolConfig {
  POOL_NAME: string;
  POOL_FEE_LABEL: string;
  STRATUM_URL: string;
  DATUM_URL: string;
  DATUM_STRATUM_URL: string;
  WORKER_FORMAT: string;
  POOL_PASSWORD: string;
  SETUP_GUIDE_URL: string;
}

/** Hosted Stratum, public arc-standard endpoint. */
export const DEFAULT_ARC_POOL_STRATUM = "stratum+tcp://stratum.arcxbt.com:23334";
/** Public DATUM gateway. */
export const DEFAULT_ARC_POOL_DATUM = "datum.arcxbt.com:23335";
export const DEFAULT_ARC_POOL_GUIDE_URL = "#arc-pool-setup";

/**
 * Internal pool listeners. These are not public miner pointers.
 * ratum-prime is loopback-only. knots-filtered is reserved and not started.
 */
export const ARC_POOL_INTERNAL_LISTENERS = {
  RATUM_PRIME: "127.0.0.1:23336",
  KNOTS_FILTERED_RESERVED_PORT: 23337,
} as const;

function toStratumScheme(hostPort: string): string {
  const trimmed = hostPort.trim();
  return /^stratum\+tcp:\/\//i.test(trimmed) ? trimmed : `stratum+tcp://${trimmed}`;
}

export function getArcPoolConfig(
  env: Record<string, string | undefined> = process.env
): ArcPoolConfig {
  const datumUrl = env.NEXT_PUBLIC_ARC_POOL_DATUM?.trim() || DEFAULT_ARC_POOL_DATUM;
  return {
    POOL_NAME: "Arc Pool",
    POOL_FEE_LABEL: "1% DATUM",
    STRATUM_URL: env.NEXT_PUBLIC_ARC_POOL_STRATUM?.trim() || DEFAULT_ARC_POOL_STRATUM,
    DATUM_URL: datumUrl,
    DATUM_STRATUM_URL: toStratumScheme(datumUrl),
    WORKER_FORMAT: "YourXBTAddress.rig1",
    POOL_PASSWORD: "x",
    SETUP_GUIDE_URL: env.NEXT_PUBLIC_ARC_POOL_GUIDE_URL?.trim() || DEFAULT_ARC_POOL_GUIDE_URL,
  };
}

export const ARC_POOL_CONFIG: ArcPoolConfig = getArcPoolConfig();
