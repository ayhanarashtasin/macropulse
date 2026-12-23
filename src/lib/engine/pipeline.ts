import {
  getAlertRules,
  getAllSeriesMeta,
  getLatestAiBrief,
  getLatestRegimeSnapshot,
  getObservations,
  insertAlertEvent,
  recordSyncRun,
  saveAiBrief,
  saveRegimeSnapshot,
  updateAlertRule,
  upsertObservations,
} from "@/db/store";
import { syncCentralBankM2 } from "@/lib/ingestors/central-banks";
import { syncEriBreadth } from "@/lib/ingestors/eri";
import { syncAllFredSeries } from "@/lib/ingestors/fred";
import { buildGlobalRealM2Series } from "@/lib/transforms/global-m2";
import {
  computeDeltaObservations,
  computeRollingAverage,
  computeYoYFromIndex,
} from "@/lib/transforms/inflation";
import { generateGroundedAiBrief } from "@/lib/engine/ai-brief";
import { evaluateAlertRule, extractMetricForRule } from "@/lib/engine/alert-evaluator";
import { scoreMacroRegime } from "@/lib/engine/regime-scorer";
import { dispatchNotifications } from "@/lib/notifications/dispatcher";
import type { AlertEvent, MacroMetricsSnapshot, RegimeSnapshot } from "@/lib/types";

let bootstrapPromise: Promise<void> | null = null;

export async function recomputeGlobalM2Observations(): Promise<number> {
  const [usM2, ezM2, cnM2, jpM2, ukM4, eur, gbp, jpy, cny, cpi] = await Promise.all([
    getObservations("M2SL"),
    getObservations("ECB_M2"),
    getObservations("CN_M2"),
    getObservations("JP_M2"),
    getObservations("UK_M4"),
    getObservations("DEXUSEU"),
    getObservations("DEXUSUK"),
    getObservations("DEXJPUS"),
    getObservations("DEXCHUS"),
    getObservations("CPIAUCSL"),
  ]);

  const result = buildGlobalRealM2Series({
    usM2Billions: usM2,
    ezM2Millions: ezM2,
    cnM2HundredMillions: cnM2,
    jpM2HundredMillions: jpM2,
    ukM4Millions: ukM4,
    fxUsdPerEur: eur,
    fxUsdPerGbp: gbp,
    fxJpyPerUsd: jpy,
    fxCnyPerUsd: cny,
    usCpiIndex: cpi,
  });

  if (result.points.length === 0) return 0;

  const [c1, c2, c3] = await Promise.all([
    upsertObservations(
      "GLOBAL_REAL_M2",
      result.points.map((p) => ({
        obsDate: p.obsDate,
        value: p.realUsdTrillions,
        metadata: {
          breakdown: p.breakdown,
          cpiBaseDate: result.cpiBaseDate,
        },
      })),
      { status: "ok", errorMessage: null },
    ),
    upsertObservations(
      "GLOBAL_NOMINAL_M2",
      result.points.map((p) => ({
        obsDate: p.obsDate,
        value: p.nominalUsdTrillions,
        metadata: { breakdown: p.breakdown },
      })),
      { status: "ok", errorMessage: null },
    ),
    upsertObservations(
      "GLOBAL_REAL_M2_CONST_FX",
      result.points.map((p) => ({
        obsDate: p.obsDate,
        value: p.constantFxRealTrillions,
      })),
      { status: "ok", errorMessage: null },
    ),
  ]);

  return c1 + c2 + c3;
}

