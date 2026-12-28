import type { HistoryRank, MacroMetricsSnapshot, PillarScore, RegimeSnapshot, RegimeVerdict } from "@/lib/types";

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

// Piecewise linear score mapper: breakpoints must be sorted ascending by x
function mapBreakpoints(x: number, pts: Array<[number, number]>): number {
  if (x <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1];
    const [x1, y1] = pts[i];
    if (x <= x1) {
      const t = (x - x0) / (x1 - x0);
      return y0 + t * (y1 - y0);
    }
  }
  return pts[pts.length - 1][1];
}

// A rank only means something with good and bad times behind it. Shorter histories use the fixed scales below.
const MIN_HISTORY_YEARS = 10;

// The calculated score, pillar labels and history coverage must use identical weights.
const financial = { weight: 0.35, spread: 0.65, yield: 0.35 };
const liquidity = { weight: 0.25, growth: 0.70, impulse: 0.30 };
const earnings = { weight: 0.25 };
const policy = { weight: 0.15, inflation: 0.55, rate: 0.45 };

// Two observations a decade apart are not ten years of data.
export function hasScoringHistory(h: HistoryRank | null | undefined): boolean {
  if (!h || h.years < MIN_HISTORY_YEARS || !Number.isFinite(h.rank) || h.rank < 0 || h.rank > 100) return false;
  if (h.months === undefined) return true; // older snapshots recorded only the span
  return h.months >= MIN_HISTORY_YEARS * 12 && !!h.through &&
    h.through >= `${Number(h.from.slice(0, 4)) + MIN_HISTORY_YEARS}${h.from.slice(4)}`;
}

/** Scores today's reading by its place in its own history (50 = typical), or returns null if that history is too short. */
function scoreFromHistory(history: HistoryRank | null | undefined, better: "low" | "high"): number | null {
  if (!history || !hasScoringHistory(history)) return null;
  return better === "high" ? history.rank : 100 - history.rank;
}

/** For example "tighter than 72% of days since 1997". */
function describeHistory(
  history: HistoryRank | null | undefined,
  words: { low: string; high: string },
  unit: "days" | "months" | "readings",
): string {
  if (!history) return "fixed scale, no history loaded";
  if (!hasScoringHistory(history)) {
    if (history.count === 1) return "fixed scale, only one comparable reading";
    if (history.years >= MIN_HISTORY_YEARS) return "fixed scale, fewer than ten years of usable data";
    const start = new Date(history.from).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
    return `fixed scale, history only starts in ${start}`;
  }
  const isHigh = history.rank >= 50;
  const share = Math.min(99, Math.round(isHigh ? history.rank : 100 - history.rank));
  return `${isHigh ? words.high : words.low} ${share}% of ${unit} since ${history.from.slice(0, 4)}`;
}

function signed(value: number, digits: number): string {
  return `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value).toFixed(digits)}%`;
}

function scoreStatus(score: number): "BULLISH" | "NEUTRAL" | "BEARISH" {
  if (score >= 65) return "BULLISH";
  if (score >= 42) return "NEUTRAL";
  return "BEARISH";
}

export function verdictFromScore(score: number): RegimeVerdict {
  if (score >= 75) return "FAVORABLE";
  if (score >= 50) return "MIXED";
  if (score >= 30) return "CAUTIOUS";
  return "UNFAVORABLE";
}

/** Round the sum once. Integer pillar scores and whole percentage weights give exact hundredths. */
export function weightedPillarTotal(pillars: readonly Pick<PillarScore, "weight" | "score">[]): number {
  return pillars.reduce((sum, p) => sum + p.score * Math.round(p.weight * 100), 0) / 100;
}

