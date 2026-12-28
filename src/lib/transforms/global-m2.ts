import type { Observation } from "@/lib/types";

export interface GlobalM2Inputs {
  usM2Billions: Observation[]; // M2SL (Billions USD)
  ezM2Millions: Observation[]; // ECB_M2 (Millions EUR)
  cnM2HundredMillions: Observation[]; // CN_M2 (100 Million CNY)
  jpM2HundredMillions: Observation[]; // JP_M2 (100 Million JPY)
  ukM4Millions: Observation[]; // UK_M4 (Millions GBP)
  fxUsdPerEur: Observation[]; // DEXUSEU (USD per 1 EUR)
  fxUsdPerGbp: Observation[]; // DEXUSUK (USD per 1 GBP)
  fxJpyPerUsd: Observation[]; // DEXJPUS (JPY per 1 USD)
  fxCnyPerUsd: Observation[]; // DEXCHUS (CNY per 1 USD)
  usCpiIndex: Observation[]; // CPIAUCSL
}

export interface GlobalM2Point {
  obsDate: string;
  nominalUsdTrillions: number;
  realUsdTrillions: number;
  constantFxRealTrillions: number;
  breakdown: {
    us: number;
    ez: number;
    cn: number;
    jp: number;
    uk: number;
  };
}

export interface GlobalM2Result {
  points: GlobalM2Point[];
  latestYoYRealPct: number | null;
  latestAnn3mRealPct: number | null;
  cpiBaseDate: string | null;
  cpiBaseValue: number | null;
}

// Convert local units into Trillions of USD using FRED H.10 quote conventions
export function convertCountryStocksToUsdTrillions(params: {
  usBillions: number;
  ezMillions: number;
  cnHundredMillions: number;
  jpHundredMillions: number;
  ukMillions: number;
  usdPerEur: number;
  usdPerGbp: number;
  jpyPerUsd: number;
  cnyPerUsd: number;
}): { us: number; ez: number; cn: number; jp: number; uk: number; total: number } {
  const us = params.usBillions / 1_000;
  const ez = (params.ezMillions / 1_000_000) * params.usdPerEur;
  const cn = params.cnyPerUsd > 0 ? (params.cnHundredMillions / 10_000) / params.cnyPerUsd : 0;
  const jp = params.jpyPerUsd > 0 ? (params.jpHundredMillions / 10_000) / params.jpyPerUsd : 0;
  const uk = (params.ukMillions / 1_000_000) * params.usdPerGbp;

  return {
    us: Number(us.toFixed(4)),
    ez: Number(ez.toFixed(4)),
    cn: Number(cn.toFixed(4)),
    jp: Number(jp.toFixed(4)),
    uk: Number(uk.toFixed(4)),
    total: Number((us + ez + cn + jp + uk).toFixed(4)),
  };
}

// Frankfurter API (?base=USD) returns foreign units per 1 USD for ALL currencies
export function computeLiveGlobalM2WithBaseUsdRates(params: {
  usBillions: number;
  ezMillions: number;
  cnHundredMillions: number;
  jpHundredMillions: number;
  ukMillions: number;
  ratesPerUsd: { EUR: number; CNY: number; JPY: number; GBP: number };
  latestCpi: number;
  cpiBase: number;
}): { nominalUsdTrillions: number; realUsdTrillions: number } {
  const us = params.usBillions / 1_000;
  const ez = params.ratesPerUsd.EUR > 0 ? (params.ezMillions / 1_000_000) / params.ratesPerUsd.EUR : 0;
  const cn = params.ratesPerUsd.CNY > 0 ? (params.cnHundredMillions / 10_000) / params.ratesPerUsd.CNY : 0;
  const jp = params.ratesPerUsd.JPY > 0 ? (params.jpHundredMillions / 10_000) / params.ratesPerUsd.JPY : 0;
  const uk = params.ratesPerUsd.GBP > 0 ? (params.ukMillions / 1_000_000) / params.ratesPerUsd.GBP : 0;
  const nominal = us + ez + cn + jp + uk;
  const real = params.latestCpi > 0 ? nominal * (params.cpiBase / params.latestCpi) : nominal;
  return {
    nominalUsdTrillions: Number(nominal.toFixed(4)),
    realUsdTrillions: Number(real.toFixed(4)),
  };
}