export async function computeCurrentMetricsSnapshot(): Promise<MacroMetricsSnapshot> {
  const [
    dfii10,
    hyOas,
    cpiIdx,
    pceIdx,
    t10yie,
    dff,
    tarU,
    tarL,
    eriObs,
    globalRealM2,
    globalNominalM2,
    seriesMeta,
  ] = await Promise.all([
    getObservations("DFII10"),
    getObservations("BAMLH0A0HYM2"),
    getObservations("CPIAUCSL"),
    getObservations("PCEPILFE"),
    getObservations("T10YIE"),
    getObservations("DFF"),
    getObservations("DFEDTARU"),
    getObservations("DFEDTARL"),
    getObservations("ERI_US"),
    getObservations("GLOBAL_REAL_M2"),
    getObservations("GLOBAL_NOMINAL_M2"),
    getAllSeriesMeta(),
  ]);

  const cpiYoYSeries = computeYoYFromIndex(cpiIdx);
  const pceYoYSeries = computeYoYFromIndex(pceIdx);

  const lastDfii = dfii10[dfii10.length - 1] ?? null;
  const lastHy = hyOas[hyOas.length - 1] ?? null;
  const lastCpiYoY = cpiYoYSeries[cpiYoYSeries.length - 1] ?? null;
  const lastPceYoY = pceYoYSeries[pceYoYSeries.length - 1] ?? null;
  const lastT10 = t10yie[t10yie.length - 1] ?? null;
  const lastDff = dff[dff.length - 1] ?? null;
  const lastTarU = tarU[tarU.length - 1] ?? null;
  const lastTarL = tarL[tarL.length - 1] ?? null;
  const lastEri = eriObs[eriObs.length - 1] ?? null;
  const eriMaSeries = computeRollingAverage(eriObs, 4);
  const lastEriMa = eriMaSeries[eriMaSeries.length - 1] ?? null;
  const lastRealM2 = globalRealM2[globalRealM2.length - 1] ?? null;
  const lastNomM2 = globalNominalM2[globalNominalM2.length - 1] ?? null;

  const realYieldDelta20d = computeDeltaObservations(dfii10, 20);
  const hyDelta20dPct = computeDeltaObservations(hyOas, 20);

  // YoY & 3M annualized on Global Real M2
  const m2YoYSeries = computeYoYFromIndex(globalRealM2);
  const lastM2YoY = m2YoYSeries[m2YoYSeries.length - 1] ?? null;

  let globalRealM2Ann3m: number | null = null;
  if (globalRealM2.length >= 4) {
    const cur = globalRealM2[globalRealM2.length - 1].value;
    const prev3 = globalRealM2[globalRealM2.length - 4].value;
    if (prev3 > 0) {
      globalRealM2Ann3m = Number(((Math.pow(cur / prev3, 4) - 1) * 100).toFixed(2));
    }
  }

  const refInflation = lastPceYoY?.value ?? lastCpiYoY?.value ?? null;
  const realPolicyRate =
    lastDff != null && refInflation != null ? Number((lastDff.value - refInflation).toFixed(2)) : null;

  const breakdownMeta = (lastRealM2?.metadata as { breakdown?: Record<string, number> } | null)?.breakdown;
  const eriMeta = seriesMeta.find((s) => s.id === "ERI_US");

  return {
    asOf: new Date().toISOString(),
    realYield10y: lastDfii ? Number(lastDfii.value.toFixed(2)) : null,
    realYield10yDate: lastDfii?.obsDate ?? null,
    realYield10yDelta20dBps: realYieldDelta20d != null ? Math.round(realYieldDelta20d * 100) : null,
    hySpreadBps: lastHy ? Math.round(lastHy.value * 100) : null,
    hySpreadDate: lastHy?.obsDate ?? null,
    hySpreadDelta20dBps: hyDelta20dPct != null ? Math.round(hyDelta20dPct * 100) : null,
    cpiYoY: lastCpiYoY ? Number(lastCpiYoY.value.toFixed(2)) : null,
    cpiDate: lastCpiYoY?.date ?? null,
    corePceYoY: lastPceYoY ? Number(lastPceYoY.value.toFixed(2)) : null,
    corePceDate: lastPceYoY?.date ?? null,
    breakeven10y: lastT10 ? Number(lastT10.value.toFixed(2)) : null,
    breakeven10yDate: lastT10?.obsDate ?? null,
    fedFundsRate: lastDff ? Number(lastDff.value.toFixed(2)) : null,
    fedFundsDate: lastDff?.obsDate ?? null,
    fedTargetUpper: lastTarU ? Number(lastTarU.value.toFixed(2)) : null,
    fedTargetLower: lastTarL ? Number(lastTarL.value.toFixed(2)) : null,
    realPolicyRate,
    eriLatest: lastEri ? Number(lastEri.value.toFixed(4)) : null,
    eriMa4w: lastEriMa ? Number(lastEriMa.value.toFixed(4)) : null,
    eriDate: lastEri?.obsDate ?? null,
    eriSource: eriMeta?.source ?? "Consensus EPS Breadth",
    globalRealM2Trillions: lastRealM2 ? Number(lastRealM2.value.toFixed(2)) : null,
    globalNominalM2Trillions: lastNomM2 ? Number(lastNomM2.value.toFixed(2)) : null,
    globalRealM2YoY: lastM2YoY ? Number(lastM2YoY.value.toFixed(2)) : null,
    globalRealM2Ann3m,
    globalM2Date: lastRealM2?.obsDate ?? null,
    globalM2Breakdown: {
      us: breakdownMeta?.us ?? null,
      ez: breakdownMeta?.ez ?? null,
      cn: breakdownMeta?.cn ?? null,
      jp: breakdownMeta?.jp ?? null,
      uk: breakdownMeta?.uk ?? null,
    },
    circuitBreakerActive: false,
    circuitBreakerReason: null,
  };
}

