import {
  getAlertRules,
  getAllSeriesMeta,
  getLatestAiBrief,
  getLatestRegimeSnapshot,
  getObservations,
  getRecentAlertEvents,
  getRecentSyncRuns,
} from "@/db/store";
import { ensureBootstrapped } from "@/lib/engine/pipeline";
import type { SectorBreadth } from "@/lib/ingestors/eri";
import { getLivePulse } from "@/lib/ingestors/live-pulse";
import {
  computeRealPolicyRateSeries,
  computeRollingAverage,
  computeYoYFromIndex,
} from "@/lib/transforms/inflation";
import type {
  AiBriefRecord,
  AlertEvent,
  AlertRule,
  LivePulse,
  RegimeSnapshot,
  SeriesMeta,
  SyncRun,
} from "@/lib/types";

export type TimeRangeKey = "6M" | "1Y" | "3Y" | "5Y" | "10Y" | "MAX";

export function cutoffDateForRange(range: TimeRangeKey): string {
  if (range === "MAX") return "1997-01-01";
  const d = new Date();
  const yearsMap: Record<Exclude<TimeRangeKey, "MAX">, number> = {
    "6M": 0.5,
    "1Y": 1,
    "3Y": 3,
    "5Y": 5,
    "10Y": 10,
  };
  const months = Math.round(yearsMap[range] * 12);
  d.setUTCMonth(d.getUTCMonth() - months);
  return d.toISOString().slice(0, 10);
}

export interface DashboardPayload {
  range: TimeRangeKey;
  generatedAt: string;
  regime: RegimeSnapshot | null;
  aiBrief: AiBriefRecord | null;
  livePulse: LivePulse;
  alertRules: AlertRule[];
  alertEvents: AlertEvent[];
  seriesMeta: SeriesMeta[];
  syncRuns: SyncRun[];
  charts: {
    realYieldVsHy: Array<{
      date: string;
      realYield10y: number | null;
      estRealYield10y: number | null;
      hySpreadBps: number | null;
      baaSpreadBps: number | null;
    }>;
    inflationVsFed: Array<{
      date: string;
      fedFunds: number | null;
      fedTargetUpper: number | null;
      fedTargetLower: number | null;
      cpiYoY: number | null;
      coreCpiYoY: number | null;
      corePceYoY: number | null;
      breakeven10y: number | null;
      realPolicyRate: number | null;
    }>;
    eri: {
      history: Array<{ date: string; value: number; ma4w: number }>;
      latestMeta: {
        revisionRatioEri?: number;
        basketSize?: number;
        upCompanies?: number;
        downCompanies?: number;
        flatCompanies?: number;
        totalUpRevs?: number;
        totalDownRevs?: number;
        sectors?: SectorBreadth[];
        source?: string;
      } | null;
    };
    globalM2: Array<{
      date: string;
      realUsdT: number;
      nominalUsdT: number | null;
      constFxRealT: number | null;
      realYoY: number | null;
      breakdown: { us?: number; ez?: number; cn?: number; jp?: number; uk?: number } | null;
    }>;
  };
}

