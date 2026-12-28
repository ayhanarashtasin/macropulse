import { gunzipSync } from "node:zlib";
import { getObservations, markSeriesError, upsertObservations } from "@/db/store";
import { BUNDLED_SP500_DATE, bundledSp500Companies, loadSp500Companies, type Sp500Company } from "@/lib/ingestors/sp500";
import { findCoverageProblem, isCount, MIN_COVERAGE, scanRevisions, type CompanyRevisionRow } from "./eri-scan";
import type { Observation } from "@/lib/types";

export { FeedRefusedError, findCoverageProblem, parseNasdaqRevisions, scanRevisions, type CompanyRevisionRow } from "./eri-scan";
export { parseOfficialEriCsv } from "@/lib/eri-history";

export interface SectorBreadth {
  sector: string;
  total: number;
  /** Only covered companies enter total. Older scans have no per-company detail. */
  symbols?: Record<"up" | "down" | "flat" | "unavailable", string[]>;
  upCompanies: number;
  downCompanies: number;
  flatCompanies: number;
  totalUpRevs: number;
  totalDownRevs: number;
  eri: number; // (up - down) / total in [-1, 1]
}

type ScannedSector = SectorBreadth & { symbols: NonNullable<SectorBreadth["symbols"]> };

export interface EriScanResult {
  obsDate: string;
  eri: number; // (companies up - companies down) / covered companies
  revisionRatioEri: number; // (TotalUp - TotalDown) / (TotalUp + TotalDown)
  basketSize: number;
  universeSize: number;
  upCompanies: number;
  downCompanies: number;
  flatCompanies: number;
  totalUpRevs: number;
  totalDownRevs: number;
  sectors: SectorBreadth[];
  source: string;
}

export function computeEriFromRevisions(
  rows: CompanyRevisionRow[],
  obsDate = new Date().toISOString().slice(0, 10),
  source = "Nasdaq analyst consensus, S&P 500 companies",
  universe: Sp500Company[] = rows,
): EriScanResult {
  const bySector = new Map<string, ScannedSector>();
  const bySymbol = new Map(rows.map((row) => [row.symbol, row]));

  let upCompanies = 0;
  let downCompanies = 0;
  let flatCompanies = 0;
  let totalUpRevs = 0;
  let totalDownRevs = 0;

  // Walk the entire roster, including symbols that timed out or had no estimates.
  for (const { symbol, sector } of universe) {
    const bucket: ScannedSector = bySector.get(sector) ?? {
      sector, total: 0, upCompanies: 0, downCompanies: 0, flatCompanies: 0,
      totalUpRevs: 0, totalDownRevs: 0, eri: 0,
      symbols: { up: [], down: [], flat: [], unavailable: [] },
    };
    bySector.set(sector, bucket);
    const r = bySymbol.get(symbol);
    if (!r) {
      bucket.symbols.unavailable.push(symbol);
      continue;
    }
    bucket.total += 1;
    bucket.totalUpRevs += r.up4w;
    bucket.totalDownRevs += r.down4w;
    totalUpRevs += r.up4w;
    totalDownRevs += r.down4w;

    if (r.up4w > r.down4w) {
      bucket.symbols.up.push(symbol);
      bucket.upCompanies += 1;
      upCompanies += 1;
    } else if (r.down4w > r.up4w) {
      bucket.symbols.down.push(symbol);
      bucket.downCompanies += 1;
      downCompanies += 1;
    } else {
      bucket.symbols.flat.push(symbol);
      bucket.flatCompanies += 1;
      flatCompanies += 1;
    }
  }

  const basketSize = upCompanies + downCompanies + flatCompanies;
  const eri = basketSize > 0 ? Number(((upCompanies - downCompanies) / basketSize).toFixed(4)) : 0;
  const revDenom = totalUpRevs + totalDownRevs;
  const revisionRatioEri = revDenom > 0 ? Number(((totalUpRevs - totalDownRevs) / revDenom).toFixed(4)) : 0;

  const sectors = [...bySector.values()];
  for (const sector of sectors) {
    const { upCompanies, downCompanies, total, symbols } = sector;
    sector.eri = total ? Number(((upCompanies - downCompanies) / total).toFixed(4)) : 0;
    for (const group of Object.values(symbols)) group.sort();
  }
  sectors.sort((a, b) => b.eri - a.eri || a.sector.localeCompare(b.sector));

  return {
    obsDate,
    eri,
    revisionRatioEri,
    basketSize,
    universeSize: universe.length,
    upCompanies,
    downCompanies,
    flatCompanies,
    totalUpRevs,
    totalDownRevs,
    sectors,
    source,
  };
}

export class DatedScanError extends Error {}

