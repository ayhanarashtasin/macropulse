import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { scoreMacroRegime } from "../src/lib/engine/regime-scorer";
import type { MacroMetricsSnapshot } from "../src/lib/types";

function baseMetrics(overrides: Partial<MacroMetricsSnapshot>): MacroMetricsSnapshot {
  return {
    asOf: "2026-12-23T00:00:00Z",
    realYield10y: 1.0,
    realYield10yDate: "2026-12-21",
    realYield10yDelta20dBps: 0,
    hySpreadBps: 320,
    hySpreadDate: "2026-12-21",
    hySpreadDelta20dBps: 0,
    cpiYoY: 2.2,
    cpiDate: "2026-11-01",
    corePceYoY: 2.1,
    corePceDate: "2026-11-01",
    breakeven10y: 2.2,
    breakeven10yDate: "2026-12-21",
    fedFundsRate: 3.0,
    fedFundsDate: "2026-12-21",
    fedTargetUpper: 3.25,
    fedTargetLower: 3.0,
    realPolicyRate: 0.9,
    eriLatest: 0.18,
    eriMa4w: 0.16,
    eriDate: "2026-12-23",
    eriSource: "Test",
    globalRealM2Trillions: 108,
    globalNominalM2Trillions: 108,
    globalRealM2YoY: 6.0,
    globalRealM2Ann3m: 5.5,
    globalM2Date: "2026-11-01",
    globalM2Breakdown: { us: 23, ez: 18, cn: 50, jp: 9, uk: 4 },
    circuitBreakerActive: false,
    circuitBreakerReason: null,
    ...overrides,
  };
}

describe("Historical Macro Cycle Regime Scorer", () => {
  it("classifies a Goldilocks expansion cleanly as FAVORABLE (>= 75)", () => {
    const res = scoreMacroRegime(baseMetrics({}));
    assert.equal(res.verdict, "FAVORABLE");
    assert.ok(res.compositeScore >= 75, `Expected >= 75, got ${res.compositeScore}`);
    assert.equal(res.metrics.circuitBreakerActive, false);
  });

  it("triggers the Spread-Trumps-Yield circuit breaker during March 2020 COVID credit blowout", () => {
    const res = scoreMacroRegime(
      baseMetrics({
        realYield10y: -0.4,
        hySpreadBps: 1087,
        hySpreadDelta20dBps: 650,
        globalRealM2YoY: 8.0, // Even with lagging liquidity high, credit shock overrides
        eriMa4w: -0.35,
      }),
    );
    assert.equal(res.verdict, "UNFAVORABLE");
    assert.equal(res.metrics.circuitBreakerActive, true);
    assert.ok(res.compositeScore <= 25, `Expected <= 25, got ${res.compositeScore}`);
  });

  it("classifies the October 2022 inflation/rate/liquidity tightening shock as UNFAVORABLE", () => {
    const res = scoreMacroRegime(
      baseMetrics({
        realYield10y: 1.75,
        realYield10yDelta20dBps: 65,
        hySpreadBps: 540,
        hySpreadDelta20dBps: 70,
        cpiYoY: 8.2,
        corePceYoY: 5.2,
        fedFundsRate: 3.1,
        realPolicyRate: -2.1,
        globalRealM2YoY: -6.5,
        globalRealM2Ann3m: -9.0,
        eriLatest: -0.26,
        eriMa4w: -0.24,
      }),
    );
    assert.equal(res.verdict, "UNFAVORABLE");
    assert.ok(res.compositeScore < 30, `Expected < 30, got ${res.compositeScore}`);
  });
});
