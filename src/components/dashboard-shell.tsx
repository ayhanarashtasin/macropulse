"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  Bell,
  Columns2,
  Database,
  FileText,
  LayoutDashboard,
  LineChart,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Rows2,
  Sun,
  X,
} from "lucide-react";
import type { DashboardPayload, TimeRangeKey } from "@/lib/dashboard-data";
import { BriefDetail, BriefSummary } from "@/components/ai-brief-panel";
import { SystemView } from "@/components/alerts-drawer";
import {
  EriChart,
  GlobalM2Chart,
  InflationFedChart,
  RealYieldHyChart,
} from "@/components/charts/macro-charts";
import {
  ActiveAlerts,
  FILL_CLASS,
  KeyReadings,
  MarketTape,
  RegimePanel,
  SCORE_BANDS,
  VERDICT_COPY,
} from "@/components/regime-hero";
import {
  Button,
  IconButton,
  LocalTime,
  SegmentedToggle,
  Tag,
  VERDICT_TONE,
} from "@/components/ui";
import { UpdateNotice, UpdatesButton, useDataUpdates } from "@/components/update-notice";

// Set to true to bring back the alert rules, history, and alert bar.
const SHOW_ALERTS = false;

type ViewId = "overview" | "charts" | "analysis" | "feeds";

const TIME_RANGES: TimeRangeKey[] = ["6M", "1Y", "3Y", "5Y", "10Y", "MAX"];

const CHART_LINKS = [
  { id: "chart-real-yield", label: "Real yield & HY" },
  { id: "chart-inflation", label: "Inflation & Fed" },
  { id: "chart-eri", label: "Earnings revisions" },
  { id: "chart-m2", label: "Global real M2" },
] as const;

const VIEW_META: Record<ViewId, { title: string; description: string }> = {
  overview: {
    title: "Overview",
    description: "Live macro regime score, market pulse, and four core charts",
  },
  charts: {
    title: "Charts",
    description: "Interactive historical overlays across rates, credit, earnings, and liquidity",
  },
  analysis: {
    title: "Analysis",
    description: "Grounded AI market brief with pillar-by-pillar reasoning",
  },
  feeds: {
    title: SHOW_ALERTS ? "Alerts & feeds" : "Data feeds",
    description: SHOW_ALERTS
      ? "Threshold rules, event history, and central-bank feed telemetry"
      : "Live central-bank and market feed status with sync history",
  },
};

const SIDEBAR_STORAGE_KEY = "macropulse-sidebar-collapsed";