/** Use one data point per day. A live scan takes precedence over any imported history. */
export function comparableEriReadings(
  observations: Observation[],
  archive: Observation[] = [],
  today = new Date().toISOString().slice(0, 10),
): Observation[] {
  const byDate = new Map<string, Observation>();
  for (const o of [...archive, ...observations]) {
    const size = o.metadata?.basketSize;
    const universe = o.metadata?.universeSize;
    if (typeof size === "number" && size < MIN_COVERAGE * Math.max(490, typeof universe === "number" ? universe : 500)) continue;
    if (o.obsDate < "1997-01-01" || o.obsDate > today || !Number.isFinite(o.value) || Math.abs(o.value) > 1) continue;
    byDate.set(o.obsDate, o);
  }
  return [...byDate.values()].sort((a, b) => a.obsDate.localeCompare(b.obsDate));
}

export async function getEriReadings() {
  const [scans, history] = await Promise.all([getObservations("ERI_US"), getObservations("ERI_US_HISTORY")]);
  return comparableEriReadings(scans, history);
}

/** Persist only after all global and per-sector checks pass. */
export async function saveEriScan(companies: Sp500Company[], rows: CompanyRevisionRow[], date?: string) {
  const problem = findCoverageProblem(rows, companies);
  if (problem) throw new Error(problem);
  const scan = computeEriFromRevisions(rows, date, undefined, companies);
  const { obsDate, eri: value, ...metadata } = scan;
  await upsertObservations("ERI_US", [{ obsDate, value, metadata }], { status: "ok", source: scan.source });
  return scan;
}

/** Validate every supplied ticker against the roster and recompute all breadth numbers. */
export function decodeEriScan(input: string, companies: Sp500Company[], today = new Date().toISOString().slice(0, 10)) {
  let file;
  try {
    const text = input.startsWith("gz1:")
      ? gunzipSync(Buffer.from(input.slice(4), "base64url"), { maxOutputLength: 48_000 }).toString("utf8")
      : input;
    file = JSON.parse(text);
  } catch {
    throw new DatedScanError("Invalid dated earnings scan format.");
  }
  const date = file?.date;
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0, 10) !== date || date < "1997-01-01" || date > today) {
    throw new DatedScanError("Invalid earnings scan date.");
  }
  if (!Array.isArray(file.rows) || file.rows.length !== 500) throw new DatedScanError("Incomplete earnings scan.");
  const roster = date === BUNDLED_SP500_DATE ? bundledSp500Companies() : companies;
  const expected = new Map(roster.map((c) => [c.symbol, c.sector]));
  const invalid = new DatedScanError("Invalid earnings counts or roster mismatch.");
  const rows: CompanyRevisionRow[] = [];
  for (const row of file.rows) {
    if (!Array.isArray(row) || row.length !== 4) throw invalid;
    const [symbol, sector, up4w, down4w] = row;
    if (expected.get(symbol) !== sector || !expected.delete(symbol)) throw invalid;
    if (up4w === null && down4w === null) continue;
    if (!isCount(up4w) || !isCount(down4w) || up4w > 10000 || down4w > 10000) throw invalid;
    rows.push({ symbol, sector, up4w, down4w });
  }
  if (expected.size || findCoverageProblem(rows, roster)) throw invalid;
  return computeEriFromRevisions(rows, date, "Nasdaq analyst consensus, verified local scan", roster);
}

export async function importDatedEriScan(input: string, companies: Sp500Company[]) {
  const scan = decodeEriScan(input, companies);
  const { obsDate, eri: value, ...info } = scan;
  // Do not backdate a newer scan or overwrite a live result, even if both finish together.
  if ((await getObservations("ERI_US", obsDate)).length) return null;
  const metadata = { ...info, collection: "local" };
  const saved = await upsertObservations("ERI_US", [{ obsDate, value, metadata }],
    { status: "ok", source: scan.source }, "skip");
  return saved ? scan : null;
}

/** A same-day worker scan can supersede a local fallback. Keep a completed live reading intact. */
export async function saveVpsEriScan(scan: EriScanResult) {
  const { obsDate, eri: value, ...info } = scan;
  const source = "Nasdaq analyst consensus, VPS scan";
  const existing = await getObservations("ERI_US", obsDate);
  if (existing.some((o) => o.obsDate !== obsDate || o.metadata?.collection !== "local")) return 0;
  const metadata = { ...info, source, collection: "vps" };
  return upsertObservations("ERI_US", [{ obsDate, value, metadata }],
    { status: "ok", source }, existing.length ? "update" : "skip");
}

export async function syncEriBreadth(): Promise<{
  result: EriScanResult | null;
  error: string | null;
}> {
  const companies = await loadSp500Companies();
  try {
    const result = await saveEriScan(companies, await scanRevisions(companies));
    return { result, error: null };
  } catch (err) {
    let msg = err instanceof Error ? err.message : String(err);
    const fallback = process.env.ERI_VERIFIED_SCAN?.trim();
    if (fallback) {
      try {
        const result = await importDatedEriScan(fallback, companies);
        if (result) return { result, error: `${msg} Loaded the verified local scan from ${result.obsDate}.` };
      } catch (failure) {
        msg += failure instanceof DatedScanError ? ` ${failure.message}` : " Failed to store the local scan.";
      }
    }
    await markSeriesError("ERI_US", msg);
    return { result: null, error: msg };
  }
}
