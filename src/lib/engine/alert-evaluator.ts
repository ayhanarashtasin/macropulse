import type { AlertRule, AlertState, RegimeSnapshot } from "@/lib/types";

export interface RuleEvaluationResult {
  ruleId: string;
  observedValue: number | null;
  prevState: AlertState;
  nextState: AlertState;
  stateChanged: boolean;
  shouldNotify: boolean;
  reason: "escalated" | "cooldown_reminder" | "recovered" | "none";
  message: string;
}

const SEVERITY_RANK: Record<AlertState, number> = {
  OK: 0,
  WARNING: 1,
  CRITICAL: 2,
};

export function extractMetricForRule(rule: AlertRule, snapshot: RegimeSnapshot): number | null {
  if (rule.metricKey === "compositeScore") return snapshot.compositeScore;
  const raw = (snapshot.metrics as unknown as Record<string, unknown>)[rule.metricKey];
  return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
}

function formatMetricValue(value: number, unit: string): string {
  if (unit === "bps" || unit === "pts") return `${Math.round(value)} ${unit}`;
  if (unit === "idx") return `${value >= 0 ? "+" : ""}${value.toFixed(2)}`;
  return `${value.toFixed(2)}${unit}`;
}

export function evaluateAlertRule(
  rule: AlertRule,
  observedValue: number | null,
  nowMs = Date.now(),
): RuleEvaluationResult {
  if (!rule.enabled || observedValue == null) {
    return {
      ruleId: rule.id,
      observedValue,
      prevState: rule.currentState,
      nextState: rule.currentState,
      stateChanged: false,
      shouldNotify: false,
      reason: "none",
      message: "",
    };
  }

  const prev = rule.currentState;
  const buf = Math.abs(rule.hysteresisBuffer);
  let next: AlertState = prev;

  if (rule.comparator === "gte") {
    // Higher is worse (e.g., HY Spread >= 450 warn, >= 550 crit)
    if (observedValue >= rule.criticalThreshold) {
      next = "CRITICAL";
    } else if (prev === "CRITICAL") {
      if (observedValue < rule.warningThreshold - buf) {
        next = "OK";
      } else if (observedValue < rule.criticalThreshold - buf) {
        next = "WARNING";
      } else {
        next = "CRITICAL";
      }
    } else if (observedValue >= rule.warningThreshold) {
      next = "WARNING";
    } else if (prev === "WARNING") {
      next = observedValue < rule.warningThreshold - buf ? "OK" : "WARNING";
    } else {
      next = "OK";
    }
  } else {
    // Lower is worse ("lte", e.g., Global Real M2 YoY <= 0 warn, <= -2.5 crit)
    if (observedValue <= rule.criticalThreshold) {
      next = "CRITICAL";
    } else if (prev === "CRITICAL") {
      if (observedValue > rule.warningThreshold + buf) {
        next = "OK";
      } else if (observedValue > rule.criticalThreshold + buf) {
        next = "WARNING";
      } else {
        next = "CRITICAL";
      }
    } else if (observedValue <= rule.warningThreshold) {
      next = "WARNING";
    } else if (prev === "WARNING") {
      next = observedValue > rule.warningThreshold + buf ? "OK" : "WARNING";
    } else {
      next = "OK";
    }
  }

  const prevRank = SEVERITY_RANK[prev];
  const nextRank = SEVERITY_RANK[next];
  const stateChanged = prev !== next;

  let shouldNotify = false;
  let reason: RuleEvaluationResult["reason"] = "none";

  if (nextRank > prevRank) {
    // Immediate escalation bypasses cooldown
    shouldNotify = true;
    reason = "escalated";
  } else if (prev === "CRITICAL" && next === "OK") {
    shouldNotify = true;
    reason = "recovered";
  } else if (next === "CRITICAL") {
    const lastMs = rule.lastNotifiedAt ? Date.parse(rule.lastNotifiedAt) : 0;
    const cooldownMs = rule.cooldownHours * 3600 * 1000;
    if (!lastMs || nowMs - lastMs >= cooldownMs) {
      shouldNotify = true;
      reason = "cooldown_reminder";
    }
  }

  const formattedVal = formatMetricValue(observedValue, rule.unit);
  const thresholdVal =
    next === "CRITICAL"
      ? formatMetricValue(rule.criticalThreshold, rule.unit)
      : formatMetricValue(rule.warningThreshold, rule.unit);

  let message = "";
  if (reason === "escalated") {
    message = `[${next}] ${rule.name} reached ${formattedVal} (breached ${rule.comparator === "gte" ? ">=" : "<="} ${thresholdVal})`;
  } else if (reason === "cooldown_reminder") {
    message = `[ONGOING CRITICAL] ${rule.name} remains at ${formattedVal} (threshold ${thresholdVal})`;
  } else if (reason === "recovered") {
    message = `[RECOVERED] ${rule.name} normalized to ${formattedVal} (cleared hysteresis buffer)`;
  }

  return {
    ruleId: rule.id,
    observedValue,
    prevState: prev,
    nextState: next,
    stateChanged,
    shouldNotify,
    reason,
    message,
  };
}
