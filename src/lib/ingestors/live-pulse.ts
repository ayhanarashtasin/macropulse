import { getObservations } from "@/db/store";
import { computeLiveGlobalM2WithBaseUsdRates } from "@/lib/transforms/global-m2";
import type { LivePulse } from "@/lib/types";

// ponytail: in-process 60s TTL cache avoids hammering upstream FX/quote APIs; move to Redis/Vercel Runtime Cache if scaled across multiple replicas
let cachedPulse: { data: LivePulse; expiresAt: number } | null = null;

async function fetchLiveFx(): Promise<{
  EUR: number | null;
  JPY: number | null;
  CNY: number | null;
  GBP: number | null;
  date: string | null;
  source: string;
}> {
  try {
    const res = await fetch("https://api.frankfurter.dev/v1/latest?base=USD&symbols=EUR,GBP,JPY,CNY", {
      headers: { "User-Agent": "MacroPulse/1.0" },
      signal: AbortSignal.timeout(7000),
    });
    if (res.ok) {
      const json = (await res.json()) as {
        date?: string;
        rates?: { EUR?: number; GBP?: number; JPY?: number; CNY?: number };
      };
      if (json.rates?.EUR && json.rates?.JPY && json.rates?.CNY && json.rates?.GBP) {
        return {
          EUR: json.rates.EUR,
          GBP: json.rates.GBP,
          JPY: json.rates.JPY,
          CNY: json.rates.CNY,
          date: json.date ?? null,
          source: "Frankfurter / ECB Reference FX",
        };
      }
    }
  } catch {
    // Fallback below
  }

  try {
    const res = await fetch("https://open.er-api.com/v6/latest/USD", {
      signal: AbortSignal.timeout(7000),
    });
    if (res.ok) {
      const json = (await res.json()) as {
        time_last_update_utc?: string;
        rates?: { EUR?: number; GBP?: number; JPY?: number; CNY?: number };
      };
      if (json.rates?.EUR && json.rates?.JPY && json.rates?.CNY && json.rates?.GBP) {
        return {
          EUR: json.rates.EUR,
          GBP: json.rates.GBP,
          JPY: json.rates.JPY,
          CNY: json.rates.CNY,
          date: json.time_last_update_utc ? new Date(json.time_last_update_utc).toISOString().slice(0, 10) : null,
          source: "Open ExchangeRate Live FX",
        };
      }
    }
  } catch {
    // Fall through to empty
  }

  return { EUR: null, JPY: null, CNY: null, GBP: null, date: null, source: "Unavailable" };
}

async function fetchYahooV8Quote(symbol: string): Promise<{ price: number | null; changePct: number | null }> {
  try {
    const url = `https://query2.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=5d&interval=1d`;
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" },
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return { price: null, changePct: null };
    const json = (await res.json()) as {
      chart?: {
        result?: Array<{
          meta?: {
            regularMarketPrice?: number;
            chartPreviousClose?: number;
            previousClose?: number;
          };
          indicators?: {
            quote?: Array<{ close?: Array<number | null> }>;
          };
        }>;
      };
    };
    const result = json?.chart?.result?.[0];
    const price = result?.meta?.regularMarketPrice ?? null;
    const closes = (result?.indicators?.quote?.[0]?.close ?? []).filter(
      (v): v is number => typeof v === "number" && Number.isFinite(v),
    );
    const prev =
      closes.length >= 2
        ? closes[closes.length - 2]
        : (result?.meta?.previousClose ?? result?.meta?.chartPreviousClose ?? null);

    const changePct =
      price != null && prev != null && prev !== 0 ? Number((((price - prev) / prev) * 100).toFixed(2)) : null;
    return {
      price: price != null ? Number(price.toFixed(3)) : null,
      changePct,
    };
  } catch {
    return { price: null, changePct: null };
  }
}

export async function getLivePulse(forceFresh = false): Promise<LivePulse> {
  const now = Date.now();
  if (!forceFresh && cachedPulse && cachedPulse.expiresAt > now) {
    return cachedPulse.data;
  }

  const [fxRates, tnx10y, hyg, tip, ief, vix, spx, usM2, ezM2, cnM2, jpM2, ukM4, cpi] = await Promise.all([
    fetchLiveFx(),
    fetchYahooV8Quote("^TNX"),
    fetchYahooV8Quote("HYG"),
    fetchYahooV8Quote("TIP"),
    fetchYahooV8Quote("IEF"),
    fetchYahooV8Quote("^VIX"),
    fetchYahooV8Quote("^GSPC"),
    getObservations("M2SL"),
    getObservations("ECB_M2"),
    getObservations("CN_M2"),
    getObservations("JP_M2"),
    getObservations("UK_M4"),
    getObservations("CPIAUCSL"),
  ]);

  let liveGlobalRealM2Trillions: number | null = null;
  let liveGlobalNominalM2Trillions: number | null = null;

  if (
    fxRates.EUR &&
    fxRates.CNY &&
    fxRates.JPY &&
    fxRates.GBP &&
    usM2.length > 0 &&
    cpi.length > 0
  ) {
    const latestCpi = cpi[cpi.length - 1].value;
    const computed = computeLiveGlobalM2WithBaseUsdRates({
      usBillions: usM2[usM2.length - 1].value,
      ezMillions: ezM2.length > 0 ? ezM2[ezM2.length - 1].value : 0,
      cnHundredMillions: cnM2.length > 0 ? cnM2[cnM2.length - 1].value : 0,
      jpHundredMillions: jpM2.length > 0 ? jpM2[jpM2.length - 1].value : 0,
      ukMillions: ukM4.length > 0 ? ukM4[ukM4.length - 1].value : 0,
      ratesPerUsd: {
        EUR: fxRates.EUR,
        CNY: fxRates.CNY,
        JPY: fxRates.JPY,
        GBP: fxRates.GBP,
      },
      latestCpi,
      cpiBase: latestCpi,
    });
    liveGlobalNominalM2Trillions = computed.nominalUsdTrillions;
    liveGlobalRealM2Trillions = computed.realUsdTrillions;
  }

  const pulse: LivePulse = {
    asOf: new Date().toISOString(),
    fxRates,
    liveGlobalRealM2Trillions,
    liveGlobalNominalM2Trillions,
    marketQuotes: { tnx10y, hyg, tip, ief, vix, spx },
  };

  cachedPulse = { data: pulse, expiresAt: now + 60_000 };
  return pulse;
}