export async function runRegimeAlertsAndBrief(options?: {
  forceAiRefresh?: boolean;
}): Promise<{
  snapshot: RegimeSnapshot;
  triggeredEvents: AlertEvent[];
  aiRegenerated: boolean;
}> {
  const prevSnapshot = await getLatestRegimeSnapshot();
  const metrics = await computeCurrentMetricsSnapshot();
  const scored = scoreMacroRegime(metrics);
  const snapshot = await saveRegimeSnapshot(scored);

  // Evaluate alert rules with hysteresis & cooldown
  const rules = await getAlertRules();
  const triggeredEvents: AlertEvent[] = [];
  const nowIso = new Date().toISOString();

  for (const rule of rules) {
    const val = extractMetricForRule(rule, snapshot);
    const evalRes = evaluateAlertRule(rule, val, Date.now());

    if (evalRes.stateChanged || evalRes.shouldNotify) {
      let deliveryStatus: Record<string, string> = {};
      if (evalRes.shouldNotify && evalRes.observedValue != null) {
        deliveryStatus = await dispatchNotifications({
          title: `${evalRes.nextState === "OK" ? "Recovered" : evalRes.nextState}: ${rule.name}`,
          body: `${evalRes.message}\nComposite Macro Regime: ${snapshot.verdict} (${snapshot.compositeScore}/100)`,
          severity:
            evalRes.reason === "recovered"
              ? "RECOVERED"
              : evalRes.nextState === "CRITICAL"
                ? "CRITICAL"
                : "WARNING",
        });

        const ev = await insertAlertEvent({
          ruleId: rule.id,
          prevState: evalRes.prevState,
          newState: evalRes.nextState,
          observedValue: evalRes.observedValue,
          message: evalRes.message,
          deliveryStatus,
        });
        triggeredEvents.push(ev);
      }

      await updateAlertRule(rule.id, {
        currentState: evalRes.nextState,
        lastNotifiedAt: evalRes.shouldNotify ? nowIso : rule.lastNotifiedAt,
      });
    }
  }

  // Regenerate AI brief when forced, missing, verdict changed, score moved >= 3 pts, or new alerts fired
  const existingBrief = await getLatestAiBrief();
  const shouldRegenerateAi =
    Boolean(options?.forceAiRefresh) ||
    !existingBrief ||
    !prevSnapshot ||
    prevSnapshot.verdict !== snapshot.verdict ||
    Math.abs(prevSnapshot.compositeScore - snapshot.compositeScore) >= 3 ||
    triggeredEvents.length > 0;

  let aiRegenerated = false;
  if (shouldRegenerateAi) {
    const updatedRules = await getAlertRules();
    const activeAlerts = updatedRules.filter((r) => r.enabled && r.currentState !== "OK");
    const { payload, model } = await generateGroundedAiBrief(snapshot, activeAlerts);
    await saveAiBrief({ snapshotId: snapshot.id, model, payload });
    aiRegenerated = true;
  }

  return { snapshot, triggeredEvents, aiRegenerated };
}

type MacroSyncResult = { rowsUpserted: number; errors: Record<string, string> };

// Shared through globalThis because Next.js bundles the auto-sync timer and API routes separately
const globalSync = globalThis as typeof globalThis & {
  __macropulseSyncInFlight?: Promise<MacroSyncResult>;
};

/** Runs a full sync, or joins the one already running so rules are never evaluated twice at once. */
export function runFullMacroSync(): Promise<MacroSyncResult> {
  globalSync.__macropulseSyncInFlight ??= performFullMacroSync().finally(() => {
    globalSync.__macropulseSyncInFlight = undefined;
  });
  return globalSync.__macropulseSyncInFlight;
}

async function performFullMacroSync(): Promise<MacroSyncResult> {
  const startedAt = new Date().toISOString();
  const [fredRes, cbRes, eriRes] = await Promise.all([
    syncAllFredSeries("1997-01-01"),
    syncCentralBankM2(),
    syncEriBreadth(),
  ]);

  const m2Rows = await recomputeGlobalM2Observations();
  const rowsUpserted = fredRes.totalRows + cbRes.totalRows + m2Rows + (eriRes.result ? 1 : 0);

  const errors: Record<string, string> = {
    ...fredRes.errors,
    ...cbRes.errors,
    ...(eriRes.error ? { ERI_US: eriRes.error } : {}),
  };

  const errKeys = Object.keys(errors);
  await recordSyncRun({
    jobName: "sync-macro-full",
    status: errKeys.length === 0 ? "ok" : rowsUpserted > 0 ? "partial" : "error",
    rowsUpserted,
    errorMessage: errKeys.length > 0 ? JSON.stringify(errors) : null,
    startedAt,
    finishedAt: new Date().toISOString(),
  });

  await runRegimeAlertsAndBrief({ forceAiRefresh: false });
  return { rowsUpserted, errors };
}

export async function ensureBootstrapped(): Promise<void> {
  const latest = await getLatestRegimeSnapshot();
  if (latest && latest.metrics.realYield10y != null && latest.metrics.globalRealM2Trillions != null) {
    return;
  }
  if (!bootstrapPromise) {
    bootstrapPromise = (async () => {
      try {
        await runFullMacroSync();
      } finally {
        bootstrapPromise = null;
      }
    })();
  }
  await bootstrapPromise;
}
