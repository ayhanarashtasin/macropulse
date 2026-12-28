import { markSeriesError, upsertObservations } from "@/db/store";
import { fetchFredSeries, type ParsedPoint } from "@/lib/ingestors/fred";

const MONTH_ABBR: Record<string, string> = {
  jan: "01",
  feb: "02",
  mar: "03",
  apr: "04",
  may: "05",
  jun: "06",
  jul: "07",
  aug: "08",
  sep: "09",
  oct: "10",
  nov: "11",
  dec: "12",
};

// Eurozone M2 (Seasonally adjusted, Millions EUR) via official ECB Data Portal
export async function fetchEcbM2(startPeriod = "1997-01"): Promise<ParsedPoint[]> {
  const url = `https://data-api.ecb.europa.eu/service/data/BSI/M.U2.Y.V.M20.X.1.U2.2300.Z01.E?format=csvdata&startPeriod=${startPeriod}`;
  const res = await fetch(url, {
    headers: { "User-Agent": "MacroPulse/1.0" },
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`ECB HTTP ${res.status}`);
  const lines = (await res.text()).trim().split(/\r?\n/);
  if (lines.length < 2) return [];

  const headers = lines[0].split(",").map((h) => h.trim().replace(/^"|"$/g, ""));
  const timeIdx = headers.indexOf("TIME_PERIOD");
  const valIdx = headers.indexOf("OBS_VALUE");
  if (timeIdx === -1 || valIdx === -1) {
    throw new Error("ECB CSV missing TIME_PERIOD or OBS_VALUE column");
  }

  const pts: ParsedPoint[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(",");
    const ym = cols[timeIdx]?.trim().replace(/^"|"$/g, "");
    const rawVal = cols[valIdx]?.trim().replace(/^"|"$/g, "");
    if (!ym || !rawVal) continue;
    const value = Number(rawVal);
    if (Number.isFinite(value) && /^\d{4}-\d{2}$/.test(ym)) {
      pts.push({ obsDate: `${ym}-01`, value });
    }
  }
  return pts;
}

// China M2 (100 Million CNY): splice archived FRED MYAGM2CNM189N (1998-12 to 2005-11, single CNY / 1e8) onto live PBOC mirror
export async function fetchChinaM2(startYm = "1997-01"): Promise<ParsedPoint[]> {
  const byYm = new Map<string, number>();

  try {
    const legacy = await fetchFredSeries("MYAGM2CNM189N", `${startYm}-01`);
    for (const p of legacy) {
      const ym = p.obsDate.slice(0, 7);
      if (ym >= startYm) byYm.set(ym, Number((p.value / 1e8).toFixed(2)));
    }
  } catch {
    // Proceed with live feed alone if historical archive is unreachable
  }

  const url = "https://chinadata.live/api/v2/data/china-m2-money-supply";
  const res = await fetch(url, {
    headers: { "User-Agent": "MacroPulse/1.0", Accept: "application/json" },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`ChinaData HTTP ${res.status}`);
  const json = (await res.json()) as {
    success?: boolean;
    data?: { data?: Array<{ date: string; value: string | number }> };
  };
  const rows = json?.data?.data;
  if (!Array.isArray(rows)) throw new Error("ChinaData unexpected JSON shape");

  // Live PBOC series overwrites any overlapping month with authoritative updated values
  for (const row of rows) {
    const ym = String(row.date ?? "").trim().slice(0, 7);
    const value = Number(row.value);
    if (Number.isFinite(value) && /^\d{4}-\d{2}$/.test(ym) && ym >= startYm) {
      byYm.set(ym, value);
    }
  }

  return [...byYm.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([ym, value]) => ({ obsDate: `${ym}-01`, value }));
}

// Japan M2 Average Amounts Outstanding (100 Million JPY) via official BOJ Time-Series REST API.
// The BOJ series starts in 2003-04. Earlier months come from FRED's copy of it (MYAGM2JPM189N, single JPY / 1e8).
export async function fetchJapanM2(startDate = "199701"): Promise<ParsedPoint[]> {
  let legacy: ParsedPoint[] = [];
  try {
    legacy = await fetchFredSeries("MYAGM2JPM189N", `${startDate.slice(0, 4)}-${startDate.slice(4, 6)}-01`);
  } catch {
    // Proceed with the BOJ series alone if the archive is unreachable
  }

  const url = `https://www.stat-search.boj.or.jp/api/v1/getDataCode?format=json&lang=en&db=MD02&code=MAM1NAM2M2MO&startDate=${startDate}`;
  const res = await fetch(url, {
    headers: { "User-Agent": "MacroPulse/1.0", Accept: "application/json" },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`BOJ HTTP ${res.status}`);
  const json = (await res.json()) as {
    STATUS?: number;
    RESULTSET?: Array<{
      VALUES?: {
        SURVEY_DATES?: Array<number | string>;
        VALUES?: Array<number | string | null>;
      };
    }>;
  };
  const valuesObj = json?.RESULTSET?.[0]?.VALUES;
  const dates = valuesObj?.SURVEY_DATES;
  const vals = valuesObj?.VALUES;
  if (!Array.isArray(dates) || !Array.isArray(vals)) {
    throw new Error("BOJ API missing SURVEY_DATES/VALUES");
  }

  const pts: ParsedPoint[] = [];
  const len = Math.min(dates.length, vals.length);
  for (let i = 0; i < len; i++) {
    const rawDate = String(dates[i] ?? "").trim();
    const rawVal = vals[i];
    if (rawVal == null || rawVal === "") continue;
    const value = Number(rawVal);
    if (Number.isFinite(value) && /^\d{6}$/.test(rawDate)) {
      pts.push({
        obsDate: `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-01`,
        value,
      });
    }
  }
  if (pts.length === 0) return pts;

  const earlier = legacy
    .filter((p) => p.obsDate < pts[0].obsDate)
    .map((p) => ({ obsDate: p.obsDate, value: Number((p.value / 1e8).toFixed(2)) }));
  return [...earlier, ...pts];
}

// UK M4 Monthly Broad Money Stock (Millions GBP) via official Bank of England IADB CSV API
export async function fetchUkM4(dateFrom = "01/Jan/1997"): Promise<ParsedPoint[]> {
  const url = `https://www.bankofengland.co.uk/boeapps/iadb/fromshowcolumns.asp?csv.x=yes&Datefrom=${encodeURIComponent(dateFrom)}&Dateto=now&SeriesCodes=LPMAUYN&CSVF=TN&UsingCodes=Y`;
  const res = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 MacroPulse/1.0" },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`BoE HTTP ${res.status}`);
  const lines = (await res.text()).trim().split(/\r?\n/);

  const pts: ParsedPoint[] = [];
  for (let i = 1; i < lines.length; i++) {
    const parts = lines[i].split(",");
    if (parts.length < 2) continue;
    const rawDate = parts[0].trim(); // e.g. "31 Oct 2026"
    const value = Number(parts[1].trim());
    if (!Number.isFinite(value)) continue;
    const m = rawDate.match(/^(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})$/);
    if (!m) continue;
    const mm = MONTH_ABBR[m[2].toLowerCase()];
    if (!mm) continue;
    pts.push({ obsDate: `${m[3]}-${mm}-01`, value });
  }
  return pts;
}

export async function syncCentralBankM2(): Promise<{
  totalRows: number;
  errors: Record<string, string>;
}> {
  let totalRows = 0;
  const errors: Record<string, string> = {};

  const jobs: Array<{ id: string; fetcher: () => Promise<ParsedPoint[]> }> = [
    { id: "ECB_M2", fetcher: () => fetchEcbM2("1997-01") },
    { id: "CN_M2", fetcher: () => fetchChinaM2("1997-01") },
    { id: "JP_M2", fetcher: () => fetchJapanM2("199701") },
    { id: "UK_M4", fetcher: () => fetchUkM4("01/Jan/1997") },
  ];

  await Promise.all(
    jobs.map(async ({ id, fetcher }) => {
      try {
        const pts = await fetcher();
        if (pts.length === 0) throw new Error("Returned 0 observations");
        const count = await upsertObservations(id, pts, { status: "ok", errorMessage: null });
        totalRows += count;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        errors[id] = msg;
        await markSeriesError(id, msg);
      }
    }),
  );

  return { totalRows, errors };
}
