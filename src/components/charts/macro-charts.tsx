"use client";

import { useId, useMemo, useState } from "react";
import type * as echarts from "echarts";
import { Upload } from "lucide-react";
import type { DashboardPayload } from "@/lib/dashboard-data";
import { EChartCanvas, useCompactChartWidth } from "@/components/charts/echart-canvas";
import { Button, SegmentedToggle, signed, ToggleButton } from "@/components/ui";
import { EarningsImport, SectorCoverage } from "@/components/charts/earnings-details";
import archive from "@/lib/forecast-archive.json";

type ThemeName = "dark" | "light";

// Canvas cannot read CSS variables, so these mirror the tokens in globals.css.
const CHART_THEMES = {
  dark: {
    text: "#f1f5f9",
    muted: "#8c99ad",
    grid: "#1f2631",
    surface: "#12161d",
    tooltipBg: "#1a1f29",
    tooltipBorder: "#374151",
    blue: "#6ea8fe",
    orange: "#f09b5e",
    violet: "#b69af5",
    teal: "#38bcae",
    bar: "#4d596b",
    pos: "#4ade80",
    warn: "#f0b44c",
    neg: "#f87171",
    stress: "rgba(248, 113, 113, 0.10)",
    slider: "rgba(110, 168, 254, 0.14)",
  },
  light: {
    text: "#0f172a",
    muted: "#596577",
    grid: "#e5e9f0",
    surface: "#ffffff",
    tooltipBg: "#ffffff",
    tooltipBorder: "#c2cad6",
    blue: "#1d4ed8",
    orange: "#c2571a",
    violet: "#6d28d9",
    teal: "#0f766e",
    bar: "#b1bac7",
    pos: "#047857",
    warn: "#925800",
    neg: "#b91c1c",
    stress: "rgba(185, 28, 28, 0.07)",
    slider: "rgba(29, 78, 216, 0.10)",
  },
} as const;

type ChartTheme = (typeof CHART_THEMES)[ThemeName];

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function formatDate(iso: string, withDay = false): string {
  const month = MONTHS[Number(iso.slice(5, 7)) - 1] ?? "";
  return withDay ? `${Number(iso.slice(8, 10))} ${month}` : `${month} ${iso.slice(0, 4)}`;
}

function tooltipBase(t: ChartTheme) {
  return {
    trigger: "axis" as const,
    confine: true,
    backgroundColor: t.tooltipBg,
    borderColor: t.tooltipBorder,
    textStyle: { color: t.text, fontSize: 12 },
    axisPointer: { type: "line" as const, lineStyle: { color: t.muted, width: 1 } },
  };
}

// Tapping a label hides or shows its line. Phones get rows of two taller labels, so none is cut off or hard to tap.
function legendBase(t: ChartTheme, compact: boolean, names: string[] = []) {
  const base = { top: 0, left: 0, right: 0, icon: "roundRect", itemWidth: 14, itemHeight: 3 };
  if (compact) {
    return {
      ...base,
      type: "plain" as const,
      padding: [0, 5],
      itemGap: 10,
      textStyle: { color: t.text, fontSize: 12, lineHeight: 24 },
      data: names.length > 2 ? [...names.slice(0, 2), "\n", ...names.slice(2)] : undefined,
    };
  }
  return {
    ...base,
    type: "scroll" as const,
    itemGap: 16,
    textStyle: { color: t.text, fontSize: 12 },
    pageTextStyle: { color: t.muted },
    pageIconColor: t.text,
    pageIconInactiveColor: t.muted,
  };
}

function zoomBase(t: ChartTheme, compact: boolean): echarts.DataZoomComponentOption[] {
  return [
    // Never hijack page scroll; hold Ctrl to wheel-zoom. EChartCanvas does the other half of this.
    {
      type: "inside",
      start: 0,
      end: 100,
      zoomOnMouseWheel: "ctrl",
      moveOnMouseWheel: false,
      preventDefaultMouseMove: false,
    },
    {
      type: "slider",
      height: compact ? 14 : 16,
      bottom: 4,
      showDetail: false,
      brushSelect: false,
      borderColor: t.grid,
      backgroundColor: "transparent",
      fillerColor: t.slider,
      dataBackground: { lineStyle: { color: t.muted, opacity: 0.4 }, areaStyle: { opacity: 0 } },
      selectedDataBackground: { lineStyle: { color: t.muted }, areaStyle: { opacity: 0 } },
      handleStyle: { color: t.surface, borderColor: t.muted },
      moveHandleSize: 0,
    },
  ];
}

