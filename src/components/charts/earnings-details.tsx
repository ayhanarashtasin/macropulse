"use client";

import { useMemo, useState } from "react";
import { X } from "lucide-react";
import { Button, IconButton, signed } from "@/components/ui";
import { ERI_IMPORT_LIMIT, parseOfficialEriCsv } from "@/lib/eri-history";
import type { SectorBreadth } from "@/lib/ingestors/eri";

const GROUPS = [
  ["up", "Up", "text-pos"],
  ["down", "Down", "text-neg"],
  ["flat", "Flat", "text-fg-2"],
  ["unavailable", "Unavailable", "text-warn"],
] as const;

export function SectorCoverage({ sectors }: { sectors: SectorBreadth[] }) {
  const [selected, setSelected] = useState("");
  const covered = sectors.filter((s) => s.symbols);
  if (!covered.length) return null;
  const missing = covered.flatMap((s) => s.symbols!.unavailable);
  const current = covered.find((s) => s.sector === selected)
    ?? covered.find((s) => s.symbols!.unavailable.length) ?? covered[0];
  return (
    <div className="mt-2 space-y-2 border-t border-line pt-3 text-[13px] text-fg-2">
      {missing.length > 0 && (
        <p className="leading-relaxed">
          <span className="font-medium text-warn">{missing.length} unavailable</span>
          {" · "}{missing.join(", ")}. Excluded from the calculation.
        </p>
      )}
      <details>
        <summary className="cursor-pointer select-none font-medium text-accent">Companies by sector</summary>
        <div className="panel-inset mt-3 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <select
              aria-label="Company sector"
              value={current.sector}
              onChange={(e) => setSelected(e.target.value)}
              className="field min-w-0 max-w-full !w-auto text-sm"
            >
              {[...covered].sort((a, b) => a.sector.localeCompare(b.sector)).map((s) => (
                <option key={s.sector} value={s.sector}>{s.sector}</option>
              ))}
            </select>
            <span className="font-mono text-xs">{current.total} of {current.total + current.symbols!.unavailable.length} covered</span>
          </div>
          <dl className="mt-2 divide-y divide-line" aria-live="polite">
            {GROUPS.map(([key, label, color]) => {
              const symbols = current.symbols![key];
              return (
                <div key={key} className="grid gap-1 py-2 sm:grid-cols-[7.5rem_1fr] sm:gap-3">
                  <dt className={`font-medium ${color}`}>{label} · {symbols.length}</dt>
                  <dd className="font-mono text-xs leading-5">{symbols.join(", ") || "—"}</dd>
                </div>
              );
            })}
          </dl>
          <p className="mt-1 text-xs leading-relaxed text-fg-3">
            Each company counts once. Equal numbers of upward and downward revisions count as flat.
          </p>
        </div>
      </details>
    </div>
  );
}

export function EarningsImport({ id, onClose, onImported }: {
  id: string;
  onClose: () => void;
  onImported: () => void;
}) {
  const [csv, setCsv] = useState("");
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [needsSecret, setNeedsSecret] = useState(false);
  const [secret, setSecret] = useState("");
  const preview = useMemo(() => {
    if (!csv.trim()) return null;
    try {
      const points = parseOfficialEriCsv(csv);
      const last = points[points.length - 1];
      const span = points.length > 1 ? `${points.length.toLocaleString("en-US")} rows · ${points[0].obsDate} to ${last.obsDate}` : last.obsDate;
      return { valid: true, text: `${span} · Last value in file ${signed(last.value * 100, 2, "%")}` };
    } catch (err) {
      return { valid: false, text: err instanceof Error ? err.message : "Invalid data." };
    }
  }, [csv]);

  async function readFile(file: File) {
    setMessage("");
    setCsv("");
    if (file.size > ERI_IMPORT_LIMIT) {
      setMessage("Use an aggregate CSV under 1 MB. Individual security files are incompatible.");
      return;
    }
    try {
      setCsv(await file.text());
    } catch {
      setMessage("Unable to read this file.");
    }
  }

  async function submit() {
    if (!preview?.valid || loading) return;
    setLoading(true);
    setMessage("");
    try {
      const res = await fetch("/api/eri/import", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(secret ? { "x-admin-secret": secret } : {}) },
        body: JSON.stringify({ csv }),
      });
      const result = await res.json();
      if (res.status === 401) {
        setNeedsSecret(true);
        setMessage("Enter the admin secret to import history.");
      } else if (!res.ok) {
        setMessage(result.error || "Import failed.");
      } else {
        const { rowsImported, skipped } = result;
        setMessage(`Added ${rowsImported} ${rowsImported === 1 ? "reading" : "readings"}. Kept ${skipped} existing ${skipped === 1 ? "date" : "dates"}.`);
        setCsv("");
        setSecret("");
        setNeedsSecret(false);
        if (result.rowsImported) onImported();
      }
    } catch {
      setMessage("Could not reach the import service.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div id={id} className="panel-inset mb-4 space-y-3 p-4 text-[13px] text-fg-2">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id + "-csv"} className="font-medium text-fg">Import S&amp;P 500 earnings history</label>
        <IconButton label="Close import" onClick={onClose} disabled={loading}><X aria-hidden className="h-4 w-4" /></IconButton>
      </div>
      <p>Use one row per date for four-week net revisions across S&amp;P 500 companies. Existing dates are preserved.</p>
      <p className="break-words text-xs leading-relaxed">
        Use <code>date,value</code> for decimals from −1 to 1, <code>date,percent</code> for percentages, or <code>date,up,down,flat,unavailable</code> for company counts.
      </p>
      <input
        type="file" accept=".csv,text/csv" aria-label="Choose earnings history CSV"
        className="block w-full min-w-0 cursor-pointer text-xs file:mr-3 file:rounded-lg file:border file:border-line-strong file:px-3 file:py-2 file:text-fg"
        disabled={loading}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void readFile(file);
          e.target.value = "";
        }}
      />
      <textarea
        id={id + "-csv"} aria-describedby={id + "-help"} value={csv} disabled={loading}
        onChange={(e) => { setMessage(""); setCsv(e.target.value); }}
        rows={4} spellCheck={false} placeholder={"date,value\n1997-01-03,-0.08\n1997-01-10,0.04"}
        className="field font-mono placeholder:text-fg-3"
      />
      {needsSecret && <input type="password" className="field" value={secret} aria-label="Admin secret" autoComplete="off"
        placeholder="Admin secret" onChange={(e) => setSecret(e.target.value)} />}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p id={id + "-help"} role="status" className={preview && !preview.valid ? "text-warn" : ""}>
          {message || preview?.text || "Select a CSV or paste rows for a preview."}
        </p>
        <Button variant="primary" disabled={loading || !preview?.valid || (needsSecret && !secret)} onClick={submit}>
          {loading ? "Importing…" : "Import rows"}
        </Button>
      </div>
    </div>
  );
}
