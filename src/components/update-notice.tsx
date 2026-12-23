"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Bell, X } from "lucide-react";
import { IconButton, LocalTime, signed } from "@/components/ui";
import type { AiBriefRecord, MacroMetricsSnapshot, RegimeSnapshot } from "@/lib/types";

const STORAGE_KEY = "macropulse-last-seen";
const HISTORY_KEY = "macropulse-updates";
const HISTORY_LIMIT = 50;
const VISIBLE_MS = 12_000;

interface TrackedMetric {
  key: string;
  label: string;
  value: keyof MacroMetricsSnapshot;
  date: keyof MacroMetricsSnapshot;
  format: (v: number) => string;
  /** Monthly releases are news even when the figure repeats. */
  monthly?: boolean;
}

const pct = (v: number) => `${v.toFixed(2)}%`;

// Live prices and derived 20-day changes are left out: they move without a new release.
const TRACKED: TrackedMetric[] = [
  { key: "cpi", label: "CPI inflation", value: "cpiYoY", date: "cpiDate", format: pct, monthly: true },
  { key: "pce", label: "Core PCE", value: "corePceYoY", date: "corePceDate", format: pct, monthly: true },
  { key: "fed", label: "Fed funds rate", value: "fedFundsRate", date: "fedFundsDate", format: pct },
  { key: "realYield", label: "10-year real yield", value: "realYield10y", date: "realYield10yDate", format: pct },
  { key: "hySpread", label: "High-yield spread", value: "hySpreadBps", date: "hySpreadDate", format: (v) => `${v} bps` },
  { key: "eri", label: "Earnings revisions", value: "eriLatest", date: "eriDate", format: (v) => signed(v * 100, 1, "%") },
  { key: "m2", label: "Global real M2", value: "globalRealM2Trillions", date: "globalM2Date", format: (v) => `$${v.toFixed(1)}T`, monthly: true },
];

interface Baseline {
  metrics: Record<string, { value: number; date: string | null }>;
  briefAt: string | null;
}

interface Change {
  key: string;
  label: string;
  /** Undefined when there is no earlier figure to compare, as for a new brief. */
  from?: string;
  to: string;
}

interface Notice {
  title: string;
  changes: Change[];
}

interface UpdateEntry {
  /** When this browser first saw the change. */
  at: string;
  changes: Change[];
  read: boolean;
}

function toBaseline(regime: RegimeSnapshot | null, brief: AiBriefRecord | null): Baseline {
  const metrics: Baseline["metrics"] = {};
  for (const t of TRACKED) {
    const value = regime?.metrics[t.value];
    const date = regime?.metrics[t.date];
    if (typeof value === "number") metrics[t.key] = { value, date: typeof date === "string" ? date : null };
  }
  return { metrics, briefAt: brief?.createdAt ?? null };
}

function findChanges(prev: Baseline, next: Baseline, brief: AiBriefRecord | null): Change[] {
  const changes: Change[] = [];
  for (const t of TRACKED) {
    const before = prev.metrics[t.key];
    const after = next.metrics[t.key];
    if (!before || !after) continue;
    const from = t.format(before.value);
    const to = t.format(after.value);
    if (from !== to || (t.monthly && before.date !== after.date)) {
      changes.push({ key: t.key, label: t.label, from, to });
    }
  }
  if (brief && next.briefAt !== prev.briefAt) {
    changes.push({ key: "brief", label: "New AI brief", to: brief.headline });
  }
  return changes;
}

function readStored(): Baseline | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    return parsed && typeof parsed.metrics === "object" && parsed.metrics ? (parsed as Baseline) : null;
  } catch {
    return null;
  }
}

function store(baseline: Baseline) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(baseline));
  } catch {
    // Storage blocked: updates are still announced during this visit
  }
}

function readHistory(): UpdateEntry[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((e) => typeof e?.at === "string" && Array.isArray(e.changes)) : [];
  } catch {
    return [];
  }
}

function storeHistory(entries: UpdateEntry[]) {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(entries));
  } catch {
    // Storage blocked: the list still works during this visit
  }
}

function addEntry(entries: UpdateEntry[], changes: Change[]): UpdateEntry[] {
  // A second open tab sees the same update moments later; list it once
  const latest = entries[0];
  const isRepeat =
    latest &&
    Date.now() - Date.parse(latest.at) < 10 * 60_000 &&
    JSON.stringify(latest.changes) === JSON.stringify(changes);
  if (isRepeat) return entries;
  return [{ at: new Date().toISOString(), changes, read: false }, ...entries].slice(0, HISTORY_LIMIT);
}

