"use client";

import { useMemo, useState } from "react";
import { RefreshCw, Search, Send } from "lucide-react";
import type { AlertEvent, AlertRule, RegimeSnapshot, SeriesMeta, SyncRun } from "@/lib/types";
import {
  ALERT_TONE,
  Button,
  getLiveMetric,
  LocalTime,
  SegmentedToggle,
  sentenceCase,
  Tag,
  withUnit,
  type Tone,
} from "@/components/ui";

type SystemTab = "health" | "rules" | "events";
type FeedFilter = "all" | SeriesMeta["status"];

interface RuleDraft {
  warningThreshold: string;
  criticalThreshold: string;
  cooldownHours: string;
  enabled: boolean;
}

interface Notice {
  ruleId?: string;
  text: string;
  failed?: boolean;
}

const FEED_TONE: Record<SeriesMeta["status"], Tone> = {
  ok: "pos",
  stale: "warn",
  pending: "warn",
  error: "neg",
};

const RUN_TONE: Record<SyncRun["status"], Tone> = { ok: "pos", partial: "warn", error: "neg" };

function toDraft(rule: AlertRule): RuleDraft {
  return {
    warningThreshold: String(rule.warningThreshold),
    criticalThreshold: String(rule.criticalThreshold),
    cooldownHours: String(rule.cooldownHours),
    enabled: rule.enabled,
  };
}

function parseNumber(value: string): number {
  return value.trim() === "" ? NaN : Number(value);
}

