import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { evaluateAlertRule } from "../src/lib/engine/alert-evaluator";
import type { AlertRule } from "../src/lib/types";

const hyRule: AlertRule = {
  id: "hy_oas_level",
  name: "High-Yield Credit Spread Level",
  metricKey: "hySpreadBps",
  unit: "bps",
  comparator: "gte",
  warningThreshold: 450,
  criticalThreshold: 550,
  hysteresisBuffer: 25,
  cooldownHours: 12,
  enabled: true,
  currentState: "OK",
  lastNotifiedAt: null,
};

describe("Ugly-Numbers Alert Evaluator (Hysteresis & Cooldown)", () => {
  it("escalates immediately OK -> WARNING -> CRITICAL with zero cooldown delay", () => {
    const now = Date.parse("2026-12-23T12:00:00Z");
    const r1 = evaluateAlertRule(hyRule, 465, now);
    assert.equal(r1.nextState, "WARNING");
    assert.equal(r1.shouldNotify, true);
    assert.equal(r1.reason, "escalated");

    // 5 minutes later, jumps straight into CRITICAL -> must notify immediately
    const r2 = evaluateAlertRule(
      { ...hyRule, currentState: "WARNING", lastNotifiedAt: "2026-12-23T12:00:00Z" },
      565,
      now + 5 * 60_000,
    );
    assert.equal(r2.nextState, "CRITICAL");
    assert.equal(r2.shouldNotify, true);
    assert.equal(r2.reason, "escalated");
  });

  it("suppresses jitter around the 550 bps critical line using hysteresis buffer (-25 bps)", () => {
    const now = Date.parse("2026-12-23T13:00:00Z");
    const critRule: AlertRule = {
      ...hyRule,
      currentState: "CRITICAL",
      lastNotifiedAt: "2026-12-23T12:00:00Z", // 1 hr ago (< 12 hr cooldown)
    };

    // Drops slightly to 540 bps (still inside 550 - 25 = 525 buffer): stays CRITICAL, does NOT spam
    const r1 = evaluateAlertRule(critRule, 540, now);
    assert.equal(r1.nextState, "CRITICAL");
    assert.equal(r1.shouldNotify, false);

    // Drops cleanly below warning - buffer (420 < 450 - 25 = 425): recovers to OK and sends recovery notice
    const r2 = evaluateAlertRule(critRule, 420, now);
    assert.equal(r2.nextState, "OK");
    assert.equal(r2.shouldNotify, true);
    assert.equal(r2.reason, "recovered");
  });

  it("supports lte comparator for Global Real M2 YoY contraction", () => {
    const m2Rule: AlertRule = {
      id: "global_m2_contraction",
      name: "Global Real M2 YoY Contraction",
      metricKey: "globalRealM2YoY",
      unit: "%",
      comparator: "lte",
      warningThreshold: 0.0,
      criticalThreshold: -2.5,
      hysteresisBuffer: 0.5,
      cooldownHours: 24,
      enabled: true,
      currentState: "OK",
      lastNotifiedAt: null,
    };

    const crit = evaluateAlertRule(m2Rule, -3.1, Date.now());
    assert.equal(crit.nextState, "CRITICAL");
    assert.equal(crit.shouldNotify, true);

    // Slight bounce to -2.2% stays CRITICAL because -2.2 is not > -2.5 + 0.5 (-2.0)
    const stay = evaluateAlertRule(
      { ...m2Rule, currentState: "CRITICAL", lastNotifiedAt: new Date().toISOString() },
      -2.2,
      Date.now(),
    );
    assert.equal(stay.nextState, "CRITICAL");
    assert.equal(stay.shouldNotify, false);
  });
});
