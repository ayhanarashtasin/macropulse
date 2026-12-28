"use client";

import { useState } from "react";
import { ArrowRight, Minus, Plus, RefreshCw } from "lucide-react";
import type { AiBriefRecord } from "@/lib/types";
import { Button, LocalTime, PILLAR_TONE, sentenceCase, Tag } from "@/components/ui";

/** Headline and summary, shown beside the regime score or at the top of Analysis. */
export function BriefSummary({
  brief,
  onRegenerated,
  onViewAnalysis,
}: {
  brief: AiBriefRecord | null;
  onRegenerated: (next: AiBriefRecord) => void;
  onViewAnalysis?: () => void;
}) {
  const [refreshing, setRefreshing] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  async function handleRefresh() {
    setRefreshing(true);
    setStatusNote(null);
    try {
      const res = await fetch("/api/ai-brief", { method: "POST" });
      const json = await res.json();
      if (res.status === 429) {
        setStatusNote(`Just updated. Try again in ${json.retryAfterSeconds ?? 30} seconds.`);
      } else if (res.ok && json.brief) {
        onRegenerated(json.brief);
        setStatusNote("Brief updated from the latest snapshot.");
      } else {
        setStatusNote(json.error || "The brief could not be regenerated. Try again.");
      }
    } catch {
      setStatusNote("Network error. Check your connection and try again.");
    } finally {
      setRefreshing(false);
    }
  }

  if (!brief) {
    return (
      <section className="panel p-5 sm:p-6">
        <h2 className="text-sm font-medium text-fg-2">AI market brief</h2>
        <p className="mt-2 text-sm text-fg-2">The brief appears once the first data sync completes.</p>
      </section>
    );
  }

  const p = brief.payload;

  return (
    <section className="panel flex flex-col p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-medium text-fg-2">AI market brief</h2>
        <span className="rounded-md bg-raised px-2 py-0.5 font-mono text-[11px] text-fg-3">
          {brief.model}
        </span>
      </div>
      <p className="mt-2.5 text-balance text-lg font-semibold leading-snug sm:text-xl">{p.headline}</p>

      <div className="mt-3 max-w-[68ch] space-y-3 text-sm leading-relaxed text-fg-2 sm:text-[15px]">
        {p.executiveSummary.split(/\n\n+/).map((para, i) => (
          <p key={i}>{para}</p>
        ))}
      </div>

      <div className="mt-5 border-t border-line pt-4">
        <h3 className="text-sm font-medium">Watch next</h3>
        <p className="mt-1 max-w-[68ch] text-sm leading-relaxed text-fg-2">{p.whatToWatchNext}</p>
      </div>

      <div className="mt-auto pt-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <Button disabled={refreshing} onClick={handleRefresh}>
              <RefreshCw aria-hidden className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
              {refreshing ? "Updating…" : "Regenerate"}
            </Button>
            <p className="font-mono text-[11px] text-fg-3">
              <LocalTime iso={brief.createdAt} dateToo />
            </p>
          </div>
          {onViewAnalysis && (
            <button
              type="button"
              onClick={onViewAnalysis}
              className="control inline-flex items-center gap-1 rounded-md px-2 py-1 text-sm font-medium text-accent transition-opacity hover:opacity-80"
            >
              Full breakdown
              <ArrowRight aria-hidden className="h-4 w-4" />
            </button>
          )}
        </div>
        <p role="status" className="mt-2 text-[13px] text-fg-2 empty:hidden">
          {statusNote}
        </p>
      </div>
    </section>
  );
}

function PointList({ title, items, kind }: { title: string; items: string[]; kind: "tailwind" | "risk" }) {
  const Icon = kind === "tailwind" ? Plus : Minus;
  return (
    <div className="bg-surface p-5 sm:p-6">
      <h3 className="text-[15px] font-semibold">{title}</h3>
      <ul className="mt-3 space-y-2.5 text-sm leading-relaxed text-fg-2">
        {items.map((item, i) => (
          <li key={i} className="flex gap-2.5">
            <Icon
              aria-hidden
              className={`mt-1 h-3.5 w-3.5 shrink-0 ${kind === "tailwind" ? "text-pos" : "text-neg"}`}
              strokeWidth={2.5}
            />
            <span>{item}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Pillar-by-pillar reasoning plus tailwinds and risks. */
export function BriefDetail({ brief }: { brief: AiBriefRecord }) {
  const p = brief.payload;
  return (
    <div className="panel @container overflow-hidden">
      <div className="grid grid-cols-1 gap-px bg-line md:grid-cols-2">
        <PointList title="Tailwinds" items={p.keyTailwinds} kind="tailwind" />
        <PointList title="Risks" items={p.keyRisks} kind="risk" />
      </div>
      <ul className="divide-y divide-line border-t border-line">
        {p.pillarBreakdown.map((item) => (
          <li
            key={item.pillar}
            className="grid items-start gap-x-6 gap-y-3 px-5 py-4 sm:px-6 @4xl:grid-cols-[13.5rem_minmax(0,1fr)_minmax(0,19rem)]"
          >
            <div className="flex items-start justify-between gap-3 @4xl:pr-2">
              <h3 className="text-sm font-medium">{item.pillar}</h3>
              <Tag tone={PILLAR_TONE[item.status]}>{sentenceCase(item.status)}</Tag>
            </div>
            <p className="max-w-[68ch] text-sm leading-relaxed text-fg-2">{item.takeaway}</p>
            <ul className="flex flex-wrap gap-1.5 @4xl:justify-end">
              {item.citedMetrics.map((metric, i) => (
                <li
                  key={i}
                  className="rounded-md bg-raised px-2 py-1 font-mono text-[11px] text-fg-2"
                >
                  {metric}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </div>
  );
}