/** Compares each data load with the last one seen, including the last visit. */
export function useDataUpdates(regime: RegimeSnapshot | null, brief: AiBriefRecord | null) {
  const seen = useRef<Baseline | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [history, setHistory] = useState<UpdateEntry[]>([]);

  // Load the saved list, and follow changes made in other tabs
  useEffect(() => {
    setHistory(readHistory());
    const onStorage = (e: StorageEvent) => {
      if (e.key === HISTORY_KEY) setHistory(readHistory());
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  useEffect(() => {
    const next = toBaseline(regime, brief);
    const firstLoad = seen.current === null;
    const prev = seen.current ?? readStored();
    // Keep the last known figure if a feed is temporarily missing one
    const merged: Baseline = {
      metrics: { ...prev?.metrics, ...next.metrics },
      briefAt: next.briefAt ?? prev?.briefAt ?? null,
    };
    seen.current = merged;
    store(merged);
    if (!prev) return; // First visit: nothing to compare with

    const changes = findChanges(prev, next, brief);
    if (changes.length === 0) return;
    const entries = addEntry(readHistory(), changes);
    storeHistory(entries);
    setHistory(entries);
    setNotice((open) => {
      if (!open) return { title: firstLoad ? "Changed since your last visit" : "New data", changes };
      // Fold into the open notice, keeping the oldest "from" figure
      const byKey = new Map(open.changes.map((c) => [c.key, c]));
      for (const c of changes) byKey.set(c.key, { ...c, from: byKey.get(c.key)?.from ?? c.from });
      return { ...open, changes: [...byKey.values()] };
    });
  }, [regime, brief]);

  /** Marks a brief the viewer generated themselves as already seen. */
  const acknowledgeBrief = useCallback((next: AiBriefRecord) => {
    if (!seen.current) return;
    seen.current = { ...seen.current, briefAt: next.createdAt };
    store(seen.current);
  }, []);

  const dismiss = useCallback(() => setNotice(null), []);

  const markAllRead = useCallback(() => {
    setHistory((prev) => {
      const next = prev.map((e) => (e.read ? e : { ...e, read: true }));
      storeHistory(next);
      return next;
    });
  }, []);

  return { notice, dismiss, acknowledgeBrief, history, markAllRead };
}

function ChangeList({ changes }: { changes: Change[] }) {
  return (
    <ul className="mt-1 space-y-1.5 text-sm">
      {changes.map((c) =>
        c.from === undefined ? (
          <li key={c.key}>
            <span className="text-fg-2">{c.label}:</span> <span className="font-medium">{c.to}</span>
          </li>
        ) : (
          <li key={c.key} className="flex items-baseline justify-between gap-4">
            <span className="text-fg-2">{c.label}</span>
            <span className="whitespace-nowrap font-medium">
              {c.from === c.to ? (
                <>
                  {c.to} <span className="font-normal text-fg-3">unchanged</span>
                </>
              ) : (
                <>
                  <span className="font-normal text-fg-3">
                    {c.from}
                    <span aria-hidden> → </span>
                    <span className="sr-only"> to </span>
                  </span>
                  {c.to}
                </>
              )}
            </span>
          </li>
        ),
      )}
    </ul>
  );
}

export function UpdateNotice({ notice, onDismiss }: { notice: Notice | null; onDismiss: () => void }) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [tabHidden, setTabHidden] = useState(false);

  useEffect(() => {
    const sync = () => setTabHidden(document.hidden);
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, []);

  // A closed notice never fires mouseleave or blur, so clear both for the next one
  useEffect(() => {
    if (notice) return;
    setHovered(false);
    setFocused(false);
  }, [notice]);

  // Never times out while being read, or while the tab is in the background
  const paused = hovered || focused || tabHidden;
  useEffect(() => {
    if (!notice || paused) return;
    const timer = setTimeout(onDismiss, VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [notice, paused, onDismiss]);

  return (
    <div
      role="status"
      className="pointer-events-none fixed inset-x-4 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-40 sm:left-auto sm:w-96 lg:bottom-4"
    >
      {notice && (
        <div
          onMouseEnter={() => setHovered(true)}
          onMouseLeave={() => setHovered(false)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          className="update-notice pointer-events-auto rounded-lg border border-line-strong bg-surface p-4 shadow-lg"
        >
          <div className="flex items-start justify-between gap-3">
            <p className="text-[15px] font-semibold">{notice.title}</p>
            <IconButton label="Dismiss" onClick={onDismiss} className="-mr-2 -mt-2">
              <X aria-hidden className="h-4 w-4" />
            </IconButton>
          </div>
          <ChangeList changes={notice.changes} />
        </div>
      )}
    </div>
  );
}

/** Bell button with an unread count that opens the list of past data changes. */
export function UpdatesButton({
  history,
  onOpen,
  onRead,
}: {
  history: UpdateEntry[];
  onOpen: () => void;
  onRead: () => void;
}) {
  const unread = history.filter((e) => !e.read).length;
  const label = unread > 0 ? `Notifications, ${unread} new` : "Notifications";
  const panelId = useId();
  const titleId = `${panelId}-title`;

  return (
    <>
      <IconButton label={label} popoverTarget={panelId} className="relative">
        <Bell aria-hidden className="h-4 w-4" />
        {unread > 0 && (
          <span
            aria-hidden
            className="absolute right-0 top-0 min-w-4 rounded-full bg-accent px-1 text-center text-[11px] font-semibold leading-4 text-canvas"
          >
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </IconButton>

      {/* Native popover: Escape and outside clicks close it, and focus returns to the bell */}
      <div
        id={panelId}
        popover="auto"
        role="dialog"
        aria-labelledby={titleId}
        className="updates-panel"
        onToggle={(e) => {
          // Marked read on close, so new items stay highlighted while the list is open
          if (e.newState === "open") onOpen();
          else onRead();
        }}
      >
        <h2 id={titleId} className="border-b border-line px-4 py-3 text-[15px] font-semibold">
          Data changes
        </h2>
        {history.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm leading-relaxed text-fg-3">
            No changes yet. When a new figure is published, it is listed here.
          </p>
        ) : (
          <ul tabIndex={0} aria-labelledby={titleId} className="max-h-[min(28rem,65dvh)] divide-y divide-line overflow-y-auto -outline-offset-2">
            {history.map((entry) => (
              <li key={entry.at} className={`px-4 py-3 ${entry.read ? "" : "bg-accent-soft"}`}>
                <p className="flex justify-between text-xs text-fg-3">
                  <LocalTime iso={entry.at} dateToo />
                  {!entry.read && <span className="font-medium text-accent">New</span>}
                </p>
                <ChangeList changes={entry.changes} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
