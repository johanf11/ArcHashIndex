export interface ArcPoolConfig {
  POOL_NAME: string;
  POOL_FEE_LABEL: string;
  STRATUM_URL: string;
  WORKER_FORMAT: string;
  POOL_PASSWORD: string;
  SETUP_GUIDE_URL: string;
}

export const DEFAULT_ARC_POOL_STRATUM = "stratum+tcp://pool.arcxbt.com:3333";
export const DEFAULT_ARC_POOL_GUIDE_URL = "#arc-pool-setup";

export function getArcPoolConfig(
  env: Record<string, string | undefined> = process.env
): ArcPoolConfig {
  return {
    POOL_NAME: "Arc Pool",
    POOL_FEE_LABEL: "1% DATUM",
    STRATUM_URL: env.NEXT_PUBLIC_ARC_POOL_STRATUM?.trim() || DEFAULT_ARC_POOL_STRATUM,
    WORKER_FORMAT: "YourXBTAddress.rig1",
    POOL_PASSWORD: "x",
    SETUP_GUIDE_URL: env.NEXT_PUBLIC_ARC_POOL_GUIDE_URL?.trim() || DEFAULT_ARC_POOL_GUIDE_URL,
  };
}

export const ARC_POOL_CONFIG: ArcPoolConfig = getArcPoolConfig();