export function scoreMacroRegime(metrics: MacroMetricsSnapshot): Omit<RegimeSnapshot, "id" | "computedAt"> {
  const history = metrics.history;

  // 1. Financial Conditions (35% weight): HY Credit Spread + 10Y Real Yield + 20D Shock velocity
  const hyScore =
    scoreFromHistory(history?.hySpread, "low") ??
    (metrics.hySpreadBps != null
      ? mapBreakpoints(metrics.hySpreadBps, [
          [260, 96],
          [340, 82],
          [420, 62],
          [500, 38],
          [600, 16],
          [800, 4],
        ])
      : 55);

  const realYieldScore =
    scoreFromHistory(history?.realYield10y, "low") ??
    (metrics.realYield10y != null
      ? mapBreakpoints(metrics.realYield10y, [
          [-0.5, 92],
          [0.75, 86],
          [1.5, 72],
          [2.0, 56],
          [2.4, 34],
          [3.0, 12],
        ])
      : 55);

  let shockPenalty = 0;
  if (metrics.hySpreadDelta20dBps != null && metrics.hySpreadDelta20dBps > 30) {
    shockPenalty += mapBreakpoints(metrics.hySpreadDelta20dBps, [
      [30, 0],
      [60, 12],
      [100, 28],
      [160, 40],
    ]);
  }
  if (metrics.realYield10yDelta20dBps != null && metrics.realYield10yDelta20dBps > 25) {
    shockPenalty += mapBreakpoints(metrics.realYield10yDelta20dBps, [
      [25, 0],
      [45, 8],
      [75, 18],
    ]);
  }

  const finCondScore = Math.round(clamp(hyScore * financial.spread + realYieldScore * financial.yield - shockPenalty, 0, 100));

  // 2. Global Liquidity (25% weight): Global Real M2 YoY % + 3M Annualized Impulse
  const m2YoYScore =
    scoreFromHistory(history?.realM2YoY, "high") ??
    (metrics.globalRealM2YoY != null
      ? mapBreakpoints(metrics.globalRealM2YoY, [
          [-5.0, 8],
          [-2.0, 24],
          [0.0, 44],
          [2.5, 66],
          [5.0, 84],
          [9.0, 95],
        ])
      : 50);

  const m2ImpulseScore =
    scoreFromHistory(history?.realM2Ann3m, "high") ??
    (metrics.globalRealM2Ann3m != null
      ? mapBreakpoints(metrics.globalRealM2Ann3m, [
          [-8.0, 10],
          [-3.0, 28],
          [0.0, 48],
          [4.0, 72],
          [10.0, 92],
        ])
      : m2YoYScore);

  const liquidityScore = Math.round(clamp(m2YoYScore * liquidity.growth + m2ImpulseScore * liquidity.impulse, 0, 100));

  // 3. Earnings Momentum (25%). Only like-for-like S&P 500 net breadth enters this comparison.
  const eriSignal = metrics.eriMa4w ?? metrics.eriLatest;
  const earningsScore = Math.round(
    scoreFromHistory(history?.earningsRevisions, "high") ??
      (eriSignal != null
        ? mapBreakpoints(eriSignal, [
            [-0.35, 6],
            [-0.18, 22],
            [-0.08, 40],
            [0.0, 56],
            [0.1, 76],
            [0.25, 94],
          ])
        : 50),
  );

  // 4. Monetary Policy & Inflation (15% weight): Inflation target distance + Real Policy Rate restrictiveness
  const inf = metrics.corePceYoY ?? metrics.cpiYoY;
  const infScore =
    scoreFromHistory(history?.inflationGap, "low") ??
    (inf != null
      ? mapBreakpoints(inf, [
          [0.5, 45], // deflationary risk
          [1.8, 86],
          [2.4, 84],
          [3.0, 62],
          [3.8, 36],
          [5.5, 12],
          [8.0, 4],
        ])
      : 55);

  const policyStanceScore =
    scoreFromHistory(history?.realPolicyRate, "low") ??
    (metrics.realPolicyRate != null
      ? mapBreakpoints(metrics.realPolicyRate, [
          [-2.0, 62], // behind the curve if inflation high, otherwise stimulative
          [0.0, 82],
          [1.25, 76],
          [2.25, 52],
          [3.25, 26],
          [4.5, 10],
        ])
      : 55);

  const policyScore = Math.round(clamp(infScore * policy.inflation + policyStanceScore * policy.rate, 0, 100));

  // Institutional "Spread-Trumps-Yield" Circuit Breaker
  let circuitBreakerActive = false;
  let circuitBreakerReason: string | null = null;
  if (metrics.hySpreadBps != null && metrics.hySpreadBps >= 600) {
    circuitBreakerActive = true;
    circuitBreakerReason = `HY Credit Spread at ${Math.round(metrics.hySpreadBps)} bps (>= 600 bps systemic stress threshold)`;
  } else if (metrics.hySpreadDelta20dBps != null && metrics.hySpreadDelta20dBps >= 100) {
    circuitBreakerActive = true;
    circuitBreakerReason = `HY Credit Spread widened +${Math.round(metrics.hySpreadDelta20dBps)} bps in 20 days (>= +100 bps shock)`;
  }

  const higherLower = { low: "lower than", high: "higher than" };
  const fasterSlower = { low: "slower than", high: "faster than" };
  const finLines: string[] = [];
  if (metrics.hySpreadBps != null) {
    const place = describeHistory(history?.hySpread, { low: "tighter than", high: "wider than" }, "days");
    finLines.push(`High-yield spread ${Math.round(metrics.hySpreadBps)} bps: ${place}`);
  }
  if (metrics.realYield10y != null) {
    const place = describeHistory(history?.realYield10y, higherLower, "days");
    finLines.push(`10Y real yield ${metrics.realYield10y.toFixed(2)}%: ${place}`);
  }
  if (shockPenalty >= 0.5) {
    finLines.push(`Fast rise in the last 20 days: ${Math.round(shockPenalty)} points taken off`);
  }

  const liquidityLines: string[] = [];
  if (metrics.globalRealM2YoY != null) {
    const place = describeHistory(history?.realM2YoY, fasterSlower, "months");
    liquidityLines.push(`Real M2 growth ${signed(metrics.globalRealM2YoY, 1)} a year: ${place}`);
  }
  if (metrics.globalRealM2Ann3m != null) {
    const place = describeHistory(history?.realM2Ann3m, fasterSlower, "months");
    liquidityLines.push(`Last 3 months ${signed(metrics.globalRealM2Ann3m, 1)} annualized: ${place}`);
  }

  const earningsLines: string[] = [];
  if (eriSignal != null) {
    const place = describeHistory(history?.earningsRevisions, higherLower, "readings");
    const measure = metrics.eriWindowReadings === 1 ? "S&P 500 net revisions" : "S&P 500 net revisions, 4-week average";
    earningsLines.push(`${measure} ${signed(eriSignal * 100, 1)} · ${place}`);
  } else {
    earningsLines.push("Waiting for the first S&P 500 scan. Earnings counts as neutral (50).");
  }

  const policyLines: string[] = [];
  if (inf != null) {
    const words = { low: "closer to the 2% target than", high: "further from the 2% target than" };
    const place = describeHistory(history?.inflationGap, words, "months");
    policyLines.push(`${metrics.corePceYoY != null ? "Core PCE" : "CPI"} inflation ${inf.toFixed(1)}%: ${place}`);
  }
  if (metrics.realPolicyRate != null) {
    const place = describeHistory(history?.realPolicyRate, higherLower, "days");
    policyLines.push(`Real Fed funds rate ${signed(metrics.realPolicyRate, 1)}: ${place}`);
  }

  const pillars: PillarScore[] = [
    {
      key: "financial_conditions",
      label: "Financial Conditions",
      weight: financial.weight,
      score: finCondScore,
      status: scoreStatus(finCondScore),
      summary:
        metrics.hySpreadBps != null && metrics.realYield10y != null
          ? `HY OAS ${Math.round(metrics.hySpreadBps)} bps · 10Y Real ${metrics.realYield10y.toFixed(2)}%`
          : "Awaiting FRED H.15 / ICE credit prints",
      history: finLines,
    },
    {
      key: "global_liquidity",
      label: "Global Liquidity",
      weight: liquidity.weight,
      score: liquidityScore,
      status: scoreStatus(liquidityScore),
      summary:
        metrics.globalRealM2YoY != null && metrics.globalRealM2Trillions != null
          ? `Real M2 $${metrics.globalRealM2Trillions.toFixed(1)}T (${metrics.globalRealM2YoY >= 0 ? "+" : ""}${metrics.globalRealM2YoY.toFixed(1)}% YoY)`
          : "Awaiting central bank M2 aggregation",
      history: liquidityLines,
    },
    {
      key: "earnings_momentum",
      label: "Earnings Momentum",
      weight: earnings.weight,
      score: earningsScore,
      status: scoreStatus(earningsScore),
      summary:
        eriSignal != null
          ? `ERI ${eriSignal >= 0 ? "+" : ""}${(eriSignal * 100).toFixed(1)}% net breadth`
          : "Counted as neutral until the first S&P 500 scan finishes",
      history: earningsLines,
    },
    {
      key: "monetary_policy",
      label: "Monetary Policy",
      weight: policy.weight,
      score: policyScore,
      status: scoreStatus(policyScore),
      summary:
        metrics.fedFundsRate != null && inf != null
          ? `Fed ${metrics.fedFundsRate.toFixed(2)}% vs Inflation ${inf.toFixed(1)}%`
          : "Awaiting Fed / BLS / BEA prints",
      history: policyLines,
    },
  ];

  const weightedScore = Math.round(weightedPillarTotal(pillars));
  const compositeScore = circuitBreakerActive ? Math.min(weightedScore, 24) : weightedScore;
  const verdict = verdictFromScore(compositeScore);

  // Include the contribution from each ranked input, even for partially ranked pillars.
  const ranked = (h: HistoryRank | null | undefined) => Number(hasScoringHistory(h));
  const historicalWeight = Number((
    financial.weight * (financial.spread * ranked(history?.hySpread) + financial.yield * ranked(history?.realYield10y)) +
    liquidity.weight * (liquidity.growth * ranked(history?.realM2YoY) + liquidity.impulse * ranked(history?.realM2Ann3m)) +
    earnings.weight * ranked(history?.earningsRevisions) +
    policy.weight * (policy.inflation * ranked(history?.inflationGap) + policy.rate * ranked(history?.realPolicyRate))
  ).toFixed(4));

  return {
    compositeScore,
    verdict,
    finCondScore,
    liquidityScore,
    earningsScore,
    policyScore,
    pillars,
    metrics: {
      ...metrics,
      historicalWeight,
      circuitBreakerActive,
      circuitBreakerReason,
    },
  };
}
