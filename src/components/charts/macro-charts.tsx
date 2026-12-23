"use client";

import { useId, useMemo, useState } from "react";
import type * as echarts from "echarts";
import { Upload, X } from "lucide-react";
import type { DashboardPayload } from "@/lib/dashboard-data";
import { EChartCanvas, useCompactChartWidth } from "@/components/charts/echart-canvas";
import { Button, IconButton, SegmentedToggle, signed, ToggleButton } from "@/components/ui";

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

function legendBase(t: ChartTheme) {
  return {
    type: "scroll" as const,
    top: 0,
    left: 0,
    right: 0,
    icon: "roundRect",
    itemWidth: 14,
    itemHeight: 3,
    itemGap: 16,
    textStyle: { color: t.text, fontSize: 12 },
    pageTextStyle: { color: t.muted },
    pageIconColor: t.text,
    pageIconInactiveColor: t.muted,
  };
}

function zoomBase(t: ChartTheme, compact: boolean): echarts.DataZoomComponentOption[] {
  return [
    // Never hijack page scroll; hold Ctrl to wheel-zoom
    { type: "inside", start: 0, end: 100, zoomOnMouseWheel: "ctrl", moveOnMouseWheel: false },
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
  children,
}: {
  id: string;
  title: string;
  subtitle: string;
  latest: Array<{ label: string; value: string }>;
  controls: React.ReactNode;
  source: string;
  asOf: string | null;
  isEmpty: boolean;
  children: React.ReactNode;
}) {
  return (
    <section id={id} className="panel flex min-w-0 scroll-mt-20 flex-col p-4 sm:p-5">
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
          <p className="flex h-[270px] items-center justify-center text-sm text-fg-3 sm:h-[320px]">
            No data for this time range yet.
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
  theme,
  expanded = false,
}: {
  data: DashboardPayload["charts"]["realYieldVsHy"];
  theme: ThemeName;
  expanded?: boolean;
}) {
  const [showStressBand, setShowStressBand] = useState(true);
  const [showBaaSpread, setShowBaaSpread] = useState(true);
  const { compact, handleWidth } = useCompactChartWidth();
  const t = CHART_THEMES[theme];
  const latest = data[data.length - 1];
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
            data: [[{ name: compact ? "Stress >500 bps" : "Credit stress, spread over 500 bps", yAxis: 500 }, { yAxis: 2200 }]],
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
      grid: { left: compact ? 40 : 46, right: compact ? 40 : 46, top: 58, bottom: 52 },
      tooltip: tooltipBase(t),
      legend: legendBase(t),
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

  const yieldText = latest?.realYield10y != null ? `${latest.realYield10y.toFixed(2)}%` : "—";
  const spreadText = latest?.hySpreadBps != null ? `${latest.hySpreadBps} bps` : "—";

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
        hasPre2003
          ? "FRED DFII10 (2003+), DGS10−CPI est. (pre-2003), BAMLH0A0HYM2 (3Y), BAA10Y (1997+)"
          : showBaaSpread && hasPre2023
            ? "FRED DFII10, BAMLH0A0HYM2 (ICE BofA 3Y), BAA10Y (Moody's)"
            : "FRED DFII10 (H.15), BAMLH0A0HYM2 (ICE BofA)"
      }
      asOf={latest?.date ?? null}
      isEmpty={data.length === 0}
    >
      <EChartCanvas
        option={option}
        onWidthChange={handleWidth}
        heightClassName={expanded ? "h-[300px] sm:h-[400px]" : "h-[270px] sm:h-[320px]"}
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
  expanded = false,
}: {
  data: DashboardPayload["charts"]["inflationVsFed"];
  theme: ThemeName;
  expanded?: boolean;
}) {
  const [mode, setMode] = useState<"rates" | "real_policy">("rates");
  const [showBreakeven, setShowBreakeven] = useState(true);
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
    ];
    if (showBreakeven) {
      series.push(
        line("10Y breakeven", data.map((d) => d.breakeven10y), t.teal, {
          lineStyle: { width: 1.6, color: t.teal },
        }),
      );
    }

    return {
      animationDuration: 300,
      grid: { left: compact ? 40 : 46, right: 14, top: 58, bottom: 52 },
      tooltip: { ...tooltipBase(t), ...pctTooltip },
      legend: legendBase(t),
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
  }, [compact, data, mode, showBreakeven, t]);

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
        <>
          <SegmentedToggle
            label="Inflation chart view"
            value={mode}
            onChange={setMode}
            options={[
              { id: "rates", label: "Rates" },
              { id: "real_policy", label: "Real policy gap" },
            ]}
          />
          {mode === "rates" && (
            <ToggleButton pressed={showBreakeven} onToggle={() => setShowBreakeven((v) => !v)}>
              10Y breakeven
            </ToggleButton>
          )}
        </>
      }
      source="FRED DFF, CPIAUCSL, PCEPILFE, T10YIE"
      asOf={latest ? formatDate(latest.date) : null}
      isEmpty={data.length === 0}
    >
      <EChartCanvas
        option={option}
        onWidthChange={handleWidth}
        heightClassName={expanded ? "h-[300px] sm:h-[400px]" : "h-[270px] sm:h-[320px]"}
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
// CHART 3: Citi-Methodology Earnings Revision Index (ERI)
// =============================================================================
export function EriChart({
  data,
  theme,
  onImported,
  expanded = false,
}: {
  data: DashboardPayload["charts"]["eri"];
  theme: ThemeName;
  onImported: () => void;
  expanded?: boolean;
}) {
  const hasMultiPointHistory = data.history.length >= 6;
  const [view, setView] = useState<"sectors" | "history">(hasMultiPointHistory ? "history" : "sectors");
  const [showImport, setShowImport] = useState(false);
  const [csvText, setCsvText] = useState("");
  const [importing, setImporting] = useState(false);
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const importId = useId();
  const { compact, handleWidth } = useCompactChartWidth();

  const t = CHART_THEMES[theme];
  const meta = data.latestMeta;
  const latest = data.history[data.history.length - 1];
  const hasSectors = (meta?.sectors?.length ?? 0) > 0;

  async function handleCsvImport() {
    if (!csvText.trim()) {
      setImportStatus("Paste at least one date,value row first.");
      return;
    }
    setImporting(true);
    setImportStatus(null);
    try {
      const res = await fetch("/api/eri/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ csv: csvText }),
      });
      const json = await res.json();
      if (!res.ok) {
        setImportStatus(json.error || "Import failed. Check the rows and try again.");
      } else {
        setImportStatus(`Imported ${json.rowsImported} rows.`);
        setCsvText("");
        setView("history");
        onImported();
        setTimeout(() => setShowImport(false), 900);
      }
    } catch {
      setImportStatus("Network error. Check your connection and try again.");
    } finally {
      setImporting(false);
    }
  }

  const option = useMemo<echarts.EChartsOption>(() => {
    const sectors = meta?.sectors ?? [];

    if (view === "sectors" && sectors.length > 0) {
      const ordered = [...sectors].reverse();
      return {
        animationDuration: 300,
        grid: { left: compact ? 104 : 122, right: compact ? 38 : 44, top: 8, bottom: 28 },
        tooltip: {
          ...tooltipBase(t),
          axisPointer: { type: "shadow" },
          formatter: (params: unknown) => {
            const arr = Array.isArray(params) ? params : [params];
            const s = ordered[(arr[0] as { dataIndex?: number })?.dataIndex ?? 0];
            if (!s) return "";
            return `
              <div style="font-weight:600;margin-bottom:4px">${s.sector}</div>
              <div>Net breadth: <b>${signed(s.eri * 100, 0, "%")}</b></div>
              <div>Companies: ${s.upCompanies} up, ${s.downCompanies} down, ${s.flatCompanies} flat</div>
              <div>Analyst revisions: ${s.totalUpRevs} up, ${s.totalDownRevs} down</div>
            `;
          },
        },
        xAxis: {
          type: "value",
          min: -100,
          max: 100,
          splitNumber: compact ? 4 : 4,
          axisLabel: { color: t.muted, fontSize: compact ? 11 : 12, formatter: "{value}%" },
          splitLine: { lineStyle: { color: t.grid } },
        },
        yAxis: {
          type: "category",
          data: ordered.map((s) => s.sector),
          axisLine: { show: false },
          axisTick: { show: false },
          axisLabel: { color: t.text, fontSize: compact ? 11 : 12 },
        },
        series: [
          {
            name: "Net breadth",
            type: "bar",
            barMaxWidth: 14,
            data: ordered.map((s) => ({
              value: Number((s.eri * 100).toFixed(1)),
              itemStyle: { color: s.eri >= 0 ? t.pos : t.neg, borderRadius: s.eri >= 0 ? [0, 3, 3, 0] : [3, 0, 0, 3] },
              label: {
                show: true,
                position: "right" as const,
                color: s.eri === 0 ? t.muted : t.text,
                fontSize: compact ? 11 : 12,
                formatter: signed(s.eri * 100, 0, "%"),
              },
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

    return {
      animationDuration: 300,
      grid: { left: compact ? 42 : 48, right: 16, top: 42, bottom: 32 },
      tooltip: {
        ...tooltipBase(t),
        valueFormatter: (v) => (typeof v === "number" ? signed(v * 100, 1, "%") : "—"),
      },
      legend: legendBase(t),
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
        },
        {
          name: "4-week average",
          type: "line",
          data: data.history.map((d) => d.ma4w),
          showSymbol: data.history.length < 15,
          lineStyle: { width: 2, color: t.blue },
          itemStyle: { color: t.blue },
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
      ],
    };
  }, [compact, data.history, meta?.sectors, t, view]);

  const eriText = signed(latest ? latest.value * 100 : null, 1, "%");

  return (
    <ChartCard
      id="chart-eri"
      title="Earnings revisions"
      subtitle="Net 4-week EPS revisions, Citi methodology"
      latest={[
        ...(meta?.basketSize
          ? [{ label: "Up / down / flat", value: `${meta.upCompanies} / ${meta.downCompanies} / ${meta.flatCompanies}` }]
          : []),
        { label: "Index", value: eriText },
      ]}
      controls={
        <>
          <SegmentedToggle
            label="Earnings revision view"
            value={view}
            onChange={setView}
            options={[
              { id: "sectors", label: "By sector" },
              { id: "history", label: "Over time" },
            ]}
          />
          <Button
            className="!h-8 text-[13px]"
            aria-expanded={showImport}
            aria-controls={importId}
            onClick={() => setShowImport((v) => !v)}
          >
            <Upload aria-hidden className="h-3.5 w-3.5" />
            Import CSV
          </Button>
        </>
      }
      source={
        meta?.basketSize
          ? `Consensus, ${meta.basketSize} companies (${meta.totalUpRevs} up / ${meta.totalDownRevs} down revs)`
          : "Import an official Citi ERI CSV or sync feeds to load consensus data"
      }
      asOf={latest?.date ?? null}
      isEmpty={!showImport && data.history.length === 0 && !hasSectors}
    >
      {showImport && (
        <div id={importId} className="panel-inset mb-4 p-4">
          <div className="flex items-center justify-between gap-3">
            <label htmlFor={`${importId}-csv`} className="text-sm font-medium">
              Citi ERI rows, one date,value per line
            </label>
            <IconButton label="Close import" onClick={() => setShowImport(false)}>
              <X aria-hidden className="h-4 w-4" />
            </IconButton>
          </div>
          <textarea
            id={`${importId}-csv`}
            name="csv"
            aria-describedby={`${importId}-help`}
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            rows={4}
            placeholder={"2026-10-01,-0.08\n2026-11-01,0.04\n2026-12-01,0.12"}
            className="field mt-2 font-mono placeholder:text-fg-3"
          />
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-3">
            <p id={`${importId}-help`} role="status" className="text-[13px] text-fg-2">
              {importStatus ?? "Decimals from −1 to 1, or percentages from −100 to 100."}
            </p>
            <Button variant="primary" disabled={importing} onClick={handleCsvImport}>
              {importing ? "Importing…" : "Import rows"}
            </Button>
          </div>
        </div>
      )}
      <EChartCanvas
        option={option}
        onWidthChange={handleWidth}
        heightClassName={expanded ? "h-[310px] sm:h-[400px]" : "h-[280px] sm:h-[320px]"}
        label={`${view === "sectors" ? "Bar chart of net earnings revisions by sector" : "Chart of net earnings revisions over time"}. Latest index: ${eriText}.`}
      />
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
  expanded = false,
}: {
  data: DashboardPayload["charts"]["globalM2"];
  liveRealM2: number | null;
  theme: ThemeName;
  expanded?: boolean;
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
      legend: legendBase(t),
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
        heightClassName={expanded ? "h-[300px] sm:h-[400px]" : "h-[270px] sm:h-[320px]"}
        label={`Chart of ${labelName} with its yearly change. Latest real M2: ${levelText}, ${yoyText} year over year.`}
      />
    </ChartCard>
  );
}
