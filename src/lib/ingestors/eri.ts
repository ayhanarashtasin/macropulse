import { getObservations, markSeriesError, upsertObservations } from "@/db/store";
import { GICS_SECTORS, loadSp500Companies, type Sp500Company } from "@/lib/ingestors/sp500";
import type { Observation } from "@/lib/types";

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

// Nasdaq's public endpoint blocks fast callers, so a scan sends one request every half second (about 4 minutes)
const REQUEST_GAP_MS = 500;

// Share of companies that must answer, overall and in each sector, before a scan is saved
const MIN_COVERAGE = 0.95;
const MIN_SECTOR_COVERAGE = 0.8;

export interface CompanyRevisionRow {
  symbol: string;
  sector: string;
  up4w: number;
  down4w: number;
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

interface NasdaqForecastRow {
  up?: unknown;
  down?: unknown;
  noOfEstimates?: unknown;
}

interface NasdaqForecast {
  rows?: NasdaqForecastRow[] | null;
  headers?: { up?: string; down?: string };
}

export class FeedRefusedError extends Error {}

type Revisions = { up4w: number; down4w: number };

function asCount(value: unknown): number | null {
  if (typeof value === "string" && /^\d+$/.test(value.trim())) value = Number(value);
  return isCount(value) ? value : null;
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/** A missing count cannot be distinguished from an upgrade or a downgrade. Never count it as a zero. */
export function parseNasdaqRevisions(data?: {
  yearlyForecast?: NasdaqForecast | null;
  quarterlyForecast?: NasdaqForecast | null;
} | null): Revisions | null {
  const report = data?.yearlyForecast?.rows?.length ? data.yearlyForecast : data?.quarterlyForecast;
  if (!Array.isArray(report?.rows) || !report.rows.length) return null;
  if (report.headers && ![report.headers.up, report.headers.down].every((h) => /\b4\s*weeks?\b/i.test(h ?? ""))) return null;
  let up4w = 0;
  let down4w = 0;
  for (const row of report.rows.slice(0, 2)) {
    const up = asCount(row?.up);
    const down = asCount(row?.down);
    if (up == null || down == null || ("noOfEstimates" in row && !asCount(row.noOfEstimates))) return null;
    up4w += up;
    down4w += down;
  }
  return { up4w, down4w };
}

async function fetchNasdaqRevisions(symbol: string): Promise<Revisions | null> {
  const url = `https://api.nasdaq.com/api/analyst/${encodeURIComponent(symbol)}/earnings-forecast`;
  const res = await fetch(url, {
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      Accept: "application/json, text/plain, */*",
    },
    signal: AbortSignal.timeout(9000),
  });
  if (res.status === 403 || res.status === 429) {
    throw new FeedRefusedError(`Nasdaq refused the request (HTTP ${res.status}), so the scan stopped and was not saved`);
  }
  if (!res.ok) return null;
  return parseNasdaqRevisions((await res.json())?.data);
}

/** Asks about one company per time slot and stops at the first refusal, so a block is never made worse. */
export async function scanRevisions(
  companies: Sp500Company[],
  fetchRevisions: (symbol: string) => Promise<Revisions | null> = fetchNasdaqRevisions,
  gapMs = REQUEST_GAP_MS,
): Promise<CompanyRevisionRow[]> {
  const rows: CompanyRevisionRow[] = [];
  const requests: Array<Promise<void>> = [];
  let refusal: unknown = null;

  for (const company of companies) {
    if (refusal) break;
    requests.push(
      fetchRevisions(company.symbol).then(
        (revisions) => {
          if (revisions) rows.push({ ...company, ...revisions });
        },
        (err) => {
          // Other failures (a timeout, a bad answer) only cost that one company
          if (err instanceof FeedRefusedError) refusal ??= err;
        },
      ),
    );
    await new Promise((resolve) => setTimeout(resolve, gapMs));
  }

  await Promise.all(requests);
  if (refusal) throw refusal;
  return rows;
}

/** Explains why a scan is too incomplete to save, or returns null. A partial feed must not look like a market move. */
export function findCoverageProblem(rows: CompanyRevisionRow[], companies: Sp500Company[]): string | null {
  if (companies.length !== 500 || companies.some((company) => !GICS_SECTORS.includes(company.sector))) {
    return "A complete roster of 500 S&P companies with recognized sectors is required. Scan was not saved.";
  }
  const roster = new Map(companies.map((company) => [company.symbol, company.sector]));
  if (roster.size !== companies.length || new Set(rows.map((r) => r.symbol)).size !== rows.length ||
      rows.some((r) => roster.get(r.symbol) !== r.sector || !isCount(r.up4w) || !isCount(r.down4w))) {
    return "Duplicate symbols, invalid counts or mismatched constituents. Scan was not saved.";
  }
  if (rows.length < companies.length * MIN_COVERAGE) {
    return `Only ${rows.length} of ${companies.length} S&P 500 companies returned forecasts, so the scan was not saved`;
  }
  for (const sector of GICS_SECTORS) {
    const expected = companies.filter((c) => c.sector === sector).length;
    const received = rows.filter((r) => r.sector === sector).length;
    if (received === 0 || received < expected * MIN_SECTOR_COVERAGE) {
      return `Only ${received} of ${expected} ${sector} companies returned forecasts, so the scan was not saved`;
    }
  }
  return null;
}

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

export async function syncEriBreadth(): Promise<{
  result: EriScanResult | null;
  error: string | null;
}> {
  try {
    const companies = await loadSp500Companies();
    const result = await saveEriScan(companies, await scanRevisions(companies));
    return { result, error: null };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await markSeriesError("ERI_US", msg);
    return { result: null, error: msg };
  }
}