export async function getDashboardPayload(range: TimeRangeKey = "10Y"): Promise<DashboardPayload> {
  await ensureBootstrapped();
  const since = cutoffDateForRange(range);

  const [
    regime,
    aiBrief,
    livePulse,
    alertRules,
    alertEvents,
    seriesMeta,
    syncRuns,
    dfii10,
    dgs10,
    hyOas,
    baa10y,
    cpiIdx,
    coreCpiIdx,
    pceIdx,
    t10yie,
    dff,
    dfedtar,
    tarU,
    tarL,
    eriObs,
    globalRealM2,
    globalNominalM2,
    globalConstFx,
  ] = await Promise.all([
    getLatestRegimeSnapshot(),
    getLatestAiBrief(),
    getLivePulse(),
    getAlertRules(),
    getRecentAlertEvents(40),
    getAllSeriesMeta(),
    getRecentSyncRuns(12),
    getObservations("DFII10", since),
    getObservations("DGS10", since),
    getObservations("BAMLH0A0HYM2", since),
    getObservations("BAA10Y", since),
    getObservations("CPIAUCSL"),
    getObservations("CPILFESL"),
    getObservations("PCEPILFE"),
    getObservations("T10YIE", since),
    getObservations("DFF", since),
    getObservations("DFEDTAR", since),
    getObservations("DFEDTARU", since),
    getObservations("DFEDTARL", since),
    getObservations("ERI_US"),
    getObservations("GLOBAL_REAL_M2"),
    getObservations("GLOBAL_NOMINAL_M2"),
    getObservations("GLOBAL_REAL_M2_CONST_FX"),
  ]);

  // Inflation YoY series needed by both Chart 1 (pre-2003 implied real yield) and Chart 2
  const cpiYoY = computeYoYFromIndex(cpiIdx);
  const coreCpiYoY = computeYoYFromIndex(coreCpiIdx);
  const corePceYoY = computeYoYFromIndex(pceIdx);
  const realPolicy = computeRealPolicyRateSeries(dff, corePceYoY.length > 0 ? corePceYoY : cpiYoY);

  const monthAvg = (arr: Array<{ obsDate?: string; date?: string; value: number }>) => {
    const m = new Map<string, number>();
    for (const item of arr) {
      const d = item.obsDate ?? item.date ?? "";
      if (d) m.set(d.slice(0, 7), item.value);
    }
    return m;
  };

  const cpiM = monthAvg(cpiYoY);

  // Chart 1: 10Y Real Yield + HY OAS + pre-2003 DGS10-CPI implied real yield + Moody's Baa spread (1997+)
  // Downsample to weekly points on MAX so 30 years of daily data stays fast and crisp on mobile canvas.
  const ryMap = new Map(dfii10.map((p) => [p.obsDate, p.value]));
  const dgsMap = new Map(dgs10.map((p) => [p.obsDate, p.value]));
  const hyMap = new Map(hyOas.map((p) => [p.obsDate, Math.round(p.value * 100)]));
  const baaMap = new Map(baa10y.map((p) => [p.obsDate, Math.round(p.value * 100)]));
  const rawC1Dates = Array.from(new Set([...ryMap.keys(), ...dgsMap.keys(), ...hyMap.keys(), ...baaMap.keys()])).sort();
  const c1Dates =
    range === "MAX"
      ? rawC1Dates.filter((d, i) => i === rawC1Dates.length - 1 || i % 5 === 0)
      : rawC1Dates;

  const realYieldVsHy = c1Dates.map((date) => {
    const exactRy = ryMap.has(date) ? Number(ryMap.get(date)!.toFixed(2)) : null;
    let estRy: number | null = null;
    if (exactRy == null && date < "2003-01-02") {
      const nom = dgsMap.get(date);
      const cpi = cpiM.get(date.slice(0, 7));
      if (nom != null && cpi != null) estRy = Number((nom - cpi).toFixed(2));
    }
    return {
      date,
      realYield10y: exactRy,
      estRealYield10y: estRy,
      hySpreadBps: hyMap.get(date) ?? null,
      baaSpreadBps: baaMap.get(date) ?? null,
    };
  });

  // Chart 2: Inflation vs Fed Rates (monthly aligned; splice DFEDTAR pre-2008 onto DFEDTARU)
  const ffM = monthAvg(dff);
  const tarOldM = monthAvg(dfedtar);
  const tarUM = monthAvg(tarU);
  const tarLM = monthAvg(tarL);
  const coreCpiM = monthAvg(coreCpiYoY);
  const pceM = monthAvg(corePceYoY);
  const t10M = monthAvg(t10yie);
  const rpM = monthAvg(realPolicy);

  const sinceYm = since.slice(0, 7);
  const allYms = Array.from(new Set([...ffM.keys(), ...cpiM.keys(), ...pceM.keys(), ...t10M.keys()]))
    .filter((ym) => ym >= sinceYm)
    .sort();

  const inflationVsFed = allYms.map((ym) => ({
    date: `${ym}-01`,
    fedFunds: ffM.has(ym) ? Number(ffM.get(ym)!.toFixed(2)) : null,
    fedTargetUpper: tarUM.has(ym)
      ? Number(tarUM.get(ym)!.toFixed(2))
      : tarOldM.has(ym)
        ? Number(tarOldM.get(ym)!.toFixed(2))
        : null,
    fedTargetLower: tarLM.has(ym)
      ? Number(tarLM.get(ym)!.toFixed(2))
      : tarOldM.has(ym)
        ? Number(tarOldM.get(ym)!.toFixed(2))
        : null,
    cpiYoY: cpiM.has(ym) ? Number(cpiM.get(ym)!.toFixed(2)) : null,
    coreCpiYoY: coreCpiM.has(ym) ? Number(coreCpiM.get(ym)!.toFixed(2)) : null,
    corePceYoY: pceM.has(ym) ? Number(pceM.get(ym)!.toFixed(2)) : null,
    breakeven10y: t10M.has(ym) ? Number(t10M.get(ym)!.toFixed(2)) : null,
    realPolicyRate: rpM.has(ym) ? Number(rpM.get(ym)!.toFixed(2)) : null,
  }));

  // Chart 3: ERI history + 4W MA + sector breakdown metadata
  const eriMa = computeRollingAverage(eriObs, 4);
  const eriMaMap = new Map(eriMa.map((p) => [p.date, p.value]));
  const eriHistory = eriObs
    .filter((p) => p.obsDate >= since)
    .map((p) => ({
      date: p.obsDate,
      value: Number(p.value.toFixed(4)),
      ma4w: Number((eriMaMap.get(p.obsDate) ?? p.value).toFixed(4)),
    }));
  const latestEriMeta =
    (eriObs[eriObs.length - 1]?.metadata as DashboardPayload["charts"]["eri"]["latestMeta"]) ?? null;

  // Chart 4: Global Real M2 (Real USD, Nominal USD, Constant-FX Real, YoY %)
  const m2YoY = computeYoYFromIndex(globalRealM2);
  const m2YoYMap = new Map(m2YoY.map((p) => [p.date, p.value]));
  const nomMap = new Map(globalNominalM2.map((p) => [p.obsDate, p.value]));
  const cfxMap = new Map(globalConstFx.map((p) => [p.obsDate, p.value]));

  const globalM2 = globalRealM2
    .filter((p) => p.obsDate >= since)
    .map((p) => {
      const meta = p.metadata as { breakdown?: Record<string, number> } | null;
      return {
        date: p.obsDate,
        realUsdT: Number(p.value.toFixed(2)),
        nominalUsdT: nomMap.has(p.obsDate) ? Number(nomMap.get(p.obsDate)!.toFixed(2)) : null,
        constFxRealT: cfxMap.has(p.obsDate) ? Number(cfxMap.get(p.obsDate)!.toFixed(2)) : null,
        realYoY: m2YoYMap.has(p.obsDate) ? Number(m2YoYMap.get(p.obsDate)!.toFixed(2)) : null,
        breakdown: meta?.breakdown ?? null,
      };
    });

  return {
    range,
    generatedAt: new Date().toISOString(),
    regime,
    aiBrief,
    livePulse,
    alertRules,
    alertEvents,
    seriesMeta,
    syncRuns,
    charts: {
      realYieldVsHy,
      inflationVsFed,
      eri: { history: eriHistory, latestMeta: latestEriMeta },
      globalM2,
    },
  };
}
