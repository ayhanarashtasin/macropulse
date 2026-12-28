import { GICS_SECTORS, loadSp500Companies, type Sp500Company } from "./sp500";

// Keep requests spaced at two per second and stop on refusal.
const REQUEST_GAP_MS = 500;

// Share of companies that must answer, overall and in each sector, before a scan is saved
export const MIN_COVERAGE = 0.95;
const MIN_SECTOR_COVERAGE = 0.8;

export interface CompanyRevisionRow {
  symbol: string;
  sector: string;
  up4w: number;
  down4w: number;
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
class ForecastResponseError extends Error {}

// Diagnostics are visible in Data feeds. Never expose response bodies, URLs or platform secrets.
function networkFailure(err: unknown) {
  if (!(err instanceof Error)) return "network error";
  if (err.name === "TimeoutError") return "timeout";
  const cause = err.cause ?? err;
  const code = (cause as { code?: unknown })?.code;
  return typeof code === "string" && /^(?:E[A-Z_]+|UND_ERR_[A-Z_]+)$/.test(code) && code.length <= 36
    ? `network error (${code})` : "network error";
}

type Revisions = { up4w: number; down4w: number };

function asCount(value: unknown): number | null {
  if (typeof value === "string" && /^\d+$/.test(value.trim())) value = Number(value);
  return isCount(value) ? value : null;
}

export function isCount(value: unknown): value is number {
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
    cache: "no-store",
    redirect: "error",
    headers: {
      "User-Agent": "MacroPulse/1.0 (earnings revisions)",
      Accept: "application/json, text/plain, */*",
    },
    signal: AbortSignal.timeout(9000),
  });
  if (res.status === 401 || res.status === 403 || res.status === 429) {
    throw new FeedRefusedError(`Nasdaq refused the request (HTTP ${res.status}), so the scan stopped and was not saved`);
  }
  if (!res.ok) throw new ForecastResponseError(`HTTP ${res.status}`);
  const body = await res.json().catch(() => { throw new ForecastResponseError("non-JSON response"); });
  if (!body?.data) {
    const code = body?.status?.rCode;
    throw new ForecastResponseError(Number.isInteger(code) ? `no data (status ${code})` : "no data");
  }
  return parseNasdaqRevisions(body.data);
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
  const failures = new Map<string, number>();
  let missing = 0;
  function miss(reason: string) {
    failures.set(reason, (failures.get(reason) ?? 0) + 1);
    missing++;
  }
  // Once 26 companies are unavailable, even perfect remaining coverage cannot reach 95%.
  const maxMissing = companies.length === 500 ? companies.length - Math.ceil(companies.length * MIN_COVERAGE) : Infinity;

  for (const company of companies) {
    if (refusal || missing > maxMissing) break;
    requests.push(
      fetchRevisions(company.symbol).then(
        (revisions) => {
          if (revisions) rows.push({ ...company, ...revisions });
          else miss("missing or invalid forecasts");
        },
        (err) => {
          if (err instanceof FeedRefusedError) refusal ??= err;
          else if (err instanceof ForecastResponseError) miss(err.message);
          else miss(networkFailure(err));
        },
      ),
    );
    await new Promise((resolve) => setTimeout(resolve, gapMs));
  }

  await Promise.all(requests);
  if (refusal) throw refusal;
  if (missing > maxMissing) {
    const details = [...failures].map(([reason, n]) => `${n} ${reason}`).join(", ");
    throw new Error(`Nasdaq scan stopped below 95% coverage (${details}).`);
  }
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

/** Return only the counts required to verify and score one dated observation. */
export async function collectDatedEriScan() {
  const companies = await loadSp500Companies();
  const results = await scanRevisions(companies);
  const problem = findCoverageProblem(results, companies);
  if (problem) throw new Error(problem);

  const date = new Date().toISOString().slice(0, 10);
  const byTicker = new Map(results.map((c) => [c.symbol, c]));
  const rows = companies.map(({ symbol, sector }) => {
    const counts = byTicker.get(symbol);
    return [symbol, sector, counts?.up4w ?? null, counts?.down4w ?? null] as const;
  });
  return { date, rows };
}