function dateAxis(t: ChartTheme, dates: string[], opts: { daily?: boolean; gap?: boolean; compact?: boolean } = {}) {
  const spanDays = dates.length > 1 ? (Date.parse(dates[dates.length - 1]) - Date.parse(dates[0])) / 86_400_000 : 0;
  const showDay = Boolean(opts.daily) && spanDays < 300;
  return {
    type: "category" as const,
    data: dates,
    boundaryGap: opts.gap ?? false,
    axisLine: { onZero: false, lineStyle: { color: t.grid } },
    axisTick: { show: false },
    axisLabel: {
      color: t.muted,
      fontSize: opts.compact ? 11 : 12,
      hideOverlap: true,
      margin: 10,
      formatter: (v: string) =>
        opts.compact && !showDay ? `${MONTHS[Number(v.slice(5, 7)) - 1]} '${v.slice(2, 4)}` : formatDate(v, showDay),
    },
    axisPointer: { label: { show: false } },
  };
}

function axisName(t: ChartTheme, side: "left" | "right", color: string = t.muted, compact = false) {
  return {
    nameGap: 10,
    nameTextStyle: {
      color,
      fontSize: compact ? 11 : 12,
      align: side,
      padding: side === "left" ? [0, 0, 0, compact ? -34 : -40] : [0, compact ? -34 : -40, 0, 0],
    },
  };
}

function refLabel(
  t: ChartTheme,
  text: string,
  color: string,
  position: "insideStartTop" | "insideStartBottom" | "insideEndBottom",
) {
  return {
    formatter: text,
    color,
    opacity: 1,
    fontSize: 11,
    position,
    backgroundColor: t.surface,
    padding: [1, 4],
    borderRadius: 3,
  };
}

