export type RegimeVerdict = "FAVORABLE" | "MIXED" | "CAUTIOUS" | "UNFAVORABLE";

export type AlertState = "OK" | "WARNING" | "CRITICAL";

export type AlertComparator = "gte" | "lte";

export type SeriesFrequency = "live" | "daily" | "weekly" | "monthly";

export interface SeriesMeta {
  id: string;
  name: string;
  source: string;
  frequency: SeriesFrequency;
  unit: string;
  lastSyncedAt: string | null;
  latestObsDate: string | null;
  status: "ok" | "stale" | "error" | "pending";
  errorMessage: string | null;
}

export interface Observation {
  seriesId: string;
  obsDate: string; // YYYY-MM-DD
  value: number;
  metadata?: Record<string, unknown> | null;
}

export interface PillarScore {
  key: "financial_conditions" | "global_liquidity" | "earnings_momentum" | "monetary_policy";
  label: string;
  weight: number;
  score: number; // 0-100
  status: "BULLISH" | "NEUTRAL" | "BEARISH";
  summary: string;
  /** One line per input: its value and where that sits in its own history. Missing in older snapshots. */
  history?: string[];
}

/** Where today's reading sits among all past readings of the same measure. */
export interface HistoryRank {
  rank: number; // 0 = lowest ever, 50 = typical, 100 = highest ever
  from: string; // first reading, YYYY-MM-DD
  years: number;
  through?: string;
  count?: number;
  months?: number;
}

export interface MacroMetricsSnapshot {
  asOf: string;
  realYield10y: number | null; // %
  realYield10yDate: string | null;
  realYield10yDelta20dBps: number | null;
  hySpreadBps: number | null; // bps
  hySpreadDate: string | null;
  hySpreadDelta20dBps: number | null;
  cpiYoY: number | null; // %
  cpiDate: string | null;
  corePceYoY: number | null; // %
  corePceDate: string | null;
  breakeven10y: number | null; // %
  breakeven10yDate: string | null;
  fedFundsRate: number | null; // %
  fedFundsDate: string | null;
  fedTargetUpper: number | null;
  fedTargetLower: number | null;
  realPolicyRate: number | null; // DFF - Core PCE YoY (or CPI fallback)
  eriLatest: number | null; // -1 to +1
  eriMa4w: number | null;
  eriDate: string | null;
  eriSource: string;
  eriWindowReadings?: number;
  historicalWeight?: number;
  globalRealM2Trillions: number | null; // $T constant USD
  globalNominalM2Trillions: number | null; // $T
  globalRealM2YoY: number | null; // %
  globalRealM2Ann3m: number | null; // %
  globalM2Date: string | null;
  globalM2Breakdown: {
    us: number | null;
    ez: number | null;
    cn: number | null;
    jp: number | null;
    uk: number | null;
  };
  circuitBreakerActive: boolean;
  circuitBreakerReason: string | null;
  /** Missing in snapshots saved before scores used history. */
  history?: {
    hySpread: HistoryRank | null;
    realYield10y: HistoryRank | null;
    realM2YoY: HistoryRank | null;
    realM2Ann3m: HistoryRank | null;
    inflationGap: HistoryRank | null; // distance of core inflation from the Fed's 2% target
    realPolicyRate: HistoryRank | null;
    earningsRevisions: HistoryRank | null;
  };
}

export interface RegimeSnapshot {
  id: number;
  computedAt: string;
  compositeScore: number;
  verdict: RegimeVerdict;
  finCondScore: number;
  liquidityScore: number;
  earningsScore: number;
  policyScore: number;
  pillars: PillarScore[];
  metrics: MacroMetricsSnapshot;
}

export interface AiBriefPayload {
  verdict: RegimeVerdict;
  headline: string;
  executiveSummary: string;
  pillarBreakdown: Array<{
    pillar: "Financial Conditions" | "Monetary Policy" | "Earnings Momentum" | "Global Liquidity";
    status: "BULLISH" | "NEUTRAL" | "BEARISH";
    takeaway: string;
    citedMetrics: string[];
  }>;
  keyRisks: string[];
  keyTailwinds: string[];
  whatToWatchNext: string;
}

export interface AiBriefRecord {
  id: number;
  snapshotId: number | null;
  model: string;
  verdict: RegimeVerdict;
  headline: string;
  payload: AiBriefPayload;
  createdAt: string;
}

export interface AlertRule {
  id: string;
  name: string;
  metricKey: string;
  unit: string;
  comparator: AlertComparator;
  warningThreshold: number;
  criticalThreshold: number;
  hysteresisBuffer: number;
  cooldownHours: number;
  enabled: boolean;
  currentState: AlertState;
  lastNotifiedAt: string | null;
}

export interface AlertEvent {
  id: number;
  ruleId: string;
  ruleName?: string;
  prevState: AlertState;
  newState: AlertState;
  observedValue: number;
  message: string;
  deliveryStatus: Record<string, string>;
  createdAt: string;
}

export interface SyncRun {
  id: number;
  jobName: string;
  status: "ok" | "partial" | "error";
  rowsUpserted: number;
  errorMessage: string | null;
  startedAt: string;
  finishedAt: string;
}

export interface LivePulse {
  asOf: string;
  fxRates: {
    EUR: number | null;
    JPY: number | null;
    CNY: number | null;
    GBP: number | null;
    date: string | null;
    source: string;
  };
  liveGlobalRealM2Trillions: number | null;
  liveGlobalNominalM2Trillions: number | null;
}
