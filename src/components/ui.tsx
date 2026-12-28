"use client";

import { useEffect, useState } from "react";
import type { AlertState, PillarScore, RegimeSnapshot, RegimeVerdict } from "@/lib/types";

export type Tone = "pos" | "warn" | "neg" | "accent" | "neutral";

const TAG_CLASS: Record<Tone, string> = {
  pos: "bg-pos-soft text-pos",
  warn: "bg-warn-soft text-warn",
  neg: "bg-neg-soft text-neg",
  accent: "bg-accent-soft text-accent",
  neutral: "bg-raised text-fg-2",
};

export const TEXT_CLASS: Record<Tone, string> = {
  pos: "text-pos",
  warn: "text-warn",
  neg: "text-neg",
  accent: "text-accent",
  neutral: "text-fg-2",
};

export const VERDICT_TONE: Record<RegimeVerdict, Tone> = {
  FAVORABLE: "pos",
  MIXED: "accent",
  CAUTIOUS: "warn",
  UNFAVORABLE: "neg",
};

export const PILLAR_TONE: Record<PillarScore["status"], Tone> = {
  BULLISH: "pos",
  NEUTRAL: "neutral",
  BEARISH: "neg",
};

export const ALERT_TONE: Record<AlertState, Tone> = {
  OK: "pos",
  WARNING: "warn",
  CRITICAL: "neg",
};

export function sentenceCase(value: string): string {
  return value === "OK" ? value : value.charAt(0).toUpperCase() + value.slice(1).toLowerCase();
}

export function signed(value: number | null | undefined, digits: number, suffix = ""): string {
  if (value == null) return "—";
  const sign = value > 0 ? "+" : value < 0 ? "−" : "";
  return `${sign}${Math.abs(value).toFixed(digits)}${suffix}`;
}

export function withUnit(value: number | null, unit: string): string {
  if (value == null) return "—";
  return unit === "%" ? `${value}%` : `${value} ${unit}`;
}

export function getLiveMetric(regime: RegimeSnapshot | null, metricKey: string): number | null {
  if (!regime) return null;
  if (metricKey === "compositeScore") return regime.compositeScore;
  const raw = (regime.metrics as unknown as Record<string, unknown>)[metricKey];
  return typeof raw === "number" ? raw : null;
}

export function Tag({ tone, children }: { tone: Tone; children: React.ReactNode }) {
  return (
    <span className={`inline-flex items-center whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-medium ${TAG_CLASS[tone]}`}>
      {children}
    </span>
  );
}

export function Button({
  variant = "secondary",
  className = "",
  ...props
}: React.ComponentProps<"button"> & { variant?: "primary" | "secondary" }) {
  const look =
    variant === "primary"
      ? "bg-fg text-canvas hover:opacity-90"
      : "border border-line-strong bg-surface text-fg hover:bg-raised";
  return (
    <button
      type="button"
      className={`control inline-flex h-9 items-center justify-center gap-2 whitespace-nowrap rounded-lg px-3.5 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${look} ${className}`}
      {...props}
    />
  );
}

export function IconButton({
  label,
  className = "",
  ...props
}: Omit<React.ComponentProps<"button">, "aria-label"> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={`control control-square inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-fg-2 transition-colors hover:bg-raised hover:text-fg disabled:opacity-50 ${className}`}
      {...props}
    />
  );
}

export function ToggleButton({
  pressed,
  onToggle,
  children,
}: {
  pressed: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onToggle}
      className={`control inline-flex h-8 items-center whitespace-nowrap rounded-lg border px-3 text-[13px] font-medium transition-colors ${
        pressed
          ? "border-accent/50 bg-accent-soft text-accent"
          : "border-line bg-surface text-fg-2 hover:border-line-strong hover:text-fg"
      }`}
    >
      {children}
    </button>
  );
}

export function SegmentedToggle<T extends string>({
  label,
  options,
  value,
  onChange,
  className = "",
}: {
  label: string;
  options: Array<{ id: T; label: string }>;
  value: T;
  onChange: (next: T) => void;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={`no-scrollbar inline-flex max-w-full overflow-x-auto rounded-lg border border-line bg-canvas p-0.5 ${className}`}
    >
      {options.map((opt) => {
        const active = opt.id === value;
        return (
          <button
            key={opt.id}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(opt.id)}
            className={`control control-square h-7 shrink-0 whitespace-nowrap rounded-md px-2.5 text-xs font-medium transition-colors sm:px-3 sm:text-[13px] ${
              active ? "bg-surface text-fg ring-1 ring-line-strong/60" : "text-fg-3 hover:text-fg"
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

/** Renders UTC on the server, then the viewer's local time, so hydration always matches. */
export function LocalTime({ iso, dateToo = false }: { iso: string; dateToo?: boolean }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  let text = `${dateToo ? `${iso.slice(0, 10)} ` : ""}${iso.slice(11, 16)} UTC`;
  if (mounted) {
    const d = new Date(iso);
    text = dateToo
      ? d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })
      : d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  }
  return <time dateTime={iso}>{text}</time>;
}
