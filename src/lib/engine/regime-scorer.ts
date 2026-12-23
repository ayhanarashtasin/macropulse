import type { MacroMetricsSnapshot, PillarScore, RegimeSnapshot, RegimeVerdict } from "@/lib/types";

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

export function scoreMacroRegime(metrics: MacroMetricsSnapshot): Omit<RegimeSnapshot, "id" | "computedAt"> {
  // 1. Financial Conditions (35% weight): HY Credit Spread + 10Y Real Yield + 20D Shock velocity
  const hyScore =
    metrics.hySpreadBps != null
      ? mapBreakpoints(metrics.hySpreadBps, [
          [260, 96],
          [340, 82],
          [420, 62],
          [500, 38],
          [600, 16],
          [800, 4],
        ])
      : 55;

  const realYieldScore =
    metrics.realYield10y != null
      ? mapBreakpoints(metrics.realYield10y, [
          [-0.5, 92],
          [0.75, 86],
          [1.5, 72],
          [2.0, 56],
          [2.4, 34],
          [3.0, 12],
        ])
      : 55;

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

  const finCondScore = Math.round(clamp(hyScore * 0.65 + realYieldScore * 0.35 - shockPenalty, 0, 100));

  // 2. Global Liquidity (25% weight): Global Real M2 YoY % + 3M Annualized Impulse
  const m2YoYScore =
    metrics.globalRealM2YoY != null
      ? mapBreakpoints(metrics.globalRealM2YoY, [
          [-5.0, 8],
          [-2.0, 24],
          [0.0, 44],
          [2.5, 66],
          [5.0, 84],
          [9.0, 95],
        ])
      : 50;

  const m2ImpulseScore =
    metrics.globalRealM2Ann3m != null
      ? mapBreakpoints(metrics.globalRealM2Ann3m, [
          [-8.0, 10],
          [-3.0, 28],
          [0.0, 48],
          [4.0, 72],
          [10.0, 92],
        ])
      : m2YoYScore;

  const liquidityScore = Math.round(clamp(m2YoYScore * 0.7 + m2ImpulseScore * 0.3, 0, 100));

  // 3. Earnings Momentum (25% weight): ERI 4W MA (or latest) in [-1, +1]
  const eriSignal = metrics.eriMa4w ?? metrics.eriLatest;
  const earningsScore = Math.round(
    eriSignal != null
      ? clamp(
          mapBreakpoints(eriSignal, [
            [-0.35, 6],
            [-0.18, 22],
            [-0.08, 40],
            [0.0, 56],
            [0.1, 76],
            [0.25, 94],
          ]),
          0,
          100,
        )
      : 50,
  );

  // 4. Monetary Policy & Inflation (15% weight): Inflation target distance + Real Policy Rate restrictiveness
  const inf = metrics.corePceYoY ?? metrics.cpiYoY;
  const infScore =
    inf != null
      ? mapBreakpoints(inf, [
          [0.5, 45], // deflationary risk
          [1.8, 86],
          [2.4, 84],
          [3.0, 62],
          [3.8, 36],
          [5.5, 12],
          [8.0, 4],
        ])
      : 55;

  const policyStanceScore =
    metrics.realPolicyRate != null
      ? mapBreakpoints(metrics.realPolicyRate, [
          [-2.0, 62], // behind the curve if inflation high, otherwise stimulative
          [0.0, 82],
          [1.25, 76],
          [2.25, 52],
          [3.25, 26],
          [4.5, 10],
        ])
      : 55;

  const policyScore = Math.round(clamp(infScore * 0.55 + policyStanceScore * 0.45, 0, 100));

  // Weighted Composite Score
  let compositeScore = Math.round(
    finCondScore * 0.35 + liquidityScore * 0.25 + earningsScore * 0.25 + policyScore * 0.15,
  );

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

  if (circuitBreakerActive) {
    compositeScore = Math.min(compositeScore, 24);
  }

  const verdict = verdictFromScore(compositeScore);

  const pillars: PillarScore[] = [
    {
      key: "financial_conditions",
      label: "Financial Conditions",
      weight: 0.35,
      score: finCondScore,
      status: scoreStatus(finCondScore),
      summary:
        metrics.hySpreadBps != null && metrics.realYield10y != null
          ? `HY OAS ${Math.round(metrics.hySpreadBps)} bps · 10Y Real ${metrics.realYield10y.toFixed(2)}%`
          : "Awaiting FRED H.15 / ICE credit prints",
    },
    {
      key: "global_liquidity",
      label: "Global Liquidity",
      weight: 0.25,
      score: liquidityScore,
      status: scoreStatus(liquidityScore),
      summary:
        metrics.globalRealM2YoY != null && metrics.globalRealM2Trillions != null
          ? `Real M2 $${metrics.globalRealM2Trillions.toFixed(1)}T (${metrics.globalRealM2YoY >= 0 ? "+" : ""}${metrics.globalRealM2YoY.toFixed(1)}% YoY)`
          : "Awaiting central bank M2 aggregation",
    },
    {
      key: "earnings_momentum",
      label: "Earnings Momentum",
      weight: 0.25,
      score: earningsScore,
      status: scoreStatus(earningsScore),
      summary:
        eriSignal != null
          ? `ERI ${eriSignal >= 0 ? "+" : ""}${(eriSignal * 100).toFixed(1)}% net breadth`
          : "Awaiting consensus EPS revision sweep",
    },
    {
      key: "monetary_policy",
      label: "Monetary Policy",
      weight: 0.15,
      score: policyScore,
      status: scoreStatus(policyScore),
      summary:
        metrics.fedFundsRate != null && inf != null
          ? `Fed ${metrics.fedFundsRate.toFixed(2)}% vs Inflation ${inf.toFixed(1)}%`
          : "Awaiting Fed / BLS / BEA prints",
    },
  ];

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
      circuitBreakerActive,
      circuitBreakerReason,
    },
  };
}