function ChartCard({
  id,
  title,
  subtitle,
  latest,
  controls,
  source,
  asOf,
  isEmpty,
  emptyText = "No data for this time range yet.",
  children,
}: {
  id: string;
  title: string;
  subtitle: string;
  latest: Array<{ label: string; value: string }>;
  controls: React.ReactNode;
  source: React.ReactNode;
  asOf: string | null;
  isEmpty: boolean;
  emptyText?: string;
  children: React.ReactNode;
}) {
  return (
    <section id={id} className="panel flex min-w-0 flex-col p-4 sm:p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-semibold tracking-tight">{title}</h3>
          <p className="mt-0.5 text-[13px] text-fg-3">{subtitle}</p>
        </div>
        <dl className="flex flex-wrap gap-x-5 gap-y-2 border-t border-line pt-2.5 sm:border-t-0 sm:pt-0 sm:text-right">
          {latest.map((item) => (
            <div key={item.label}>
              <dt className="text-xs text-fg-3">{item.label}</dt>
              <dd className="font-mono text-sm font-semibold sm:text-base">{item.value}</dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">{controls}</div>
      <div className="mt-4">
        {isEmpty ? (
          <p className="flex h-[270px] items-center justify-center text-balance text-center text-sm text-fg-3 sm:h-[320px]">
            {emptyText}
          </p>
        ) : (
          children
        )}
      </div>
      <p className="mt-auto pt-3 text-xs leading-relaxed text-fg-3">
        {source}
        {asOf && (
          <>
            {" · "}
            <span className="whitespace-nowrap font-mono">Latest {asOf}</span>
          </>
        )}
      </p>
    </section>
  );
}

// =============================================================================
// CHART 1: 10-Year Real Yield overlaid with High-Yield Credit Spread
// =============================================================================
export function RealYieldHyChart({
  data,
  archiveUrl,
  theme,
}: {
  data: DashboardPayload["charts"]["realYieldVsHy"];
  archiveUrl: string | null;
  theme: ThemeName;
}) {
  const [showStressBand, setShowStressBand] = useState(true);
  const [showBaaSpread, setShowBaaSpread] = useState(true);
  const { compact, handleWidth } = useCompactChartWidth();
  const t = CHART_THEMES[theme];
  const firstHy = data.find((d) => d.hySpreadBps != null);
  const latestHy = data.findLast((d) => d.hySpreadBps != null);
  const latestYield = data.findLast((d) => d.realYield10y != null);
  const hasPre2003 = useMemo(() => data.some((d) => d.estRealYield10y != null), [data]);
  const hasPre2023 = useMemo(() => data.some((d) => d.date < "2023-12-01" && d.baaSpreadBps != null), [data]);

  const option = useMemo<echarts.EChartsOption>(() => {
    const series: echarts.SeriesOption[] = [
      {
        name: "10Y real yield",
        type: "line",
        yAxisIndex: 0,
        data: data.map((d) => d.realYield10y),
        showSymbol: false,
        connectNulls: true,
        lineStyle: { width: 2, color: t.blue },
        itemStyle: { color: t.blue },
        tooltip: { valueFormatter: (v) => (typeof v === "number" ? `${v.toFixed(2)}%` : "—") },
        markLine: showStressBand
          ? {
              silent: true,
              symbol: "none",
              lineStyle: { color: t.blue, type: "dashed", width: 1, opacity: 0.7 },
              label: refLabel(t, compact ? "2.25% watch" : "Yield watch 2.25%", t.blue, "insideStartBottom"),
              data: [{ yAxis: 2.25 }],
            }
          : undefined,
      },
    ];

    if (hasPre2003) {
      series.push({
        name: compact ? "Est. pre-2003" : "Est. real yield (pre-2003)",
        type: "line",
        yAxisIndex: 0,
        data: data.map((d) => d.estRealYield10y),
        showSymbol: false,
        connectNulls: false,
        lineStyle: { width: 1.6, color: t.blue, type: "dashed", opacity: 0.8 },
        itemStyle: { color: t.blue },
        tooltip: { valueFormatter: (v) => (typeof v === "number" ? `${v.toFixed(2)}% (DGS10 − CPI)` : "—") },
      });
    }

    series.push({
      name: compact ? "HY OAS" : "High-yield credit spread",
      type: "line",
      yAxisIndex: 1,
      data: data.map((d) => d.hySpreadBps),
      showSymbol: false,
      connectNulls: true,
      lineStyle: { width: 2, color: t.orange },
      itemStyle: { color: t.orange },
      tooltip: { valueFormatter: (v) => (typeof v === "number" ? `${v} bps` : "—") },
      markArea: showStressBand
        ? {
            silent: true,
            itemStyle: { color: t.stress },
            label: { color: t.neg, fontSize: 11, position: "insideTopLeft" },
            data: [[{ name: compact ? ">500 bps" : "Stress >500 bps", yAxis: 500 }, {}]],
          }
        : undefined,
    });

    if (showBaaSpread && hasPre2023) {
      series.push({
        name: compact ? "Baa (1997+)" : "Moody's Baa spread (1997+)",
        type: "line",
        yAxisIndex: 1,
        data: data.map((d) => d.baaSpreadBps),
        showSymbol: false,
        connectNulls: true,
        lineStyle: { width: 1.5, color: t.violet, opacity: 0.88 },
        itemStyle: { color: t.violet },
        tooltip: { valueFormatter: (v) => (typeof v === "number" ? `${v} bps (IG/Baa)` : "—") },
      });
    }

    return {
      animationDuration: 300,
      grid: { left: compact ? 40 : 46, right: compact ? 40 : 46, top: compact ? 84 : 58, bottom: 52 },
      tooltip: tooltipBase(t),
      legend: legendBase(t, compact, series.map((s) => String(s.name))),
      dataZoom: zoomBase(t, compact),
      xAxis: dateAxis(t, data.map((d) => d.date), { daily: true, compact }),
      yAxis: [
        {
          type: "value",
          name: compact ? "Real %" : "Real yield",
          ...axisName(t, "left", t.blue, compact),
          axisLabel: { color: t.muted, fontSize: compact ? 11 : 12, formatter: "{value}%" },
          splitLine: { lineStyle: { color: t.grid } },
        },
        {
          type: "value",
          name: compact ? "OAS" : "Spread, bps",
          ...axisName(t, "right", t.orange, compact),
          axisLabel: { color: t.muted, fontSize: compact ? 11 : 12 },
          splitLine: { show: false },
          min: (v) => Math.max(0, Math.floor((v.min - 40) / 50) * 50),
          max: (v) => Math.max(600, Math.ceil((v.max + 40) / 50) * 50),
        },
      ],
      series,
    };
  }, [compact, data, hasPre2003, hasPre2023, showBaaSpread, showStressBand, t]);

  const yieldText = latestYield?.realYield10y != null ? `${latestYield.realYield10y.toFixed(2)}%` : "—";
  const spreadText = latestHy ? `${latestHy.hySpreadBps} bps` : "—";

  return (
    <ChartCard
      id="chart-real-yield"
      title="Real yield and credit spread"
      subtitle="Discount-rate pressure against corporate credit stress"
      latest={[
        { label: "Real yield", value: yieldText },
        { label: "HY spread", value: spreadText },
      ]}
      controls={
        <>
          <ToggleButton pressed={showStressBand} onToggle={() => setShowStressBand((v) => !v)}>
            Stress levels
          </ToggleButton>
          {hasPre2023 && (
            <ToggleButton pressed={showBaaSpread} onToggle={() => setShowBaaSpread((v) => !v)}>
              Baa spread (1997+)
            </ToggleButton>
          )}
        </>
      }
      source={
        <>
          <a
            className="underline underline-offset-2 hover:text-fg"
            href="https://fred.stlouisfed.org/series/BAMLH0A0HYM2"
            target="_blank"
            rel="noreferrer"
          >
            ICE BofA US HY OAS via FRED (BAMLH0A0HYM2)
          </a>
          {archiveUrl && (
            <>
              {" · "}
              <a className="whitespace-nowrap underline underline-offset-2 hover:text-fg" href={archiveUrl} target="_blank" rel="noreferrer">
                2025 archive
              </a>
            </>
          )}
          {firstHy && latestHy ? ` · ${firstHy.date} to ${latestHy.date}` : " · No HY readings in this range"}
          <br />
          Real yield · FRED DFII10
          {latestYield && ` through ${latestYield.date}`}
          {hasPre2003 && " · Pre-2003 estimate from DGS10 − CPI"}
          {showBaaSpread && hasPre2023 && " · Moody’s Baa spread (BAA10Y)"}
        </>
      }
      asOf={null}
      isEmpty={data.length === 0}
    >
      <EChartCanvas
        option={option}
        onWidthChange={handleWidth}
        heightClassName="h-[296px] sm:h-[320px]"
        label={`Line chart of the 10-year real yield and credit spreads. Latest: ${yieldText} real yield, ${spreadText} HY spread.`}
      />
    </ChartCard>
  );
}

// =============================================================================
// CHART 2: Inflation vs. Federal Reserve Rates
// =============================================================================
export function InflationFedChart({
  data,
  theme,
}: {
  data: DashboardPayload["charts"]["inflationVsFed"];
  theme: ThemeName;
}) {
  const [mode, setMode] = useState<"rates" | "real_policy">("rates");
  const { compact, handleWidth } = useCompactChartWidth();
  const t = CHART_THEMES[theme];
  const latest = data[data.length - 1];

  const option = useMemo<echarts.EChartsOption>(() => {
    const dates = data.map((d) => d.date);
    const pctTooltip = { valueFormatter: (v: unknown) => (typeof v === "number" ? `${v.toFixed(2)}%` : "—") };

    if (mode === "real_policy") {
      return {
        animationDuration: 300,
        grid: { left: compact ? 40 : 46, right: 14, top: 34, bottom: 52 },
        tooltip: { ...tooltipBase(t), ...pctTooltip },
        dataZoom: zoomBase(t, compact),
        xAxis: dateAxis(t, dates, { gap: true, compact }),
        yAxis: {
          type: "value",
          name: compact ? "Real Fed %" : "Fed funds minus core PCE",
          ...axisName(t, "left", t.muted, compact),
          axisLabel: { color: t.muted, fontSize: compact ? 11 : 12, formatter: "{value}%" },
          splitLine: { lineStyle: { color: t.grid } },
        },
        series: [
          {
            name: "Real policy rate",
            type: "bar",
            data: data.map(({ realPolicyRate: v }) => ({
              value: v,
              itemStyle: { color: v == null ? "transparent" : v >= 2.5 ? t.neg : v >= 0 ? t.warn : t.pos },
            })),
            markLine: {
              silent: true,
              symbol: "none",
              label: { show: false },
              lineStyle: { color: t.muted, type: "solid", width: 1 },
              data: [{ yAxis: 0 }],
            },
          },
        ],
      };
    }

    const line = (name: string, values: Array<number | null>, color: string, extra: object = {}) => ({
      name,
      type: "line" as const,
      data: values,
      showSymbol: false,
      connectNulls: true,
      lineStyle: { width: 2, color },
      itemStyle: { color },
      ...extra,
    });

    const series: echarts.SeriesOption[] = [
      line("Fed funds", data.map((d) => d.fedFunds), t.blue, { step: "end" }),
      line("CPI", data.map((d) => d.cpiYoY), t.orange),
      line("Core PCE", data.map((d) => d.corePceYoY), t.violet, {
        lineStyle: { width: 2, color: t.violet, type: "dashed" },
        markLine: {
          silent: true,
          symbol: "none",
          lineStyle: { color: t.muted, type: "dashed", width: 1 },
          label: refLabel(t, "2% target", t.muted, "insideEndBottom"),
          data: [{ yAxis: 2.0 }],
        },
      }),
      line("10Y breakeven", data.map((d) => d.breakeven10y), t.teal, {
        lineStyle: { width: 1.6, color: t.teal },
      }),
    ];

    return {
      animationDuration: 300,
      grid: { left: compact ? 40 : 46, right: 14, top: compact ? 84 : 58, bottom: 52 },
      tooltip: { ...tooltipBase(t), ...pctTooltip },
      legend: legendBase(t, compact, series.map((s) => String(s.name))),
      dataZoom: zoomBase(t, compact),
      xAxis: dateAxis(t, dates, { compact }),
      yAxis: {
        type: "value",
        name: compact ? "Rate / YoY" : "Rate or YoY change",
        ...axisName(t, "left", t.muted, compact),
        axisLabel: { color: t.muted, fontSize: compact ? 11 : 12, formatter: "{value}%" },
        splitLine: { lineStyle: { color: t.grid } },
      },
      series,
    };
  }, [compact, data, mode, t]);

  const fedText = latest?.fedFunds != null ? `${latest.fedFunds.toFixed(2)}%` : "—";
  const realText = signed(latest?.realPolicyRate, 2, "%");

  return (
    <ChartCard
      id="chart-inflation"
      title="Inflation and Fed policy"
      subtitle="Inflation measures against the effective Fed funds rate"
      latest={[
        { label: "Fed funds", value: fedText },
        { label: "Real policy rate", value: realText },
      ]}
      controls={
        <SegmentedToggle
          label="Inflation chart view"
          value={mode}
          onChange={setMode}
          options={[
            { id: "rates", label: "Rates" },
            { id: "real_policy", label: "Real policy gap" },
          ]}
        />
      }
      source="FRED DFF, CPIAUCSL, PCEPILFE, T10YIE"
      asOf={latest ? formatDate(latest.date) : null}
      isEmpty={data.length === 0}
    >
      <EChartCanvas
        option={option}
        onWidthChange={handleWidth}
        heightClassName="h-[296px] sm:h-[320px]"
        label={
          mode === "rates"
            ? `Line chart of inflation measures and the Fed funds rate. Latest Fed funds: ${fedText}.`
            : `Bar chart of the real policy rate, Fed funds minus core PCE. Latest: ${realText}.`
        }
      />
    </ChartCard>
  );
}

// =============================================================================
// CHART 3: S&P 500 earnings revisions by sector
// =============================================================================

// Full sector names do not fit beside the bars on phones
const SHORT_SECTOR_NAMES: Record<string, string> = {
  "Communication Services": "Comm. Services",
  "Consumer Discretionary": "Consumer Disc.",
  "Information Technology": "Technology",
};

// Open Source Asset Pricing, CC BY 4.0. This archive describes forecast activity, not the scored ERI.
const archiveLatest = archive[archive.length - 1];
const activityShare = (month: typeof archiveLatest) => Number((100 * month.changed / month.total).toFixed(1));

export function EriChart({
  data,
  theme,
  onImported,
}: {
  data: DashboardPayload["charts"]["eri"];
  theme: ThemeName;
  onImported: () => void;
}) {
  const [view, setView] = useState<"sectors" | "history" | "archive">("sectors");
  const [showImport, setShowImport] = useState(false);
  const importId = useId();
  const { compact, handleWidth } = useCompactChartWidth();
  const t = CHART_THEMES[theme];
  const meta = data.latestMeta;
  const latest = data.history.at(-1);
  const showSectors = view === "sectors";
  const showArchive = view === "archive";
  const hasData = showArchive || (showSectors ? !!meta?.sectors?.length : !!latest);
  const unavailable = (meta?.universeSize ?? 0) - (meta?.basketSize ?? 0);

  const option = useMemo<echarts.EChartsOption>(() => {
    const sectors = meta?.sectors ?? [];
    if (showArchive) {
      return {
        animationDuration: 300,
        grid: { left: 42, right: 18, top: 16, bottom: 54 },
        tooltip: {
          ...tooltipBase(t),
          formatter: (params: unknown) => {
            const point = (Array.isArray(params) ? params[0] : params) as { dataIndex?: number };
            const m = archive[point?.dataIndex ?? 0];
            return `<b>${formatDate(m.date)}</b><br/>${activityShare(m)}% changed<br/>${m.changed.toLocaleString("en-US")} of ${m.total.toLocaleString("en-US")} stocks`;
          },
        },
        xAxis: dateAxis(t, archive.map((m) => m.date), { compact }),
        yAxis: {
          type: "value", min: 0, max: 100,
          axisLabel: { color: t.muted, formatter: "{value}%" },
          splitLine: { lineStyle: { color: t.grid } },
        },
        dataZoom: zoomBase(t, compact),
        series: [{
          type: "line", name: "Forecasts changed", showSymbol: false,
          data: archive.map(activityShare),
          itemStyle: { color: t.violet }, lineStyle: { width: 1.6, color: t.violet },
          areaStyle: { color: t.violet, opacity: 0.08 },
        }],
      };
    }

    if (showSectors) {
      const ordered = [...sectors].reverse();
      const widest = Math.max(...ordered.map((s) => Math.abs(s.eri * 100)));
      const limit = Math.min(100, Math.max(20, Math.ceil(widest / 20) * 20));
      const fontSize = compact ? 11 : 12;
      return {
        animationDuration: 300,
        grid: { left: compact ? 100 : 158, right: compact ? 42 : 50, top: 4, bottom: 28 },
        tooltip: {
          ...tooltipBase(t),
          axisPointer: { type: "shadow" },
          formatter: (params: unknown) => {
            const arr = Array.isArray(params) ? params : [params];
            const s = ordered[(arr[0] as { dataIndex?: number })?.dataIndex ?? 0];
            if (!s) return "";
            return `
              <div style="font-weight:600;margin-bottom:4px">${s.sector}</div>
              <div>Net <b>${signed(s.eri * 100, 1, "%")}</b> · ${s.total}${s.symbols ? " of " + (s.total + s.symbols.unavailable.length) : ""} covered</div>
              ${s.symbols?.unavailable.length ? `<div>Unavailable · ${s.symbols.unavailable.join(", ")}</div>` : ""}
              <div>Companies: ${s.upCompanies} up, ${s.downCompanies} down, ${s.flatCompanies} flat</div>
              <div>Analyst revisions: ${s.totalUpRevs} up, ${s.totalDownRevs} down</div>
            `;
          },
        },
        xAxis: {
          type: "value",
          min: -limit,
          max: limit,
          interval: limit / 2,
          axisLabel: {
            color: t.muted,
            fontSize,
            // Five labels run into each other on a small phone, so only the ends and zero are named there
            formatter: (v: number) => (compact && v !== 0 && Math.abs(v) < limit ? "" : signed(v, 0, "%")),
          },
          splitLine: { lineStyle: { color: t.grid } },
        },
        yAxis: [
          {
            type: "category",
            data: ordered.map((s) => (compact ? (SHORT_SECTOR_NAMES[s.sector] ?? s.sector) : s.sector)),
            axisLine: { show: false },
            axisTick: { show: false },
            axisLabel: { color: t.text, fontSize, interval: 0 },
          },
          // Values in one column on the right, so a long bar can never run into its number
          {
            type: "category",
            position: "right",
            data: ordered.map((s) => signed(s.eri * 100, 0, "%")),
            axisLine: { show: false },
            axisTick: { show: false },
            axisLabel: { color: t.text, fontSize, interval: 0, align: "right", margin: compact ? 40 : 46 },
          },
        ],
        series: [
          {
            name: "Net breadth",
            type: "bar",
            barMaxWidth: 14,
            data: ordered.map((s) => ({
              value: Number((s.eri * 100).toFixed(1)),
              itemStyle: { color: s.eri >= 0 ? t.pos : t.neg, borderRadius: s.eri >= 0 ? [0, 4, 4, 0] : [4, 0, 0, 4] },
            })),
            markLine: {
              silent: true,
              symbol: "none",
              label: { show: false },
              lineStyle: { color: t.muted, width: 1, type: "solid" },
              data: [{ xAxis: 0 }],
            },
          },
        ],
      };
    }

    const averages = data.history.map((d) => d.ma4w);
    const averageSeries: echarts.LineSeriesOption[] = averages.some((v) => v != null) ? [{
      name: "4-week average",
      type: "line",
      data: averages,
      showSymbol: data.history.length < 15,
      lineStyle: { width: 2, color: t.blue },
      itemStyle: { color: t.blue },
    }] : [];
    return {
      animationDuration: 300,
      grid: { left: compact ? 42 : 48, right: 16, top: 42, bottom: 32 },
      tooltip: {
        ...tooltipBase(t),
        valueFormatter: (v) => (typeof v === "number" ? signed(v * 100, 1, "%") : "—"),
      },
      legend: legendBase(t, compact),
      xAxis: dateAxis(t, data.history.map((d) => d.date), { daily: true, gap: true, compact }),
      yAxis: {
        type: "value",
        min: (v) => Math.min(-0.3, Math.floor(v.min * 10) / 10),
        max: (v) => Math.max(0.3, Math.ceil(v.max * 10) / 10),
        axisLabel: { color: t.muted, fontSize: compact ? 11 : 12, formatter: (val: number) => signed(Math.round(val * 100), 0, "%") },
        splitLine: { lineStyle: { color: t.grid } },
      },
      series: [
        {
          name: "Net breadth",
          type: "bar",
          barMaxWidth: 18,
          itemStyle: { color: t.bar },
          data: data.history.map((d) => ({ value: d.value, itemStyle: { color: d.value >= 0 ? t.pos : t.neg } })),
          markLine: {
            silent: true,
            symbol: "none",
            data: [
              { yAxis: 0, label: { show: false }, lineStyle: { color: t.muted, type: "solid", width: 1 } },
              {
                yAxis: -0.18,
                lineStyle: { color: t.neg, type: "dashed", width: 1 },
                label: refLabel(t, "Critical −18%", t.neg, "insideStartTop"),
              },
            ],
          },
        },
        ...averageSeries,
      ],
    };
  }, [compact, data.history, meta?.sectors, showArchive, showSectors, t]);

  const net = showSectors ? data.sectorValue : latest?.value;
  const eriText = signed(net != null ? net * 100 : null, 1, "%");
  const scanLabel = meta?.collection === "local" ? "Verified local scan"
    : meta?.collection === "vps" ? "VPS scan" : "";
  const source = showArchive ? (
    <>
      <a className="text-accent hover:underline" href="https://huggingface.co/datasets/OpenSourceAP/CrossSection" target="_blank" rel="noreferrer">
        Open Source Asset Pricing
      </a>
      {" · Chen & Zimmermann (2022) · "}
      <a className="text-accent hover:underline" href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>
      {" · Monthly totals calculated from AnalystRevision"}
    </>
  ) : showSectors && meta?.basketSize
    ? `Nasdaq${scanLabel ? " · " + scanLabel : ""} · ${meta.basketSize} of ${meta.universeSize ?? meta.basketSize} companies covered`
    : data.importedCount && !showSectors
      ? `${data.importedCount} imported ${data.importedCount === 1 ? "reading" : "readings"} · Nasdaq scans take precedence`
      : `Nasdaq analyst consensus · ${scanLabel || "Weekday scans"}`;

  return (
    <ChartCard
      id="chart-eri"
      title={showArchive ? "Forecast activity archive" : "Earnings revisions"}
      subtitle={showArchive
        ? "US stocks with a change in the mean annual EPS forecast from the previous month"
        : "S&P 500 companies with net upgrades minus those with net downgrades over four weeks"}
      latest={showArchive ? [
        { label: "Stocks", value: archiveLatest.total.toLocaleString("en-US") },
        { label: "Changed", value: `${activityShare(archiveLatest)}%` },
      ] : [
        ...(showSectors && meta?.basketSize
          ? [{ label: "Up / down / flat", value: `${meta.upCompanies} / ${meta.downCompanies} / ${meta.flatCompanies}` }]
          : []),
        { label: "Net", value: eriText },
      ]}
      controls={
        <>
          <SegmentedToggle
            label="Earnings revision view"
            value={view}
            onChange={(next) => { setView(next); setShowImport(false); }}
            options={[
              { id: "sectors", label: "By sector" },
              { id: "history", label: "Over time" },
              { id: "archive", label: "Archive" },
            ]}
          />
          {!showArchive && <Button
            className="!h-8 text-[13px]"
            aria-expanded={showImport}
            aria-controls={importId}
            onClick={() => setShowImport((v) => !v)}
          >
            <Upload aria-hidden className="h-3.5 w-3.5" />
            Import CSV
          </Button>}
        </>
      }
      source={source}
      asOf={showArchive ? archiveLatest.date : showSectors ? data.sectorDate : latest?.date ?? null}
      isEmpty={!showImport && !hasData}
      emptyText={showSectors
        ? "Sector details appear after the first successful S&P 500 scan. Imported readings are under Over time."
        : "No comparable S&P 500 readings in this range. Try Max or import history."}
    >
      {showImport && <EarningsImport
        id={importId}
        onClose={() => setShowImport(false)}
        onImported={() => { setView("history"); onImported(); }}
      />}
      {hasData && <EChartCanvas
        option={option}
        onWidthChange={handleWidth}
        heightClassName="h-[280px] sm:h-[320px]"
        label={showArchive ? "Monthly share of US stocks with changed earnings forecasts, excluded from the score."
          : `${showSectors ? "S&P 500 net earnings revisions by sector" : "Net earnings revisions over time"}. Latest ${eriText}.`}
      />}
      {showSectors && meta?.sectors && <SectorCoverage sectors={meta.sectors} />}
      {showSectors && unavailable > 0 && !meta?.sectors?.some((s) => s.symbols) && (
        <p className="text-[13px] text-fg-2">{unavailable} unavailable. Ticker details will appear after the next scan.</p>
      )}
      {view === "history" && latest && data.history.length === 1 && (
        <p className="mt-2 text-[13px] text-fg-2">One comparable reading in this range. New scans and validated imports build the series.</p>
      )}
      {showArchive && <p className="mt-2 text-[13px] leading-relaxed text-fg-2">
        <strong>Research only · {formatDate(archive[0].date)} – {formatDate(archiveLatest.date)}.</strong>{" "}
        This broader sample counts changes in either direction, including fiscal year rollovers. It is excluded from the S&amp;P 500 score.
      </p>}
    </ChartCard>
  );
}

// =============================================================================
// CHART 4: Global Real M2 Money Supply (Inflation-Adjusted)
// =============================================================================
export function GlobalM2Chart({
  data,
  liveRealM2,
  theme,
}: {
  data: DashboardPayload["charts"]["globalM2"];
  liveRealM2: number | null;
  theme: ThemeName;
}) {
  const [basis, setBasis] = useState<"real" | "nominal">("real");
  const [fxMode, setFxMode] = useState<"spot" | "const">("spot");
  const { compact, handleWidth } = useCompactChartWidth();
  const t = CHART_THEMES[theme];
  const latest = data[data.length - 1];
  const labelName = basis === "nominal" ? "Nominal M2" : fxMode === "const" ? "Real M2, constant FX" : "Real M2";

  const option = useMemo<echarts.EChartsOption>(() => {
    const levelValues = data.map((d) => {
      if (basis === "nominal") return d.nominalUsdT;
      return fxMode === "const" ? d.constFxRealT : d.realUsdT;
    });

    return {
      animationDuration: 300,
      grid: { left: compact ? 44 : 50, right: compact ? 38 : 44, top: 58, bottom: 52 },
      tooltip: {
        ...tooltipBase(t),
        formatter: (params: unknown) => {
          const arr = Array.isArray(params) ? params : [params];
          const idx = (arr[0] as { dataIndex?: number })?.dataIndex ?? 0;
          const row = data[idx];
          if (!row) return "";
          const level = levelValues[idx];
          const bd = row.breakdown;
          const part = (name: string, v?: number) => `${name} ${v != null ? `$${v.toFixed(1)}T` : "—"}`;
          const breakdownHtml = bd
            ? `<div style="margin-top:6px;padding-top:6px;border-top:1px solid ${t.tooltipBorder};font-size:11px;color:${t.muted}">
                 ${part("US", bd.us)}, ${part("China", bd.cn)}, ${part("Eurozone", bd.ez)}<br/>${part("Japan", bd.jp)}, ${part("UK", bd.uk)}
               </div>`
            : "";
          return `
            <div style="font-weight:600;margin-bottom:4px">${formatDate(row.date)}</div>
            <div>${labelName}: <b>${level != null ? `$${level.toFixed(2)}T` : "—"}</b></div>
            <div>Real M2, YoY: <b>${signed(row.realYoY, 2, "%")}</b></div>
            ${breakdownHtml}
          `;
        },
      },
      legend: legendBase(t, compact),
      dataZoom: zoomBase(t, compact),
      xAxis: dateAxis(t, data.map((d) => d.date), { gap: true, compact }),
      yAxis: [
        {
          type: "value",
          name: compact ? "USD T" : "USD trillions",
          ...axisName(t, "left", t.blue, compact),
          axisLabel: { color: t.muted, fontSize: compact ? 11 : 12, formatter: "${value}T" },
          splitLine: { lineStyle: { color: t.grid } },
          scale: true,
        },
        {
          type: "value",
          name: "YoY",
          ...axisName(t, "right", t.muted, compact),
          axisLabel: { color: t.muted, fontSize: compact ? 11 : 12, formatter: "{value}%" },
          splitLine: { show: false },
        },
      ],
      series: [
        {
          name: labelName,
          type: "line",
          yAxisIndex: 0,
          z: 3,
          data: levelValues,
          showSymbol: false,
          lineStyle: { width: 2.4, color: t.blue },
          itemStyle: { color: t.blue },
        },
        {
          name: compact ? "YoY %" : "Real M2, YoY change",
          type: "bar",
          yAxisIndex: 1,
          barMaxWidth: 8,
          itemStyle: { color: t.bar },
          data: data.map((d) => d.realYoY),
          markLine: {
            silent: true,
            symbol: "none",
            label: { show: false },
            lineStyle: { color: t.muted, type: "solid", width: 1 },
            data: [{ yAxis: 0 }],
          },
        },
      ],
    };
  }, [basis, compact, data, fxMode, labelName, t]);

  const realM2 = liveRealM2 ?? latest?.realUsdT;
  const levelText = realM2 != null ? `$${realM2.toFixed(2)}T` : "—";
  const yoyText = signed(latest?.realYoY, 1, "%");

  return (
    <ChartCard
      id="chart-m2"
      title="Global money supply"
      subtitle="US, China, Eurozone, Japan, and UK broad money in USD"
      latest={[
        { label: liveRealM2 != null ? "Real M2, live FX" : "Real M2", value: levelText },
        { label: "Real, YoY", value: yoyText },
      ]}
      controls={
        <>
          <SegmentedToggle
            label="Inflation adjustment"
            value={basis}
            onChange={setBasis}
            options={[
              { id: "real", label: "Real" },
              { id: "nominal", label: "Nominal" },
            ]}
          />
          {basis === "real" && (
            <SegmentedToggle
              label="Exchange rate basis"
              value={fxMode}
              onChange={setFxMode}
              options={[
                { id: "spot", label: "Spot FX" },
                { id: "const", label: "Constant FX" },
              ]}
            />
          )}
        </>
      }
      source="Fed M2SL, PBOC, ECB BSI, BOJ MD02, BoE M4, deflated by CPIAUCSL"
      asOf={latest ? formatDate(latest.date) : null}
      isEmpty={data.length === 0}
    >
      <EChartCanvas
        option={option}
        onWidthChange={handleWidth}
        heightClassName="h-[270px] sm:h-[320px]"
        label={`Chart of ${labelName} with its yearly change. Latest real M2: ${levelText}, ${yoyText} year over year.`}
      />
    </ChartCard>
  );
}
