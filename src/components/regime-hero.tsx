"use client";

import { AlertTriangle, ArrowDownRight, ArrowUpRight, OctagonAlert } from "lucide-react";
import type { DashboardPayload } from "@/lib/dashboard-data";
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
// Market tape (scrollable card strip, fits one row on wide desktop)
// =============================================================================

function deltaTone(delta: number, goodWhen?: "up" | "down"): Tone {
  if (!goodWhen || delta === 0) return "neutral";
  return delta > 0 === (goodWhen === "up") ? "pos" : "neg";
}

export function MarketTape({ livePulse }: { livePulse: LivePulse }) {
  const q = livePulse.marketQuotes;
  const fx = livePulse.fxRates;
  const items: Array<{ label: string; value: string | null; delta?: number | null; goodWhen?: "up" | "down" }> = [
    { label: "S&P 500", value: q.spx.price != null ? Math.round(q.spx.price).toLocaleString("en-US") : null, delta: q.spx.changePct, goodWhen: "up" },
    { label: "VIX", value: q.vix.price?.toFixed(2) ?? null, delta: q.vix.changePct, goodWhen: "down" },
    { label: "10Y nominal", value: q.tnx10y.price != null ? `${q.tnx10y.price.toFixed(2)}%` : null, delta: q.tnx10y.changePct },
    { label: "HYG credit", value: q.hyg.price != null ? `$${q.hyg.price.toFixed(2)}` : null, delta: q.hyg.changePct, goodWhen: "up" },
    { label: "TIP real bond", value: q.tip.price != null ? `$${q.tip.price.toFixed(2)}` : null, delta: q.tip.changePct, goodWhen: "up" },
    { label: "EUR/USD", value: fx.EUR ? (1 / fx.EUR).toFixed(4) : null },
    { label: "USD/JPY", value: fx.JPY?.toFixed(2) ?? null },
    { label: "USD/CNY", value: fx.CNY?.toFixed(3) ?? null },
  ];

  return (
    <section aria-label="Live market prices" className="panel overflow-hidden">
      <div role="region" aria-label="Live quotes carousel" tabIndex={0} className="scroll-fade px-4 sm:px-5">
        <dl className="flex w-max min-w-full items-center justify-between gap-6 py-3 pr-8 xl:pr-0">
          {items.map((item) => {
            const DeltaIcon = item.delta != null && item.delta !== 0 ? (item.delta > 0 ? ArrowUpRight : ArrowDownRight) : null;
            return (
              <div key={item.label} className="shrink-0">
                <dt className="text-xs text-fg-3">{item.label}</dt>
                <dd className="mt-0.5 flex items-center gap-1.5 font-mono text-[13px] font-medium text-fg">
                  <span>{item.value ?? "—"}</span>
                  {item.delta != null && (
                    <span
                      className={`inline-flex items-center text-xs font-normal ${TEXT_CLASS[deltaTone(item.delta, item.goodWhen)]}`}
                    >
                      {DeltaIcon && <DeltaIcon aria-hidden className="h-3 w-3" strokeWidth={2} />}
                      {signed(item.delta, 2, "%")}
                    </span>
                  )}
                </dd>
              </div>
            );
          })}
        </dl>
      </div>
    </section>
  );
}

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

      <ul className="mt-6 divide-y divide-line border-t border-line">
        {regime.pillars.map((pillar) => (
          <li
            key={pillar.key}
            className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 py-3 last:pb-0 @lg:grid-cols-[minmax(0,1fr)_7.5rem_2.25rem_4.75rem]"
          >
            <div className="min-w-0">
              <p className="text-sm font-medium">
                {pillar.label}
                <span className="ml-2 font-mono text-[11px] font-normal text-fg-3">
                  {Math.round(pillar.weight * 100)}%
                </span>
              </p>
              <p className="text-[13px] leading-snug text-fg-3">{pillar.summary}</p>
            </div>
            <div className="order-last col-span-2 h-1.5 overflow-hidden rounded-full bg-line @lg:order-none @lg:col-span-1">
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
            className="text-xs font-medium text-accent transition-opacity hover:opacity-80"
          >
            Chart
          </button>
        )}
      </div>
      <p className={`mt-1.5 font-mono text-2xl font-semibold tracking-tight sm:text-[28px] ${tone ? TEXT_CLASS[tone] : ""}`}>
        {value}
      </p>
      <p className="mt-1 font-mono text-[11px] text-fg-3">{asOf ? `As of ${asOf}` : "Awaiting data"}</p>
      <dl className="mt-4 space-y-1.5 border-t border-line pt-3 text-[13px]">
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
  eriMeta,
  onOpenChart,
}: {
  regime: RegimeSnapshot | null;
  livePulse: LivePulse;
  eriMeta: DashboardPayload["charts"]["eri"]["latestMeta"];
  onOpenChart?: (chartId: string) => void;
}) {
  const m = regime?.metrics;
  const pct = (v: number | null | undefined) => (v != null ? `${v.toFixed(2)}%` : "—");
  const eriPct = (v: number | null | undefined) => signed(v != null ? v * 100 : null, 1, "%");
  const liveM2 = livePulse.liveGlobalRealM2Trillions;
  const realM2 = liveM2 ?? m?.globalRealM2Trillions;

  return (
    <section aria-label="Key readings" className="panel overflow-hidden">
      <div className="grid grid-cols-1 gap-px bg-line sm:grid-cols-2 xl:grid-cols-4">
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
          label="Earnings revision index"
          asOf={m?.eriDate}
          value={eriPct(m?.eriLatest)}
          tone={m?.eriLatest == null || m.eriLatest === 0 ? undefined : m.eriLatest > 0 ? "pos" : "neg"}
          onInspect={onOpenChart ? () => onOpenChart("chart-eri") : undefined}
          rows={[
            ["4-week average", eriPct(m?.eriMa4w)],
            ["Revised up", eriMeta?.upCompanies?.toString() ?? "—"],
            ["Revised down", eriMeta?.downCompanies?.toString() ?? "—"],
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
