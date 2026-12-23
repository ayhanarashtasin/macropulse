import { markSeriesError, upsertObservations } from "@/db/store";

export interface SectorBreadth {
  sector: string;
  total: number;
  upCompanies: number;
  downCompanies: number;
  flatCompanies: number;
  totalUpRevs: number;
  totalDownRevs: number;
  eri: number; // (up - down) / total in [-1, 1]
}

export interface EriScanResult {
  obsDate: string;
  eri: number; // Citi formula: (N_up - N_down) / N_total
  revisionRatioEri: number; // (TotalUp - TotalDown) / (TotalUp + TotalDown)
  basketSize: number;
  upCompanies: number;
  downCompanies: number;
  flatCompanies: number;
  totalUpRevs: number;
  totalDownRevs: number;
  sectors: SectorBreadth[];
  source: string;
}

// 44 liquid S&P 500 sector bellwethers (4 per GICS sector) for balanced broad-market EPS revision breadth
export const SP500_SECTOR_BASKET: Array<{ symbol: string; sector: string }> = [
  // Technology
  { symbol: "AAPL", sector: "Technology" },
  { symbol: "MSFT", sector: "Technology" },
  { symbol: "NVDA", sector: "Technology" },
  { symbol: "AVGO", sector: "Technology" },
  // Financials
  { symbol: "JPM", sector: "Financials" },
  { symbol: "BAC", sector: "Financials" },
  { symbol: "GS", sector: "Financials" },
  { symbol: "V", sector: "Financials" },
  // Health Care
  { symbol: "LLY", sector: "Health Care" },
  { symbol: "UNH", sector: "Health Care" },
  { symbol: "JNJ", sector: "Health Care" },
  { symbol: "ABBV", sector: "Health Care" },
  // Consumer Discretionary
  { symbol: "AMZN", sector: "Consumer Disc." },
  { symbol: "TSLA", sector: "Consumer Disc." },
  { symbol: "HD", sector: "Consumer Disc." },
  { symbol: "MCD", sector: "Consumer Disc." },
  // Communication Services
  { symbol: "GOOGL", sector: "Comm. Services" },
  { symbol: "META", sector: "Comm. Services" },
  { symbol: "NFLX", sector: "Comm. Services" },
  { symbol: "DIS", sector: "Comm. Services" },
  // Industrials
  { symbol: "CAT", sector: "Industrials" },
  { symbol: "GE", sector: "Industrials" },
  { symbol: "UNP", sector: "Industrials" },
  { symbol: "HON", sector: "Industrials" },
  // Consumer Staples
  { symbol: "WMT", sector: "Consumer Staples" },
  { symbol: "PG", sector: "Consumer Staples" },
  { symbol: "COST", sector: "Consumer Staples" },
  { symbol: "KO", sector: "Consumer Staples" },
  // Energy
  { symbol: "XOM", sector: "Energy" },
  { symbol: "CVX", sector: "Energy" },
  { symbol: "COP", sector: "Energy" },
  { symbol: "SLB", sector: "Energy" },
  // Utilities
  { symbol: "NEE", sector: "Utilities" },
  { symbol: "SO", sector: "Utilities" },
  { symbol: "DUK", sector: "Utilities" },
  { symbol: "CEG", sector: "Utilities" },
  // Real Estate
  { symbol: "PLD", sector: "Real Estate" },
  { symbol: "AMT", sector: "Real Estate" },
  { symbol: "EQIX", sector: "Real Estate" },
  { symbol: "O", sector: "Real Estate" },
  // Materials
  { symbol: "LIN", sector: "Materials" },
  { symbol: "SHW", sector: "Materials" },
  { symbol: "FCX", sector: "Materials" },
  { symbol: "NEM", sector: "Materials" },
];

export interface CompanyRevisionRow {
  symbol: string;
  sector: string;
  up4w: number;
  down4w: number;
}