function parseHash(hash: string): { view: ViewId; anchor: string | null } {
  const clean = hash.replace(/^#/, "");
  if (clean.startsWith("chart-")) return { view: "charts", anchor: clean };
  if (clean === "charts" || clean === "analysis" || clean === "feeds" || clean === "overview") {
    return { view: clean, anchor: null };
  }
  return { view: "overview", anchor: null };
}

export function DashboardShell({ initialData }: { initialData: DashboardPayload }) {
  const [data, setData] = useState<DashboardPayload>(initialData);
  const [range, setRange] = useState<TimeRangeKey>(initialData.range);
  const [activeView, setActiveView] = useState<ViewId>("overview");
  const [chartLayout, setChartLayout] = useState<"grid" | "stack">("grid");
  const [collapsed, setCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [liveDown, setLiveDown] = useState(false);
  const [theme, setTheme] = useState<"dark" | "light">("dark");

  const requestId = useRef(0);
  const mainRef = useRef<HTMLElement | null>(null);
  const mobileDialogRef = useRef<HTMLDialogElement | null>(null);
  const { notice, dismiss, acknowledgeBrief, history, markAllRead } = useDataUpdates(data.regime, data.aiBrief);

  // Sync saved theme and sidebar collapse state on mount
  useEffect(() => {
    if (document.documentElement.dataset.theme === "light") setTheme("light");
    try {
      if (localStorage.getItem(SIDEBAR_STORAGE_KEY) === "1") setCollapsed(true);
    } catch {
      // Storage blocked
    }
    const initial = parseHash(window.location.hash);
    setActiveView(initial.view);
    if (initial.anchor) {
      requestAnimationFrame(() => document.getElementById(initial.anchor!)?.scrollIntoView({ behavior: "smooth" }));
    }
  }, []);

  // Honor browser Back/Forward across view hashes
  useEffect(() => {
    const onHashChange = () => {
      const next = parseHash(window.location.hash);
      setActiveView(next.view);
      if (next.anchor) {
        requestAnimationFrame(() => document.getElementById(next.anchor!)?.scrollIntoView({ behavior: "smooth" }));
      }
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  // Native <dialog> handles focus trap, Escape key, and focus return for mobile nav drawer
  useEffect(() => {
    const dialog = mobileDialogRef.current;
    if (!dialog) return;
    if (mobileNavOpen && !dialog.open) dialog.showModal();
    if (!mobileNavOpen && dialog.open) dialog.close();
  }, [mobileNavOpen]);

  const navigate = useCallback((view: ViewId, anchor?: string) => {
    setActiveView(view);
    setMobileNavOpen(false);
    const nextHash = anchor ? `#${anchor}` : `#${view}`;
    if (window.location.hash !== nextHash) {
      window.history.pushState(null, "", nextHash);
    }
    if (anchor) {
      requestAnimationFrame(() => {
        setTimeout(() => {
          document.getElementById(anchor)?.scrollIntoView({ behavior: "smooth", block: "start" });
        }, 40);
      });
    } else {
      window.scrollTo({ top: 0, behavior: "auto" });
      mainRef.current?.focus({ preventScroll: true });
    }
  }, []);

  const toggleSidebar = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_STORAGE_KEY, next ? "1" : "0");
      } catch {
        // Ignore blocked storage
      }
      return next;
    });
  };

  const toggleTheme = () => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem("macropulse-theme", next);
    } catch {
      // Storage blocked: the theme still applies for this visit
    }
  };

  const fetchDashboard = useCallback(async (targetRange: TimeRangeKey) => {
    const id = ++requestId.current;
    setLoading(true);
    setLoadError(false);
    try {
      const res = await fetch(`/api/dashboard?range=${targetRange}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const next: DashboardPayload = await res.json();
      if (id !== requestId.current) return;
      setData(next);
      setLiveDown(false);
    } catch {
      if (id === requestId.current) setLoadError(true);
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, []);

  const handleRangeChange = (nextRange: TimeRangeKey) => {
    setRange(nextRange);
    void fetchDashboard(nextRange);
  };

  // Continuous 60-second live pulse polling
  useEffect(() => {
    const liveTimer = setInterval(async () => {
      try {
        const res = await fetch("/api/live", { cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const pulse = await res.json();
        setData((prev) => ({ ...prev, livePulse: pulse }));
        setLiveDown(false);
      } catch {
        setLiveDown(true);
      }
    }, 60_000);

    const macroTimer = setInterval(() => {
      void fetchDashboard(range);
    }, 5 * 60_000);

    return () => {
      clearInterval(liveTimer);
      clearInterval(macroTimer);
    };
  }, [fetchDashboard, range]);

  const activeAlertCount = data.alertRules.filter((r) => r.enabled && r.currentState !== "OK").length;
  const healthyFeeds = data.seriesMeta.filter((s) => s.status === "ok").length;
  const totalFeeds = data.seriesMeta.length;
  const allFeedsOk = healthyFeeds === totalFeeds && totalFeeds > 0;
  const hasRangeBar = activeView === "overview" || activeView === "charts";

  const navItems: Array<{
    id: ViewId;
    label: string;
    shortLabel: string;
    icon: typeof LayoutDashboard;
    badge?: number;
  }> = [
    { id: "overview", label: "Overview", shortLabel: "Overview", icon: LayoutDashboard },
    { id: "charts", label: "Charts", shortLabel: "Charts", icon: LineChart },
    { id: "analysis", label: "Analysis", shortLabel: "Analysis", icon: FileText },
    {
      id: "feeds",
      label: SHOW_ALERTS ? "Alerts & feeds" : "Data feeds",
      shortLabel: SHOW_ALERTS ? "Alerts" : "Feeds",
      icon: SHOW_ALERTS ? Bell : Database,
      badge: SHOW_ALERTS && activeAlertCount > 0 ? activeAlertCount : undefined,
    },
  ];

  const meta = VIEW_META[activeView];

  function renderSidebarInner(opts: { compactRail: boolean; isMobileDrawer?: boolean }) {
    const compact = opts.compactRail && !opts.isMobileDrawer;
    return (
      <div className="flex h-full flex-col">
        {/* Brand header */}
        <div
          className={`flex h-14 shrink-0 items-center border-b border-line ${
            compact ? "justify-center px-2" : "justify-between px-4"
          }`}
        >
          <a
            href="#overview"
            onClick={(e) => {
              e.preventDefault();
              navigate("overview");
            }}
            className="flex min-w-0 items-center gap-2.5 rounded-md focus-visible:outline-2"
            title={compact ? "MacroPulse" : undefined}
          >
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-raised ring-1 ring-line-strong/60">
              <Activity aria-hidden className="h-4 w-4 text-accent" strokeWidth={2.2} />
            </span>
            {!compact && (
              <span className="min-w-0">
                <span className="block truncate text-[15px] font-semibold leading-tight tracking-tight">
                  MacroPulse
                </span>
                <span className="block truncate text-[11px] leading-tight text-fg-3">
                  Macro regime monitor
                </span>
              </span>
            )}
          </a>

          {opts.isMobileDrawer ? (
            <IconButton label="Close menu" onClick={() => setMobileNavOpen(false)}>
              <X aria-hidden className="h-5 w-5" />
            </IconButton>
          ) : !compact ? (
            <IconButton label="Collapse sidebar" aria-expanded={!collapsed} onClick={toggleSidebar}>
              <PanelLeftClose aria-hidden className="h-4 w-4" />
            </IconButton>
          ) : null}
        </div>

        {/* Navigation links */}
        <nav aria-label="Main navigation" className="flex-1 overflow-y-auto px-3 py-4">
          {!compact && (
            <p className="mb-2 px-2.5 text-[11px] font-medium text-fg-3">Dashboard</p>
          )}
          <ul className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeView === item.id;
              return (
                <li key={item.id}>
                  <a
                    href={`#${item.id}`}
                    aria-current={isActive ? "page" : undefined}
                    title={compact ? item.label : undefined}
                    onClick={(e) => {
                      e.preventDefault();
                      navigate(item.id);
                    }}
                    className={`control relative flex items-center rounded-lg text-sm font-medium transition-colors ${
                      compact ? "mx-auto h-10 w-10 justify-center" : "h-10 gap-3 px-2.5"
                    } ${
                      isActive
                        ? "bg-accent-soft text-fg"
                        : "text-fg-2 hover:bg-raised hover:text-fg"
                    }`}
                  >
                    {isActive && !compact && (
                      <span
                        aria-hidden
                        className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r bg-accent"
                      />
                    )}
                    <Icon
                      aria-hidden
                      className={`h-[18px] w-[18px] shrink-0 ${isActive ? "text-accent" : "text-fg-3"}`}
                      strokeWidth={1.75}
                    />
                    {!compact && <span className="truncate">{item.label}</span>}
                    {!compact && item.badge != null && (
                      <span className="ml-auto rounded bg-neg-soft px-1.5 font-mono text-[11px] font-semibold leading-5 text-neg">
                        {item.badge}
                      </span>
                    )}
                  </a>

                  {/* Nested chart jump links when expanded */}
                  {item.id === "charts" && !compact && (
                    <ul className="mt-1 ml-5 space-y-0.5 border-l border-line pl-3">
                      {CHART_LINKS.map((link) => (
                        <li key={link.id}>
                          <a
                            href={`#${link.id}`}
                            onClick={(e) => {
                              e.preventDefault();
                              navigate("charts", link.id);
                            }}
                            className="control flex h-8 items-center rounded-md px-2 text-[13px] text-fg-3 transition-colors hover:bg-raised hover:text-fg"
                          >
                            <span className="truncate">{link.label}</span>
                          </a>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        </nav>

        {/* Bottom regime mini-summary + controls */}
        <div className="shrink-0 space-y-3 border-t border-line p-3">
          {!compact && data.regime && (
            <button
              type="button"
              onClick={() => navigate("feeds")}
              className="panel-inset block w-full p-3 text-left transition-colors hover:border-line-strong"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-fg-3">Regime score</span>
                <Tag tone={VERDICT_TONE[data.regime.verdict]}>
                  {VERDICT_COPY[data.regime.verdict].label.split(" / ")[0]}
                </Tag>
              </div>
              <p className="mt-1.5 font-mono text-2xl font-semibold leading-none tracking-tight">
                {data.regime.compositeScore}
                <span className="ml-1 text-xs font-normal text-fg-3">/100</span>
              </p>
              <div className="mt-2.5 flex gap-0.5" aria-hidden>
                {SCORE_BANDS.map((band) => (
                  <div
                    key={band.verdict}
                    style={{ width: `${band.to - band.from}%` }}
                    className={`h-1.5 rounded-[2px] ${
                      band.verdict === data.regime!.verdict
                        ? FILL_CLASS[VERDICT_TONE[band.verdict]]
                        : "bg-line-strong/40"
                    }`}
                  />
                ))}
              </div>
              <p className="mt-2.5 flex items-center gap-1.5 text-[11px] text-fg-3">
                <span
                  aria-hidden
                  className={`h-1.5 w-1.5 rounded-full ${allFeedsOk ? "bg-pos" : "bg-warn"}`}
                />
                <span className="font-mono">
                  {healthyFeeds}/{totalFeeds}
                </span>{" "}
                feeds healthy
              </p>
            </button>
          )}

          {/* Theme & collapse controls */}
          <div className={`flex flex-col gap-1 ${compact ? "items-center" : ""}`}>
            {compact ? (
              <>
                <IconButton
                  label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
                  onClick={toggleTheme}
                >
                  {theme === "dark" ? <Sun aria-hidden className="h-4 w-4" /> : <Moon aria-hidden className="h-4 w-4" />}
                </IconButton>
                <IconButton label="Expand sidebar" aria-expanded={!collapsed} onClick={toggleSidebar}>
                  <PanelLeftOpen aria-hidden className="h-4 w-4" />
                </IconButton>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={toggleTheme}
                  className="control flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-sm text-fg-2 transition-colors hover:bg-raised hover:text-fg"
                >
                  {theme === "dark" ? (
                    <Sun aria-hidden className="h-4 w-4 text-fg-3" />
                  ) : (
                    <Moon aria-hidden className="h-4 w-4 text-fg-3" />
                  )}
                  <span>{theme === "dark" ? "Light theme" : "Dark theme"}</span>
                </button>
                <p className="flex items-center gap-2 px-2.5 pt-1 text-xs text-fg-3">
                  <span
                    aria-hidden
                    className={`h-2 w-2 shrink-0 rounded-full ${liveDown ? "bg-warn" : "bg-pos"}`}
                  />
                  <span className="truncate">
                    {liveDown ? "Feed paused · " : "Live · "}
                    <LocalTime iso={data.livePulse.asOf} />
                  </span>
                </p>
              </>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-dvh bg-canvas text-fg">
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>

      {/* Desktop persistent collapsible sidebar */}
      <aside
        aria-label="Sidebar"
        className={`sticky top-0 hidden h-dvh shrink-0 flex-col border-r border-line bg-sidebar lg:flex ${
          collapsed ? "w-[68px]" : "w-[252px]"
        }`}
      >
        {renderSidebarInner({ compactRail: collapsed })}
      </aside>

      {/* Mobile / tablet slide-over sidebar drawer */}
      <dialog
        ref={mobileDialogRef}
        className="nav-drawer-dialog lg:hidden"
        aria-label="Navigation menu"
        onClose={() => setMobileNavOpen(false)}
        onClick={(e) => {
          if (e.target === e.currentTarget) setMobileNavOpen(false);
        }}
      >
        {renderSidebarInner({ compactRail: false, isMobileDrawer: true })}
      </dialog>

      {/* Right Workspace Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile / tablet sticky top bar */}
        <header className="sticky top-0 z-30 border-b border-line bg-sidebar/95 pt-[env(safe-area-inset-top)] backdrop-blur-sm lg:hidden">
          <div className="flex h-14 items-center justify-between gap-2 px-3 sm:px-5">
            <div className="flex min-w-0 items-center gap-1.5">
              <IconButton
                label="Open navigation menu"
                aria-expanded={mobileNavOpen}
                onClick={() => setMobileNavOpen(true)}
              >
                <Menu aria-hidden className="h-5 w-5" />
              </IconButton>
              <a
                href="#overview"
                onClick={(e) => {
                  e.preventDefault();
                  navigate("overview");
                }}
                className="flex min-w-0 items-center gap-2 rounded-md px-1"
              >
                <Activity aria-hidden className="h-4 w-4 shrink-0 text-accent" strokeWidth={2.2} />
                <span className="truncate text-[15px] font-semibold tracking-tight">
                  {activeView === "overview" ? "MacroPulse" : meta.title}
                </span>
              </a>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <IconButton label="Refresh data" onClick={() => void fetchDashboard(range)} disabled={loading}>
                <RefreshCw aria-hidden className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
              </IconButton>
              <UpdatesButton history={history} onOpen={dismiss} onRead={markAllRead} />
            </div>
          </div>
        </header>

        {/* Desktop sticky context bar */}
        <header className="sticky top-0 z-30 hidden h-14 items-center justify-between gap-4 border-b border-line bg-canvas/95 px-6 backdrop-blur-sm lg:flex xl:px-8">
          <div className="flex min-w-0 items-baseline gap-3">
            <h1 className="text-lg font-semibold tracking-tight">{meta.title}</h1>
            <p className="hidden truncate text-[13px] text-fg-3 xl:block">{meta.description}</p>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {hasRangeBar && (
              <SegmentedToggle
                label="Time range"
                value={range}
                onChange={handleRangeChange}
                options={TIME_RANGES.map((r) => ({ id: r, label: r === "MAX" ? "Max" : r }))}
              />
            )}
            {activeView === "charts" && (
              <div
                role="group"
                aria-label="Chart layout"
                className="inline-flex rounded-lg border border-line bg-surface p-0.5"
              >
                <button
                  type="button"
                  aria-label="Grid layout"
                  aria-pressed={chartLayout === "grid"}
                  onClick={() => setChartLayout("grid")}
                  title="2-column grid"
                  className={`flex h-7 w-8 items-center justify-center rounded-md transition-colors ${
                    chartLayout === "grid" ? "bg-raised text-fg" : "text-fg-3 hover:text-fg"
                  }`}
                >
                  <Columns2 aria-hidden className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  aria-label="Focused single-column layout"
                  aria-pressed={chartLayout === "stack"}
                  onClick={() => setChartLayout("stack")}
                  title="Focused full-width"
                  className={`flex h-7 w-8 items-center justify-center rounded-md transition-colors ${
                    chartLayout === "stack" ? "bg-raised text-fg" : "text-fg-3 hover:text-fg"
                  }`}
                >
                  <Rows2 aria-hidden className="h-4 w-4" />
                </button>
              </div>
            )}
            <IconButton label="Refresh data" onClick={() => void fetchDashboard(range)} disabled={loading}>
              <RefreshCw aria-hidden className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            </IconButton>
            <UpdatesButton history={history} onOpen={dismiss} onRead={markAllRead} />
          </div>
        </header>

        {/* Main Scrollable Content */}
        <main
          id="main-content"
          ref={mainRef}
          tabIndex={-1}
          className="mx-auto w-full max-w-[1440px] flex-1 px-4 pt-4 pb-[calc(5.5rem+env(safe-area-inset-bottom))] outline-none sm:px-6 lg:px-6 lg:pt-5 lg:pb-10 xl:px-8"
        >
          {/* Mobile page heading + time range strip */}
          <div className="mb-4 flex flex-col gap-3 lg:hidden">
            <div>
              <h1 className="text-xl font-semibold tracking-tight">{meta.title}</h1>
              <p className="mt-0.5 text-[13px] text-fg-3">{meta.description}</p>
            </div>
            {hasRangeBar && (
              <SegmentedToggle
                label="Time range"
                value={range}
                onChange={handleRangeChange}
                className="w-fit"
                options={TIME_RANGES.map((r) => ({ id: r, label: r === "MAX" ? "Max" : r }))}
              />
            )}
          </div>

          {loadError && (
            <div
              role="alert"
              className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-neg-soft px-4 py-3 text-sm text-neg"
            >
              <span>
                The latest data could not be loaded. Showing the{" "}
                {data.range === "MAX" ? "Max" : data.range} range from the last successful update.
              </span>
              <Button onClick={() => void fetchDashboard(range)}>Try again</Button>
            </div>
          )}

          {/* VIEW 1: OVERVIEW */}
          {activeView === "overview" && (
            <div className="flex flex-col gap-5">
              <MarketTape livePulse={data.livePulse} />

              {SHOW_ALERTS && (
                <ActiveAlerts
                  alertRules={data.alertRules}
                  regime={data.regime}
                  onOpenAlerts={() => navigate("feeds")}
                />
              )}

              <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
                <RegimePanel regime={data.regime} />
                <BriefSummary
                  brief={data.aiBrief}
                  onRegenerated={(nextBrief) => {
                    acknowledgeBrief(nextBrief);
                    setData((prev) => ({ ...prev, aiBrief: nextBrief }));
                  }}
                  onViewAnalysis={() => navigate("analysis")}
                />
              </div>

              <KeyReadings
                regime={data.regime}
                livePulse={data.livePulse}
                eriMeta={data.charts.eri.latestMeta}
                onOpenChart={(id) => navigate("charts", id)}
              />

              <section aria-labelledby="overview-charts-heading">
                <div className="mb-3 flex items-center justify-between gap-3">
                  <h2 id="overview-charts-heading" className="text-base font-semibold tracking-tight">
                    Core macro charts
                  </h2>
                  <button
                    type="button"
                    onClick={() => navigate("charts")}
                    className="control text-sm font-medium text-accent transition-opacity hover:opacity-80"
                  >
                    Open workspace
                  </button>
                </div>

                <div
                  aria-busy={loading}
                  className={`grid grid-cols-1 gap-4 transition-opacity xl:grid-cols-2 ${
                    loading ? "opacity-60" : ""
                  }`}
                >
                  <RealYieldHyChart data={data.charts.realYieldVsHy} theme={theme} />
                  <InflationFedChart data={data.charts.inflationVsFed} theme={theme} />
                  <EriChart
                    data={data.charts.eri}
                    theme={theme}
                    onImported={() => void fetchDashboard(range)}
                  />
                  <GlobalM2Chart
                    data={data.charts.globalM2}
                    liveRealM2={data.livePulse.liveGlobalRealM2Trillions}
                    theme={theme}
                  />
                </div>
              </section>

              {data.aiBrief && (
                <section aria-labelledby="overview-drivers-heading">
                  <h2 id="overview-drivers-heading" className="mb-3 text-base font-semibold tracking-tight">
                    What is driving the score
                  </h2>
                  <BriefDetail brief={data.aiBrief} />
                </section>
              )}
            </div>
          )}

          {/* VIEW 2: CHARTS WORKSPACE */}
          {activeView === "charts" && (
            <div className="flex flex-col gap-4">
              {/* Quick-jump pills for mobile & tablet */}
              <div className="no-scrollbar flex gap-2 overflow-x-auto pb-1 lg:hidden">
                {CHART_LINKS.map((link) => (
                  <button
                    key={link.id}
                    type="button"
                    onClick={() => document.getElementById(link.id)?.scrollIntoView({ behavior: "smooth" })}
                    className="control shrink-0 rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium text-fg-2 transition-colors hover:border-line-strong hover:text-fg"
                  >
                    {link.label}
                  </button>
                ))}
              </div>

              <div
                aria-busy={loading}
                className={`grid grid-cols-1 gap-5 transition-opacity ${
                  chartLayout === "grid" ? "xl:grid-cols-2" : ""
                } ${loading ? "opacity-60" : ""}`}
              >
                <RealYieldHyChart
                  data={data.charts.realYieldVsHy}
                  theme={theme}
                  expanded={chartLayout === "stack"}
                />
                <InflationFedChart
                  data={data.charts.inflationVsFed}
                  theme={theme}
                  expanded={chartLayout === "stack"}
                />
                <EriChart
                  data={data.charts.eri}
                  theme={theme}
                  expanded={chartLayout === "stack"}
                  onImported={() => void fetchDashboard(range)}
                />
                <GlobalM2Chart
                  data={data.charts.globalM2}
                  liveRealM2={data.livePulse.liveGlobalRealM2Trillions}
                  theme={theme}
                  expanded={chartLayout === "stack"}
                />
              </div>
            </div>
          )}

          {/* VIEW 3: ANALYSIS WORKSPACE */}
          {activeView === "analysis" && (
            <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_24rem]">
              <div className="flex min-w-0 flex-col gap-5">
                <BriefSummary
                  brief={data.aiBrief}
                  onRegenerated={(nextBrief) => {
                    acknowledgeBrief(nextBrief);
                    setData((prev) => ({ ...prev, aiBrief: nextBrief }));
                  }}
                />
                {data.aiBrief && <BriefDetail brief={data.aiBrief} />}
              </div>
              <div className="min-w-0 xl:sticky xl:top-20">
                <RegimePanel regime={data.regime} />
              </div>
            </div>
          )}

          {/* VIEW 4: DATA FEEDS & TELEMETRY */}
          {activeView === "feeds" && (
            <SystemView
              showAlerts={SHOW_ALERTS}
              rules={data.alertRules}
              events={data.alertEvents}
              regime={data.regime}
              seriesMeta={data.seriesMeta}
              syncRuns={data.syncRuns}
              onRulesUpdated={(nextRules, nextEvents) =>
                setData((prev) => ({ ...prev, alertRules: nextRules, alertEvents: nextEvents }))
              }
              onFullSyncComplete={() => void fetchDashboard(range)}
            />
          )}

          <footer className="mt-10 flex flex-col gap-3 border-t border-line pt-5 text-xs leading-relaxed text-fg-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="max-w-[78ch]">
              Data from the Federal Reserve (FRED), ECB, Bank of Japan, PBOC, Bank of England, Frankfurter FX, and
              Nasdaq consensus. Analytical macro research only; not investment advice.
            </p>
            {activeView !== "feeds" && (
              <button
                type="button"
                onClick={() => navigate("feeds")}
                className="shrink-0 self-start font-medium text-fg-2 underline decoration-line-strong underline-offset-4 transition-colors hover:text-fg sm:self-auto"
              >
                Feed health ({healthyFeeds}/{totalFeeds})
              </button>
            )}
          </footer>
        </main>
      </div>

      {/* Mobile / tablet fixed bottom navigation bar (4 top-level tabs) */}
      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-sidebar/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-sm lg:hidden"
      >
        <ul className="grid grid-cols-4">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeView === item.id;
            return (
              <li key={item.id}>
                <a
                  href={`#${item.id}`}
                  aria-current={isActive ? "page" : undefined}
                  onClick={(e) => {
                    e.preventDefault();
                    navigate(item.id);
                  }}
                  className={`relative flex min-h-[56px] flex-col items-center justify-center gap-1 px-1 text-[11px] font-medium transition-colors ${
                    isActive ? "text-accent" : "text-fg-3 hover:text-fg"
                  }`}
                >
                  {isActive && (
                    <span
                      aria-hidden
                      className="absolute left-3 right-3 top-0 h-[2px] rounded-b bg-accent"
                    />
                  )}
                  <Icon aria-hidden className="h-5 w-5" strokeWidth={isActive ? 2 : 1.75} />
                  <span className="truncate">{item.shortLabel}</span>
                  {item.badge != null && (
                    <span className="absolute right-3 top-1.5 min-w-4 rounded-full bg-neg px-1 text-center font-mono text-[10px] font-semibold leading-4 text-canvas">
                      {item.badge}
                    </span>
                  )}
                </a>
              </li>
            );
          })}
        </ul>
      </nav>

      <UpdateNotice notice={notice} onDismiss={dismiss} />
    </div>
  );
}