/** Full-page System Feeds & Alerts workspace rendered inside the Sidebar dashboard shell. */
export function SystemView({
  showAlerts,
  rules,
  events,
  regime,
  seriesMeta,
  syncRuns,
  onRulesUpdated,
  onFullSyncComplete,
}: {
  showAlerts: boolean;
  rules: AlertRule[];
  events: AlertEvent[];
  regime: RegimeSnapshot | null;
  seriesMeta: SeriesMeta[];
  syncRuns: SyncRun[];
  onRulesUpdated: (nextRules: AlertRule[], nextEvents: AlertEvent[]) => void;
  onFullSyncComplete: () => void;
}) {
  const [tab, setTab] = useState<SystemTab>(showAlerts ? "rules" : "health");
  const [feedFilter, setFeedFilter] = useState<FeedFilter>("all");
  const [query, setQuery] = useState("");
  const [drafts, setDrafts] = useState<Record<string, RuleDraft>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  const okCount = seriesMeta.filter((s) => s.status === "ok").length;
  const errCount = seriesMeta.filter((s) => s.status === "error").length;
  const staleCount = seriesMeta.filter((s) => s.status === "stale" || s.status === "pending").length;

  const filteredFeeds = useMemo(() => {
    const q = query.trim().toLowerCase();
    return seriesMeta.filter((s) => {
      if (feedFilter !== "all" && s.status !== feedFilter) return false;
      if (!q) return true;
      return (
        s.id.toLowerCase().includes(q) ||
        s.name.toLowerCase().includes(q) ||
        s.source.toLowerCase().includes(q)
      );
    });
  }, [feedFilter, query, seriesMeta]);

  function setDraftField<K extends keyof RuleDraft>(rule: AlertRule, field: K, value: RuleDraft[K]) {
    setDrafts((prev) => ({ ...prev, [rule.id]: { ...(prev[rule.id] ?? toDraft(rule)), [field]: value } }));
  }

  async function saveRule(rule: AlertRule) {
    const d = drafts[rule.id] ?? toDraft(rule);
    const warn = parseNumber(d.warningThreshold);
    const crit = parseNumber(d.criticalThreshold);
    const cooldown = Math.round(parseNumber(d.cooldownHours));
    if (!Number.isFinite(warn) || !Number.isFinite(crit)) {
      setNotice({ ruleId: rule.id, text: "Enter a number for both limits.", failed: true });
      return;
    }
    if (!(cooldown >= 1 && cooldown <= 168)) {
      setNotice({ ruleId: rule.id, text: "Cooldown must be between 1 and 168 hours.", failed: true });
      return;
    }

    setSavingId(rule.id);
    setNotice(null);
    try {
      const res = await fetch("/api/alerts", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: rule.id,
          warningThreshold: warn,
          criticalThreshold: crit,
          cooldownHours: cooldown,
          enabled: d.enabled,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setNotice({ ruleId: rule.id, text: json.error || "The rule could not be saved. Try again.", failed: true });
      } else {
        onRulesUpdated(json.rules, json.events);
        setDrafts(({ [rule.id]: _saved, ...rest }) => rest);
        setNotice({ ruleId: rule.id, text: "Saved. All rules were re-checked." });
      }
    } catch {
      setNotice({ ruleId: rule.id, text: "Network error. Your changes were not saved.", failed: true });
    } finally {
      setSavingId(null);
    }
  }

  async function sendTestAlert() {
    setTesting(true);
    setNotice(null);
    try {
      const res = await fetch("/api/alerts/test", { method: "POST" });
      const json = await res.json();
      if (res.ok) {
        const channels = Object.entries(json.delivery ?? {})
          .map(([k, v]) => `${k}: ${v}`)
          .join(", ");
        setNotice({ text: `Test alert sent (${channels})` });
        if (json.event) onRulesUpdated(rules, [json.event, ...events]);
      } else {
        setNotice({ text: json.error || "The test alert could not be sent.", failed: true });
      }
    } catch {
      setNotice({ text: "Network error. The test alert was not sent.", failed: true });
    } finally {
      setTesting(false);
    }
  }

  async function triggerFullSync() {
    setSyncing(true);
    setNotice(null);
    try {
      const res = await fetch("/api/cron/sync-macro", { method: "POST" });
      const json = await res.json();
      if (res.ok) {
        setNotice({
          text: `Synced ${(json.rowsUpserted ?? 0).toLocaleString()} observations. S&P 500 earnings revisions update separately, once a day.`,
        });
        onFullSyncComplete();
      } else {
        setNotice({ text: json.error || "The sync failed. Try again.", failed: true });
      }
    } catch {
      setNotice({ text: "Network error. The sync did not finish.", failed: true });
    } finally {
      setSyncing(false);
    }
  }

  return (
    <div className="flex flex-col gap-5">
      {/* Top status summary strip */}
      <div className="panel overflow-hidden">
        <div className="grid grid-cols-2 gap-px bg-line sm:grid-cols-4">
          <div className="bg-surface p-4">
            <p className="text-xs text-fg-3">Total series</p>
            <p className="mt-1 font-mono text-2xl font-semibold">{seriesMeta.length}</p>
          </div>
          <div className="bg-surface p-4">
            <p className="text-xs text-fg-3">Healthy feeds</p>
            <p className="mt-1 font-mono text-2xl font-semibold text-pos">{okCount}</p>
          </div>
          <div className="bg-surface p-4">
            <p className="text-xs text-fg-3">Pending / stale</p>
            <p className={`mt-1 font-mono text-2xl font-semibold ${staleCount > 0 ? "text-warn" : ""}`}>
              {staleCount}
            </p>
          </div>
          <div className="bg-surface p-4">
            <p className="text-xs text-fg-3">Errors</p>
            <p className={`mt-1 font-mono text-2xl font-semibold ${errCount > 0 ? "text-neg" : ""}`}>
              {errCount}
            </p>
          </div>
        </div>
      </div>

      {/* Tabs (shown only when alerts feature flag is active) + Action bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {showAlerts ? (
          <SegmentedToggle
            label="System view tabs"
            value={tab}
            onChange={setTab}
            options={[
              { id: "rules", label: `Rules (${rules.length})` },
              { id: "events", label: `History (${events.length})` },
              { id: "health", label: `Data feeds (${seriesMeta.length})` },
            ]}
          />
        ) : (
          <p className="text-sm text-fg-2">
            Live sync status for FRED, ECB, Bank of Japan, PBOC, Bank of England, FX, and consensus feeds.
          </p>
        )}

        <div className="flex flex-wrap gap-2">
          {showAlerts && tab === "rules" && (
            <Button disabled={testing} onClick={sendTestAlert}>
              <Send aria-hidden className="h-4 w-4" />
              {testing ? "Sending…" : "Send test alert"}
            </Button>
          )}
          <Button variant={tab === "health" ? "primary" : "secondary"} disabled={syncing} onClick={triggerFullSync}>
            <RefreshCw aria-hidden className={`h-4 w-4 ${syncing ? "animate-spin" : ""}`} />
            {syncing ? "Syncing…" : "Sync feeds"}
          </Button>
        </div>
      </div>

      {notice && !notice.ruleId && (
        <p
          role="status"
          className={`rounded-lg px-4 py-3 text-sm ${notice.failed ? "bg-neg-soft text-neg" : "bg-pos-soft text-pos"}`}
        >
          {notice.text}
        </p>
      )}

      {/* DATA FEEDS PANEL */}
      {tab === "health" && (
        <div className="flex flex-col gap-5">
          <section className="panel overflow-hidden">
            <div className="flex flex-col gap-3 border-b border-line p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="relative flex-1 sm:max-w-xs">
                <Search
                  aria-hidden
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-3"
                />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search series or source"
                  aria-label="Search data feeds"
                  className="field pl-9 placeholder:text-fg-3"
                />
              </div>

              <SegmentedToggle
                label="Filter feeds by status"
                value={feedFilter}
                onChange={setFeedFilter}
                options={[
                  { id: "all", label: "All" },
                  { id: "ok", label: "OK" },
                  { id: "stale", label: "Stale" },
                  { id: "error", label: "Error" },
                ]}
              />
            </div>

            {filteredFeeds.length === 0 ? (
              <p className="px-5 py-10 text-center text-sm text-fg-3">No feeds match that filter.</p>
            ) : (
              <>
                {/* Mobile stacked cards */}
                <ul className="divide-y divide-line md:hidden">
                  {filteredFeeds.map((s) => (
                    <li key={s.id} className="space-y-1.5 p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-medium">{s.name}</p>
                          <p className="font-mono text-xs text-fg-3">{s.id}</p>
                        </div>
                        <Tag tone={FEED_TONE[s.status]}>{s.status === "ok" ? "OK" : sentenceCase(s.status)}</Tag>
                      </div>
                      <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 text-xs text-fg-2">
                        <span>{s.source}</span>
                        <span className="font-mono text-fg-3">Latest: {s.latestObsDate ?? "—"}</span>
                      </div>
                      {s.errorMessage && <p className="text-xs text-neg">{s.errorMessage}</p>}
                    </li>
                  ))}
                </ul>

                {/* Desktop / tablet table */}
                <div className="hidden overflow-x-auto md:block">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-line bg-raised/50 text-xs text-fg-3">
                      <tr>
                        <th scope="col" className="px-5 py-2.5 font-medium">Series</th>
                        <th scope="col" className="px-4 py-2.5 font-medium">Source</th>
                        <th scope="col" className="px-4 py-2.5 font-medium">Cadence</th>
                        <th scope="col" className="px-4 py-2.5 font-medium">Latest date</th>
                        <th scope="col" className="px-5 py-2.5 text-right font-medium">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {filteredFeeds.map((s) => (
                        <tr key={s.id} className="align-top transition-colors hover:bg-raised/40">
                          <td className="px-5 py-3">
                            <div className="font-medium text-fg">{s.name}</div>
                            <div className="font-mono text-xs text-fg-3">{s.id}</div>
                            {s.errorMessage && <div className="mt-1 text-xs text-neg">{s.errorMessage}</div>}
                          </td>
                          <td className="px-4 py-3 text-fg-2">{s.source}</td>
                          <td className="px-4 py-3 capitalize text-fg-3">{s.frequency}</td>
                          <td className="whitespace-nowrap px-4 py-3 font-mono text-xs text-fg-2">
                            {s.latestObsDate ?? "—"}
                          </td>
                          <td className="px-5 py-3 text-right">
                            <Tag tone={FEED_TONE[s.status]}>{s.status === "ok" ? "OK" : sentenceCase(s.status)}</Tag>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>

          {syncRuns.length > 0 && (
            <section className="panel overflow-hidden">
              <h3 className="border-b border-line px-5 py-3 text-[15px] font-semibold">Recent sync runs</h3>
              <ul className="divide-y divide-line text-sm">
                {syncRuns.slice(0, 8).map((run) => (
                  <li key={run.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 px-5 py-3">
                    <span className="font-mono text-[13px] font-medium">{run.jobName}</span>
                    <span className="flex flex-wrap items-center gap-3 text-xs text-fg-3">
                      <span className="font-mono">
                        {run.rowsUpserted.toLocaleString()} {run.rowsUpserted === 1 ? "row" : "rows"}
                      </span>
                      <LocalTime iso={run.finishedAt} dateToo />
                      <Tag tone={RUN_TONE[run.status]}>{run.status === "ok" ? "OK" : sentenceCase(run.status)}</Tag>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}

      {/* ALERT RULES PANEL (active when SHOW_ALERTS = true) */}
      {showAlerts && tab === "rules" && (
        <section className="panel overflow-hidden">
          <ul className="divide-y divide-line">
            {rules.map((rule) => {
              const saved = toDraft(rule);
              const draft = drafts[rule.id] ?? saved;
              const dirty = (Object.keys(saved) as Array<keyof RuleDraft>).some((k) => draft[k] !== saved[k]);
              const ruleNotice = notice?.ruleId === rule.id ? notice : null;
              return (
                <li key={rule.id} className="p-5">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <h3 className="flex flex-wrap items-center gap-2 text-[15px] font-medium">
                        {rule.name}
                        {rule.enabled ? (
                          <Tag tone={ALERT_TONE[rule.currentState]}>{sentenceCase(rule.currentState)}</Tag>
                        ) : (
                          <Tag tone="neutral">Off</Tag>
                        )}
                      </h3>
                      <p className="mt-1 text-[13px] text-fg-3">
                        Now <span className="font-mono">{withUnit(getLiveMetric(regime, rule.metricKey), rule.unit)}</span>.
                        Alerts at or {rule.comparator === "gte" ? "above" : "below"} limit, buffer{" "}
                        <span className="font-mono">{withUnit(rule.hysteresisBuffer, rule.unit)}</span>.
                      </p>
                    </div>
                    <label className="control flex shrink-0 cursor-pointer items-center gap-2 text-sm text-fg-2">
                      <input
                        type="checkbox"
                        checked={draft.enabled}
                        onChange={(e) => setDraftField(rule, "enabled", e.target.checked)}
                        className="h-4 w-4 accent-accent"
                      />
                      Enabled
                    </label>
                  </div>

                  <form
                    noValidate
                    className="mt-3 grid grid-cols-2 items-end gap-3 sm:grid-cols-[1fr_1fr_1fr_auto]"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void saveRule(rule);
                    }}
                  >
                    {(
                      [
                        ["warningThreshold", `Warning (${rule.unit})`],
                        ["criticalThreshold", `Critical (${rule.unit})`],
                        ["cooldownHours", "Cooldown (hrs)"],
                      ] as const
                    ).map(([field, label]) => (
                      <label key={field} className="text-[13px] text-fg-2">
                        {label}
                        <input
                          type="number"
                          inputMode="decimal"
                          step={field === "cooldownHours" ? 1 : "any"}
                          value={draft[field]}
                          onChange={(e) => setDraftField(rule, field, e.target.value)}
                          className="field mt-1 font-mono"
                        />
                      </label>
                    ))}
                    <Button type="submit" variant="primary" disabled={!dirty || savingId === rule.id}>
                      {savingId === rule.id ? "Saving…" : "Save"}
                    </Button>
                  </form>
                  <p
                    role="status"
                    className={`mt-2 text-[13px] empty:hidden ${ruleNotice?.failed ? "text-neg" : "text-pos"}`}
                  >
                    {ruleNotice?.text}
                  </p>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* ALERT HISTORY PANEL */}
      {showAlerts && tab === "events" && (
        <section className="panel overflow-hidden">
          {events.length === 0 ? (
            <p className="px-5 py-10 text-center text-sm text-fg-3">
              No alerts yet. When a reading crosses a limit, it is logged here.
            </p>
          ) : (
            <ul className="divide-y divide-line">
              {events.map((ev) => (
                <li key={ev.id} className="p-5">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                    <h3 className="text-sm font-medium">{ev.ruleName ?? ev.ruleId}</h3>
                    <span className="font-mono text-xs text-fg-3">
                      <LocalTime iso={ev.createdAt} dateToo />
                    </span>
                  </div>
                  <p className="mt-1 whitespace-pre-line text-sm leading-relaxed text-fg-2">{ev.message}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-fg-3">
                    <Tag tone={ALERT_TONE[ev.newState]}>
                      {ev.prevState === ev.newState
                        ? sentenceCase(ev.newState)
                        : `${sentenceCase(ev.prevState)} to ${sentenceCase(ev.newState)}`}
                    </Tag>
                    {Object.entries(ev.deliveryStatus ?? {}).map(([channel, status]) => (
                      <span key={channel} className="font-mono">
                        {channel}: {status}
                      </span>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
