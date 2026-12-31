import { describe, expect, it } from "vitest";
import {
  mergeLiveMrrIntoListingsPayload,
  parseMrrLiveRigRecord,
} from "../mrr-live";
import type { ProListingsPayload } from "../types";

describe("mrr-live parser & snapshot merger", () => {
  it("parses exact live MRR rig BTC/TH/day price without snapshot drift (0.00002098 -> 2098 sats)", () => {
    const rawRig = {
      id: "390999",
      type: "blake2b",
      online: true,
      rpi: "96.4",
      region: "jp-tok",
      minhours: "3",
      maxhours: "24",
      status: {
        status: "available",
        rented: false,
        online: true,
      },
      price: {
        type: "th",
        BTC: {
          enabled: true,
          price: "0.00002098",
          hour: "0.00001661",
          minhrs: "0.00004983",
        },
      },
      hashrate: {
        advertised: { hash: "19.00", type: "th" },
        last_15min: { hash: "21100000", type: "mh" },
      },
    };

    const parsed = parseMrrLiveRigRecord(rawRig, "arcxbt-ref");
    expect(parsed).not.toBeNull();
    expect(parsed!.rig_id).toBe("390999");
    expect(parsed!.ask_sats_th_day).toBe(2098);
    expect(parsed!.posted_hash_th).toBe(19);
    expect(parsed!.delivered_hash_th).toBe(21.1);
    expect(parsed!.delivered_eff_pct).toBeCloseTo(111.05, 1);
    expect(parsed!.status).toBe("available");
    expect(parsed!.deep_link).toContain("390999");
    expect(parsed!.deep_link).toContain("ref=arcxbt-ref");
  });

  it("filters out offline rigs and non-blake2b rigs", () => {
    expect(
      parseMrrLiveRigRecord({
        id: "100",
        type: "blake2b",
        online: false,
        status: { status: "offline", online: false },
        price: { type: "th", BTC: { enabled: true, price: "0.00002000" } },
        hashrate: { advertised: { hash: "20", type: "th" } },
      })
    ).toBeNull();

    expect(
      parseMrrLiveRigRecord({
        id: "101",
        type: "sha256",
        online: true,
        status: { status: "available", online: true },
        price: { type: "th", BTC: { enabled: true, price: "0.00002000" } },
        hashrate: { advertised: { hash: "20", type: "th" } },
      })
    ).toBeNull();
  });

  it("replaces stale 15m MRR rows with live MRR listings while preserving TideHash rows and ticker", () => {
    const snapshot: ProListingsPayload = {
      chain_id: "xbt_blake2b",
      snapshot_ts: "2026-12-31T18:15:00.000Z",
      max_sats: 2200,
      status_filter: "available",
      summary: {
        matching_rigs: 2,
        matching_available_th: 39,
        cheapest_sats: 2062,
      },
      price_freshness: "snapshot_15m",
      tidehash_ticker: {
        last_cleared_usd_th_day: 1.63,
        last_cleared_sats_th_day: 3321,
        base_price_usd_th_day: 1.5,
        available_ths: 2,
        capacity_ths: 120,
        last_cleared_state: "running",
        last_cleared_ts: "2026-12-31T18:15:00.000Z",
        deep_link: "https://tidehash.com/?ref=arcxbt",
      },
      listings: [
        {
          source: "mrr",
          rig_id: "390999",
          ask_sats_th_day: 2062,
          posted_hash_th: 19,
          delivered_hash_th: 19,
          delivered_eff_pct: 100,
          rpi_score: 95,
          status: "available",
          region: "jp-tok",
          min_hours: 3,
          max_hours: 24,
          deep_link: "https://www.miningrigrentals.com/rigs/390999",
        },
        {
          source: "tidehash",
          rig_id: "th-book-1",
          ask_sats_th_day: 2150,
          posted_hash_th: 20,
          delivered_hash_th: 20,
          delivered_eff_pct: 100,
          rpi_score: null,
          status: "available",
          region: "global",
          min_hours: 24,
          max_hours: 24,
          deep_link: "https://tidehash.com/?ref=arcxbt",
        },
      ],
    };

    const liveMrr = [
      parseMrrLiveRigRecord({
        id: "390999",
        type: "blake2b",
        online: true,
        status: { status: "available", online: true },
        price: { type: "th", BTC: { enabled: true, price: "0.00002098" } },
        hashrate: { advertised: { hash: "19", type: "th" } },
      })!,
    ];

    const merged = mergeLiveMrrIntoListingsPayload(snapshot, liveMrr, {
      maxSats: 2200,
      status: "available",
      limit: 25,
    });

    expect(merged.price_freshness).toBe("live_mrr");
    expect(merged.tidehash_ticker?.last_cleared_usd_th_day).toBe(1.63);
    expect(merged.listings).toHaveLength(2);
    expect(merged.listings[0].rig_id).toBe("390999");
    expect(merged.listings[0].ask_sats_th_day).toBe(2098);
    expect(merged.listings[1].source).toBe("tidehash");
    expect(merged.summary.cheapest_sats).toBe(2098);
    expect(merged.summary.matching_available_th).toBe(39);
  });
});