function buildMonthlyMap(obs: Observation[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const p of obs) {
    // Keep the latest observation within each YYYY-MM month
    map.set(p.obsDate.slice(0, 7), p.value);
  }
  return map;
}

function locfLookup(sortedKeys: string[], map: Map<string, number>, targetYm: string): number | null {
  let lo = 0;
  let hi = sortedKeys.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (sortedKeys[mid] <= targetYm) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best >= 0 ? (map.get(sortedKeys[best]) ?? null) : null;
}

export function buildGlobalRealM2Series(inputs: GlobalM2Inputs): GlobalM2Result {
  const usMap = buildMonthlyMap(inputs.usM2Billions);
  const ezMap = buildMonthlyMap(inputs.ezM2Millions);
  const cnMap = buildMonthlyMap(inputs.cnM2HundredMillions);
  const jpMap = buildMonthlyMap(inputs.jpM2HundredMillions);
  const ukMap = buildMonthlyMap(inputs.ukM4Millions);
  const eurMap = buildMonthlyMap(inputs.fxUsdPerEur);
  const gbpMap = buildMonthlyMap(inputs.fxUsdPerGbp);
  const jpyMap = buildMonthlyMap(inputs.fxJpyPerUsd);
  const cnyMap = buildMonthlyMap(inputs.fxCnyPerUsd);
  const cpiMap = buildMonthlyMap(inputs.usCpiIndex);

  const usKeys = [...usMap.keys()].sort();
  const ezKeys = [...ezMap.keys()].sort();
  const cnKeys = [...cnMap.keys()].sort();
  const jpKeys = [...jpMap.keys()].sort();
  const ukKeys = [...ukMap.keys()].sort();
  const eurKeys = [...eurMap.keys()].sort();
  const gbpKeys = [...gbpMap.keys()].sort();
  const jpyKeys = [...jpyMap.keys()].sort();
  const cnyKeys = [...cnyMap.keys()].sort();
  const cpiKeys = [...cpiMap.keys()].sort();

  if (usKeys.length === 0 || cpiKeys.length === 0) {
    return { points: [], latestYoYRealPct: null, latestAnn3mRealPct: null, cpiBaseDate: null, cpiBaseValue: null };
  }

  // Union of all monthly keys from US M2 & CPI so timeline advances to latest print
  const allMonths = Array.from(new Set([...usKeys, ...ezKeys, ...cnKeys, ...jpKeys, ...cpiKeys])).sort();
  const cpiBaseDate = cpiKeys[cpiKeys.length - 1];
  const cpiBaseValue = cpiMap.get(cpiBaseDate) ?? 100;

  // Constant-FX reference = latest available FX rate per currency
  const latestEur = eurKeys.length > 0 ? (eurMap.get(eurKeys[eurKeys.length - 1]) ?? 1.08) : 1.08;
  const latestGbp = gbpKeys.length > 0 ? (gbpMap.get(gbpKeys[gbpKeys.length - 1]) ?? 1.27) : 1.27;
  const latestJpy = jpyKeys.length > 0 ? (jpyMap.get(jpyKeys[jpyKeys.length - 1]) ?? 150) : 150;
  const latestCny = cnyKeys.length > 0 ? (cnyMap.get(cnyKeys[cnyKeys.length - 1]) ?? 7.2) : 7.2;

  // Only start timeline once all present non-empty central banks have data to avoid step jumps
  const startMonths: string[] = [usKeys[0], cpiKeys[0]];
  if (ezKeys.length > 0) startMonths.push(ezKeys[0]);
  if (cnKeys.length > 0) startMonths.push(cnKeys[0]);
  if (jpKeys.length > 0) startMonths.push(jpKeys[0]);
  if (ukKeys.length > 0) startMonths.push(ukKeys[0]);
  // Wait for real exchange rates too (EUR/USD starts in 1999) instead of converting old months at today's rate
  if (ezKeys.length > 0 && eurKeys.length > 0) startMonths.push(eurKeys[0]);
  if (cnKeys.length > 0 && cnyKeys.length > 0) startMonths.push(cnyKeys[0]);
  if (jpKeys.length > 0 && jpyKeys.length > 0) startMonths.push(jpyKeys[0]);
  if (ukKeys.length > 0 && gbpKeys.length > 0) startMonths.push(gbpKeys[0]);
  const earliestCommon = startMonths.sort()[startMonths.length - 1];

  const points: GlobalM2Point[] = [];

  for (const ym of allMonths) {
    if (ym < earliestCommon) continue;

    const us = locfLookup(usKeys, usMap, ym);
    const cpi = locfLookup(cpiKeys, cpiMap, ym);
    if (us == null || cpi == null || cpi <= 0) continue;

    const ez = ezKeys.length > 0 ? (locfLookup(ezKeys, ezMap, ym) ?? 0) : 0;
    const cn = cnKeys.length > 0 ? (locfLookup(cnKeys, cnMap, ym) ?? 0) : 0;
    const jp = jpKeys.length > 0 ? (locfLookup(jpKeys, jpMap, ym) ?? 0) : 0;
    const uk = ukKeys.length > 0 ? (locfLookup(ukKeys, ukMap, ym) ?? 0) : 0;

    const usdPerEur = locfLookup(eurKeys, eurMap, ym) ?? latestEur;
    const usdPerGbp = locfLookup(gbpKeys, gbpMap, ym) ?? latestGbp;
    const jpyPerUsd = locfLookup(jpyKeys, jpyMap, ym) ?? latestJpy;
    const cnyPerUsd = locfLookup(cnyKeys, cnyMap, ym) ?? latestCny;

    const spot = convertCountryStocksToUsdTrillions({
      usBillions: us,
      ezMillions: ez,
      cnHundredMillions: cn,
      jpHundredMillions: jp,
      ukMillions: uk,
      usdPerEur,
      usdPerGbp,
      jpyPerUsd,
      cnyPerUsd,
    });

    const constFx = convertCountryStocksToUsdTrillions({
      usBillions: us,
      ezMillions: ez,
      cnHundredMillions: cn,
      jpHundredMillions: jp,
      ukMillions: uk,
      usdPerEur: latestEur,
      usdPerGbp: latestGbp,
      jpyPerUsd: latestJpy,
      cnyPerUsd: latestCny,
    });

    const deflator = cpiBaseValue / cpi;
    points.push({
      obsDate: `${ym}-01`,
      nominalUsdTrillions: spot.total,
      realUsdTrillions: Number((spot.total * deflator).toFixed(4)),
      constantFxRealTrillions: Number((constFx.total * deflator).toFixed(4)),
      breakdown: {
        us: spot.us,
        ez: spot.ez,
        cn: spot.cn,
        jp: spot.jp,
        uk: spot.uk,
      },
    });
  }

  let latestYoYRealPct: number | null = null;
  let latestAnn3mRealPct: number | null = null;
  const byYm = new Map(points.map((p) => [p.obsDate.slice(0, 7), p.realUsdTrillions]));

  if (points.length > 0) {
    const last = points[points.length - 1];
    const [y, m] = last.obsDate.slice(0, 7).split("-").map(Number);
    const key12 = `${y - 1}-${String(m).padStart(2, "0")}`;
    const prev12 = byYm.get(key12);
    if (prev12 && prev12 > 0) {
      latestYoYRealPct = Number((((last.realUsdTrillions / prev12) - 1) * 100).toFixed(2));
    }

    const tot3 = y * 12 + (m - 1) - 3;
    const key3 = `${Math.floor(tot3 / 12)}-${String((tot3 % 12) + 1).padStart(2, "0")}`;
    const prev3 = byYm.get(key3);
    if (prev3 && prev3 > 0) {
      latestAnn3mRealPct = Number(((Math.pow(last.realUsdTrillions / prev3, 4) - 1) * 100).toFixed(2));
    }
  }

  return {
    points,
    latestYoYRealPct,
    latestAnn3mRealPct,
    cpiBaseDate,
    cpiBaseValue,
  };
}
