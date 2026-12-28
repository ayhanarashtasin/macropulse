"use client";

import { Fragment } from "react";
import { AlertTriangle, OctagonAlert } from "lucide-react";
import { hasScoringHistory } from "@/lib/engine/regime-scorer";
import type { AlertRule, LivePulse, RegimeSnapshot, RegimeVerdict } from "@/lib/types";
import {
  ALERT_TONE,
  Button,
  getLiveMetric,
  PILLAR_TONE,
  sentenceCase,
  signed,
  Tag,
  TEXT_CLASS,
  VERDICT_TONE,
  withUnit,
  type Tone,
} from "@/components/ui";

export const VERDICT_COPY: Record<RegimeVerdict, { label: string; description: string }> = {
  FAVORABLE: {
    label: "Favorable",
    description: "Supportive credit, liquidity, and earnings backdrop for risk assets.",
  },
  MIXED: {
    label: "Constructive / Mixed",
    description: "Broadly constructive, with localized tension across valuation or policy.",
  },
  CAUTIOUS: {
    label: "Cautious",
    description: "Tightening financial conditions or slowing liquidity warrant discipline.",
  },
  UNFAVORABLE: {
    label: "Unfavorable / Stress",
    description: "Active macro stress signals across credit, liquidity, or earnings.",
  },
};

// Band edges mirror verdictFromScore() in lib/engine/regime-scorer.ts
export const SCORE_BANDS: Array<{ verdict: RegimeVerdict; from: number; to: number }> = [
  { verdict: "UNFAVORABLE", from: 0, to: 30 },
  { verdict: "CAUTIOUS", from: 30, to: 50 },
  { verdict: "MIXED", from: 50, to: 75 },
  { verdict: "FAVORABLE", from: 75, to: 100 },
];

export const FILL_CLASS: Record<Tone, string> = {
  pos: "bg-pos",
  warn: "bg-warn",
  neg: "bg-neg",
  accent: "bg-accent",
  neutral: "bg-fg-3",
};

// =============================================================================
// Active alerts
// =============================================================================

export function ActiveAlerts({
  alertRules,
  regime,
  onOpenAlerts,
}: {
  alertRules: AlertRule[];
  regime: RegimeSnapshot | null;
  onOpenAlerts: () => void;
}) {
  const active = alertRules
    .filter((r) => r.enabled && r.currentState !== "OK")
    .sort((a, b) => Number(b.currentState === "CRITICAL") - Number(a.currentState === "CRITICAL"));
  if (active.length === 0) return null;

  return (
    <section
      aria-label="Active alerts"
      className="panel flex flex-col gap-3 px-4 py-3 sm:px-5 md:flex-row md:items-center md:justify-between"
    >
      <ul className="flex flex-col gap-x-8 gap-y-2 md:flex-row md:flex-wrap">
        {active.map((rule) => {
          const critical = rule.currentState === "CRITICAL";
          const Icon = critical ? OctagonAlert : AlertTriangle;
          const threshold = critical ? rule.criticalThreshold : rule.warningThreshold;
          return (
            <li key={rule.id} className="flex items-start gap-2.5 text-sm">
              <Icon
                aria-hidden
                className={`mt-0.5 h-4 w-4 shrink-0 ${TEXT_CLASS[ALERT_TONE[rule.currentState]]}`}
                strokeWidth={2}
              />
              <span>
                <span className={`font-medium ${TEXT_CLASS[ALERT_TONE[rule.currentState]]}`}>
                  {sentenceCase(rule.currentState)}:
                </span>{" "}
                {rule.name}{" "}
                <span className="font-mono text-xs text-fg-3">
                  {withUnit(getLiveMetric(regime, rule.metricKey), rule.unit)}, limit {withUnit(threshold, rule.unit)}
                </span>
              </span>
            </li>
          );
        })}
      </ul>
      <Button onClick={onOpenAlerts} className="self-start md:self-auto">
        Review alerts
      </Button>
    </section>
  );
}

// =============================================================================
// Composite regime
// =============================================================================

