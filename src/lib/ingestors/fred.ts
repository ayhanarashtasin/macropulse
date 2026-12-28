import { markSeriesError, upsertObservations } from "@/db/store";

export const FRED_SERIES_IDS = [
  "DFII10",
  "DGS10",
  "BAMLH0A0HYM2",
  "BAA10Y",
  "CPIAUCSL",
  "CPILFESL",
  "PCEPILFE",
  "T10YIE",
  "DFF",
  "DFEDTAR",
  "DFEDTARU",
  "DFEDTARL",
  "M2SL",
  "DEXUSEU",
  "DEXUSUK",
  "DEXJPUS",
  "DEXCHUS",
] as const;

// Year-over-year rates need the index from 12 months earlier, so these load one extra year
const PRICE_INDEX_IDS = new Set<string>(["CPIAUCSL", "CPILFESL", "PCEPILFE"]);

export interface ParsedPoint {
  obsDate: string;
  value: number;
}

async function fetchWithRetry(url: string, retries = 2): Promise<Response> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": "MacroPulse/1.0 (+https://github.com/macropulse)" },
        signal: AbortSignal.timeout(15000),
      });
      if (res.ok) return res;
      lastErr = new Error(`HTTP ${res.status} for ${url}`);
    } catch (err) {
      lastErr = err;
    }
    if (attempt < retries) {
      await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    }
  }
  throw lastErr;
}

export function parseFredCsv(csvText: string): ParsedPoint[] {
  const lines = csvText.trim().split(/\r?\n/);
  const points: ParsedPoint[] = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const commaIdx = line.indexOf(",");
    if (commaIdx === -1) continue;
    const obsDate = line.slice(0, commaIdx).trim();
    const rawVal = line.slice(commaIdx + 1).trim();
    if (!rawVal || rawVal === ".") continue;
    const value = Number(rawVal);
    if (Number.isFinite(value) && /^\d{4}-\d{2}-\d{2}$/.test(obsDate)) {
      points.push({ obsDate, value });
    }
  }
  return points;
}

export async function fetchFredSeries(
  seriesId: string,
  startDate = "1997-01-01",
): Promise<ParsedPoint[]> {
  const apiKey = process.env.FRED_API_KEY?.trim();

  if (apiKey) {
    try {
      const url = `https://api.stlouisfed.org/fred/series/observations?series_id=${encodeURIComponent(seriesId)}&api_key=${encodeURIComponent(apiKey)}&file_type=json&observation_start=${startDate}`;
      const res = await fetchWithRetry(url);
      const json = (await res.json()) as {
        observations?: Array<{ date: string; value: string }>;
      };
      if (Array.isArray(json.observations)) {
        const pts: ParsedPoint[] = [];
        for (const o of json.observations) {
          if (!o.value || o.value === ".") continue;
          const v = Number(o.value);
          if (Number.isFinite(v) && /^\d{4}-\d{2}-\d{2}$/.test(o.date)) {
            pts.push({ obsDate: o.date, value: v });
          }
        }
        return pts;
      }
    } catch {
      // Fall through to fredgraph.csv backup
    }
  }

  const csvUrl = `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${encodeURIComponent(seriesId)}&cosd=${startDate}`;
  const res = await fetchWithRetry(csvUrl);
  const text = await res.text();
  return parseFredCsv(text);
}

export async function syncAllFredSeries(
  startDate = "1997-01-01",
): Promise<{ totalRows: number; errors: Record<string, string> }> {
  let totalRows = 0;
  const errors: Record<string, string> = {};
  const concurrency = 4;

  for (let i = 0; i < FRED_SERIES_IDS.length; i += concurrency) {
    const batch = FRED_SERIES_IDS.slice(i, i + concurrency);
    await Promise.all(
      batch.map(async (seriesId) => {
        try {
          const from = PRICE_INDEX_IDS.has(seriesId)
            ? `${Number(startDate.slice(0, 4)) - 1}${startDate.slice(4)}`
            : startDate;
          const pts = await fetchFredSeries(seriesId, from);
          if (pts.length === 0) {
            throw new Error("Returned 0 valid observations");
          }
          const count = await upsertObservations(seriesId, pts, { status: "ok", errorMessage: null });
          totalRows += count;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          errors[seriesId] = msg;
          await markSeriesError(seriesId, msg);
        }
      }),
    );
  }

  return { totalRows, errors };
}