export function computeEriFromRevisions(
  rows: CompanyRevisionRow[],
  obsDate = new Date().toISOString().slice(0, 10),
  source = "Nasdaq Consensus 4W EPS Revisions (S&P 500 11-Sector Basket)",
): EriScanResult {
  const bySector = new Map<
    string,
    { total: number; up: number; down: number; flat: number; upRevs: number; downRevs: number }
  >();

  let upCompanies = 0;
  let downCompanies = 0;
  let flatCompanies = 0;
  let totalUpRevs = 0;
  let totalDownRevs = 0;

  for (const r of rows) {
    const bucket = bySector.get(r.sector) ?? {
      total: 0,
      up: 0,
      down: 0,
      flat: 0,
      upRevs: 0,
      downRevs: 0,
    };
    bucket.total += 1;
    bucket.upRevs += r.up4w;
    bucket.downRevs += r.down4w;
    totalUpRevs += r.up4w;
    totalDownRevs += r.down4w;

    if (r.up4w > r.down4w) {
      bucket.up += 1;
      upCompanies += 1;
    } else if (r.down4w > r.up4w) {
      bucket.down += 1;
      downCompanies += 1;
    } else {
      bucket.flat += 1;
      flatCompanies += 1;
    }
    bySector.set(r.sector, bucket);
  }

  const basketSize = rows.length;
  const eri = basketSize > 0 ? Number(((upCompanies - downCompanies) / basketSize).toFixed(4)) : 0;
  const revDenom = totalUpRevs + totalDownRevs;
  const revisionRatioEri = revDenom > 0 ? Number(((totalUpRevs - totalDownRevs) / revDenom).toFixed(4)) : 0;

  const sectors: SectorBreadth[] = [...bySector.entries()]
    .map(([sector, b]) => ({
      sector,
      total: b.total,
      upCompanies: b.up,
      downCompanies: b.down,
      flatCompanies: b.flat,
      totalUpRevs: b.upRevs,
      totalDownRevs: b.downRevs,
      eri: b.total > 0 ? Number(((b.up - b.down) / b.total).toFixed(4)) : 0,
    }))
    .sort((a, b) => b.eri - a.eri);

  return {
    obsDate,
    eri,
    revisionRatioEri,
    basketSize,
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
  up?: number | string;
  down?: number | string;
}

async function fetchNasdaqRevisionsForSymbol(symbol: string): Promise<{ up4w: number; down4w: number } | null> {
  const url = `https://api.nasdaq.com/api/analyst/${encodeURIComponent(symbol)}/earnings-forecast`;
  const res = await fetch(url, {
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      Accept: "application/json, text/plain, */*",
    },
    signal: AbortSignal.timeout(9000),
  });
  if (!res.ok) return null;
  const json = (await res.json()) as {
    data?: {
      yearlyForecast?: { rows?: NasdaqForecastRow[] };
      quarterlyForecast?: { rows?: NasdaqForecastRow[] };
    };
  };

  // Prefer next-12M forward yearly forecasts (FY1 + FY2); fall back to next 2 quarters
  const yearly = json?.data?.yearlyForecast?.rows ?? [];
  const quarterly = json?.data?.quarterlyForecast?.rows ?? [];
  const rowsToUse = yearly.length > 0 ? yearly.slice(0, 2) : quarterly.slice(0, 2);
  if (rowsToUse.length === 0) return null;

  let up4w = 0;
  let down4w = 0;
  for (const row of rowsToUse) {
    const u = Number(row.up ?? 0);
    const d = Number(row.down ?? 0);
    if (Number.isFinite(u)) up4w += u;
    if (Number.isFinite(d)) down4w += d;
  }
  return { up4w, down4w };
}

export async function syncEriBreadth(): Promise<{
  result: EriScanResult | null;
  error: string | null;
}> {
  try {
    const collected: CompanyRevisionRow[] = [];
    const concurrency = 6;

    for (let i = 0; i < SP500_SECTOR_BASKET.length; i += concurrency) {
      const batch = SP500_SECTOR_BASKET.slice(i, i + concurrency);
      const batchResults = await Promise.all(
        batch.map(async (item) => {
          try {
            const rev = await fetchNasdaqRevisionsForSymbol(item.symbol);
            if (!rev) return null;
            return { symbol: item.symbol, sector: item.sector, ...rev };
          } catch {
            return null;
          }
        }),
      );
      for (const r of batchResults) {
        if (r) collected.push(r);
      }
    }

    if (collected.length < 10) {
      throw new Error(`Only ${collected.length}/${SP500_SECTOR_BASKET.length} tickers responded from Nasdaq forecast feed`);
    }

    const scan = computeEriFromRevisions(collected);
    await upsertObservations(
      "ERI_US",
      [
        {
          obsDate: scan.obsDate,
          value: scan.eri,
          metadata: {
            revisionRatioEri: scan.revisionRatioEri,
            basketSize: scan.basketSize,
            upCompanies: scan.upCompanies,
            downCompanies: scan.downCompanies,
            flatCompanies: scan.flatCompanies,
            totalUpRevs: scan.totalUpRevs,
            totalDownRevs: scan.totalDownRevs,
            sectors: scan.sectors,
            source: scan.source,
          },
        },
      ],
      { status: "ok", errorMessage: null, source: scan.source },
    );

    return { result: scan, error: null };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await markSeriesError("ERI_US", msg);
    return { result: null, error: msg };
  }
}

// Parse user-uploaded official Citi ERI CSV (accepts date,value with values in [-1, 1] or [-100, 100])
export function parseOfficialEriCsv(csvText: string): Array<{ obsDate: string; value: number }> {
  const lines = csvText.trim().split(/\r?\n/);
  const raw: Array<{ obsDate: string; value: number }> = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parts = trimmed.split(",").map((s) => s.trim().replace(/^"|"$/g, ""));
    if (parts.length < 2) continue;
    const dateStr = parts[0];
    const num = Number(parts[1]);
    if (!Number.isFinite(num)) continue;

    let isoDate: string | null = null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      isoDate = dateStr;
    } else if (/^\d{4}-\d{2}$/.test(dateStr)) {
      isoDate = `${dateStr}-01`;
    } else {
      const parsed = Date.parse(dateStr);
      if (Number.isFinite(parsed)) {
        isoDate = new Date(parsed).toISOString().slice(0, 10);
      }
    }
    if (isoDate) raw.push({ obsDate: isoDate, value: num });
  }

  // If values are percentages (e.g., -25 to +40), normalize cleanly to [-1, 1]
  const maxAbs = raw.reduce((m, r) => Math.max(m, Math.abs(r.value)), 0);
  const scale = maxAbs > 1.5 ? 100 : 1;

  return raw.map((r) => ({
    obsDate: r.obsDate,
    value: Number(Math.max(-1, Math.min(1, r.value / scale)).toFixed(4)),
  }));
}