function ScoreScale({ score, verdict }: { score: number; verdict: RegimeVerdict }) {
  return (
    <div className="mt-6" aria-hidden>
      <div className="relative">
        <div className="flex gap-1">
          {SCORE_BANDS.map((band) => (
            <div
              key={band.verdict}
              style={{ width: `${band.to - band.from}%` }}
              className={`h-2.5 rounded-sm ${
                band.verdict === verdict ? FILL_CLASS[VERDICT_TONE[verdict]] : "bg-line"
              }`}
            />
          ))}
        </div>
        <div
          className="absolute -top-1 h-[18px] w-1.5 -translate-x-1/2 rounded-full bg-fg ring-2 ring-surface"
          style={{ left: `${score}%` }}
        />
      </div>
      <div className="mt-2.5 flex gap-1 text-[11px] sm:text-xs">
        {SCORE_BANDS.map((band) => (
          <div
            key={band.verdict}
            style={{ width: `${band.to - band.from}%` }}
            className={band.verdict === verdict ? "min-w-0 font-medium text-fg" : "min-w-0 text-fg-3"}
          >
            <div className="truncate">{sentenceCase(band.verdict)}</div>
            <div className="font-mono font-normal text-fg-3">
              {band.from}–{band.to === 100 ? 100 : band.to - 1}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function ScoreHistory({ regime }: { regime: RegimeSnapshot }) {
  const { history, historicalWeight, corePceYoY } = regime.metrics;
  if (!history || historicalWeight == null) {
    return <p className="mt-5 text-[13px] text-fg-2">The next score refresh will show the history used for each input.</p>;
  }
  const coverage = Number((historicalWeight * 100).toFixed(2));
  const inputs = [
    ["High-yield spread", history.hySpread],
    ["10Y real yield", history.realYield10y],
    ["Real M2 · 1 year", history.realM2YoY],
    ["Real M2 · 3 months", history.realM2Ann3m],
    ["S&P 500 revisions", history.earningsRevisions],
    [corePceYoY != null ? "Core PCE gap" : "CPI gap", history.inflationGap],
    ["Real Fed rate", history.realPolicyRate],
  ] as const;
  return (
    <details className="mt-4 text-[13px] text-fg-2">
      <summary className="cursor-pointer select-none rounded-sm leading-relaxed">
        <span className="font-medium text-fg">{coverage}% of the score uses historical ranks</span>{" "}
        <span className="ml-1 whitespace-nowrap text-accent">View inputs</span>
      </summary>
      <div className="panel-inset mt-3 space-y-3 p-3">
        <p>Each rank compares the latest reading with its history since 1997 or the first available date. A score of 50 is typical.</p>
        <p className="font-mono text-xs leading-5 text-fg" aria-label="Weighted score before any credit cap">
          {regime.pillars.map((p) => `${p.score} × ${Math.round(p.weight * 100)}%`).join(" + ")}
          {" = "}{Number(regime.pillars.reduce((sum, p) => sum + p.score * p.weight, 0).toFixed(2))}
          {regime.metrics.circuitBreakerActive ? " before the credit cap" : " before rounding"}
        </p>
        <dl className="divide-y divide-line">
          {inputs.map(([label, h]) => (
            <div key={label} className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 py-2">
              <dt className="font-medium text-fg">{label}</dt>
              <dd className={hasScoringHistory(h) ? "text-fg-2" : "text-warn"}>
                {h?.count ? `${h.count.toLocaleString("en-US")} ${h.count === 1 ? "reading" : "readings"} · ` : ""}
                {hasScoringHistory(h) ? "Ranked" : h ? "Fixed scale" : "No data"}
              </dd>
              {h && <dd className="w-full font-mono text-xs text-fg-3">{h.from}{h.through && h.through !== h.from ? ` – ${h.through}` : ""}</dd>}
            </div>
          ))}
        </dl>
        <p>Ranking requires ten years of comparable data across at least 120 months. Shorter series use fixed thresholds.</p>
        <p>The real yield before 2003 uses the Treasury yield minus CPI inflation. Rapid rate or credit moves can reduce the score.</p>
      </div>
    </details>
  );
}

export function RegimePanel({ regime }: { regime: RegimeSnapshot | null }) {
  if (!regime) {
    return (
      <section className="panel p-5 sm:p-6">
        <h2 className="text-base font-semibold">Macro regime</h2>
        <p className="mt-2 text-sm text-fg-2">The regime score appears once the first data sync completes.</p>
      </section>
    );
  }

  const copy = VERDICT_COPY[regime.verdict];
  const m = regime.metrics;

  return (
    <section className="@container panel flex flex-col p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-medium text-fg-2">Composite macro regime</h2>
        <Tag tone={VERDICT_TONE[regime.verdict]}>{copy.label}</Tag>
      </div>

      <div className="mt-3 flex flex-wrap items-end gap-x-5 gap-y-2">
        <p className="font-mono text-5xl font-semibold leading-none tracking-tight sm:text-6xl">
          {regime.compositeScore}
          <span className="ml-1.5 text-base font-normal tracking-normal text-fg-3">/100</span>
        </p>
        <p className="min-w-0 flex-1 basis-52 text-sm leading-relaxed text-fg-2">{copy.description}</p>
      </div>

      <ScoreScale score={regime.compositeScore} verdict={regime.verdict} />

      {m.circuitBreakerActive && m.circuitBreakerReason && (
        <p className="mt-5 rounded-lg bg-neg-soft px-3.5 py-2.5 text-sm text-neg">
          Circuit breaker engaged: {m.circuitBreakerReason}
        </p>
      )}

      <ScoreHistory regime={regime} />

      <ul className="mt-4 divide-y divide-line border-t border-line">
        {regime.pillars.map((pillar) => (
          <li
            key={pillar.key}
            className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 py-3 last:pb-0 @lg:grid-cols-[minmax(0,1fr)_7.5rem_2.25rem_4.75rem] @lg:gap-y-1.5"
          >
            <p className="min-w-0 text-sm font-medium">
              {pillar.label}
              <span className="ml-2 font-mono text-[11px] font-normal text-fg-3">
                {Math.round(pillar.weight * 100)}%
              </span>
            </p>
            <div className="order-last col-span-full h-1.5 overflow-hidden rounded-full bg-line @lg:order-none @lg:col-span-1">
              <div
                className={`h-full rounded-full ${FILL_CLASS[PILLAR_TONE[pillar.status]]}`}
                style={{ width: `${pillar.score}%` }}
              />
            </div>
            <div className="flex items-center gap-2.5 @lg:contents">
              <span className="font-mono text-right text-sm font-semibold">{pillar.score}</span>
              <span className="flex justify-end">
                <Tag tone={PILLAR_TONE[pillar.status]}>{sentenceCase(pillar.status)}</Tag>
              </span>
            </div>
            <div className="col-span-full space-y-1 text-pretty text-[13px] leading-snug text-fg-3">
              {(pillar.history?.length ? pillar.history : [pillar.summary]).map((line) => (
                <p key={line}>{line}</p>
              ))}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

// =============================================================================
// Key readings
// =============================================================================

function Reading({
  label,
  asOf,
  value,
  tone,
  rows,
  onInspect,
}: {
  label: string;
  asOf: string | null | undefined;
  value: string;
  tone?: Tone;
  rows: Array<[string, string]>;
  onInspect?: () => void;
}) {
  return (
    <div className="flex flex-col bg-surface p-4 sm:p-5">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-[13px] font-medium text-fg-2">{label}</h3>
        {onInspect && (
          <button
            type="button"
            onClick={onInspect}
            className="control -my-3 -mr-2 inline-flex items-center px-2 text-xs font-medium text-accent transition-opacity hover:opacity-80"
          >
            Chart
          </button>
        )}
      </div>
      <p className={`mt-1.5 font-mono text-2xl font-semibold tracking-tight sm:text-[28px] ${tone ? TEXT_CLASS[tone] : ""}`}>
        {value}
      </p>
      <p className="mt-1 mb-4 font-mono text-[11px] text-fg-3">
        {asOf
          ? `As of ${asOf}`.split(" · ").map((part, i, parts) => (
              <Fragment key={part}>
                {i > 0 && " "}
                <span className="whitespace-nowrap">{i < parts.length - 1 ? `${part} ·` : part}</span>
              </Fragment>
            ))
          : "Awaiting data"}
      </p>
      <dl className="mt-auto space-y-1.5 border-t border-line pt-3 text-[13px]">
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-3">
            <dt className="text-fg-3">{k}</dt>
            <dd className="font-mono text-xs font-medium text-fg sm:text-[13px]">{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function KeyReadings({
  regime,
  livePulse,
  onOpenChart,
}: {
  regime: RegimeSnapshot | null;
  livePulse: LivePulse;
  onOpenChart?: (chartId: string) => void;
}) {
  const m = regime?.metrics;
  const pct = (v: number | null | undefined) => (v != null ? `${v.toFixed(2)}%` : "—");
  const liveM2 = livePulse.liveGlobalRealM2Trillions;
  const realM2 = liveM2 ?? m?.globalRealM2Trillions;

  return (
    <section aria-label="Key readings" className="panel overflow-hidden">
      <div className="grid grid-cols-1 gap-px bg-line md:grid-cols-3">
        <Reading
          label="10-year real yield"
          asOf={m?.realYield10yDate}
          value={pct(m?.realYield10y)}
          onInspect={onOpenChart ? () => onOpenChart("chart-real-yield") : undefined}
          rows={[
            ["20-day change", signed(m?.realYield10yDelta20dBps, 0, " bps")],
            ["High-yield spread", m?.hySpreadBps != null ? `${m.hySpreadBps} bps` : "—"],
            ["Spread 20D change", signed(m?.hySpreadDelta20dBps, 0, " bps")],
          ]}
        />
        <Reading
          label="CPI inflation, YoY"
          asOf={m?.cpiDate?.slice(0, 7)}
          value={pct(m?.cpiYoY)}
          onInspect={onOpenChart ? () => onOpenChart("chart-inflation") : undefined}
          rows={[
            ["Core PCE", pct(m?.corePceYoY)],
            ["Fed funds rate", pct(m?.fedFundsRate)],
            ["Real policy rate", signed(m?.realPolicyRate, 2, "%")],
          ]}
        />
        <Reading
          label="Global real M2"
          asOf={
            liveM2 != null && livePulse.fxRates.date
              ? `FX ${livePulse.fxRates.date} · M2 ${m?.globalM2Date?.slice(0, 7) ?? ""}`.trim()
              : m?.globalM2Date?.slice(0, 7)
          }
          value={realM2 != null ? `$${realM2.toFixed(2)}T` : "—"}
          onInspect={onOpenChart ? () => onOpenChart("chart-m2") : undefined}
          rows={[
            ["Monthly snapshot", m?.globalRealM2Trillions != null ? `$${m.globalRealM2Trillions.toFixed(2)}T` : "—"],
            ["Year over year", signed(m?.globalRealM2YoY, 1, "%")],
            ["3-month annualized", signed(m?.globalRealM2Ann3m, 1, "%")],
          ]}
        />
      </div>
    </section>
  );
}
