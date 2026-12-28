import type { HistoryRank, Observation } from "@/lib/types";

export interface DatedValue {
  date: string;
  value: number;
}

function monthKey(isoDate: string): string {
  return isoDate.slice(0, 7); // YYYY-MM
}

function shiftMonthKey(ym: string, deltaMonths: number): string {
  const [y, m] = ym.split("-").map(Number);
  const total = y * 12 + (m - 1) + deltaMonths;
  const ny = Math.floor(total / 12);
  const nm = ((total % 12) + 12) % 12 + 1;
  return `${ny}-${String(nm).padStart(2, "0")}`;
}

export function computeYoYFromIndex(points: Observation[]): DatedValue[] {
  const byMonth = new Map<string, { date: string; value: number }>();
  for (const p of points) {
    byMonth.set(monthKey(p.obsDate), { date: p.obsDate, value: p.value });
  }

  const out: DatedValue[] = [];
  for (const p of points) {
    const prevKey = shiftMonthKey(monthKey(p.obsDate), -12);
    const prev = byMonth.get(prevKey);
    if (prev && prev.value > 0) {
      const yoy = ((p.value / prev.value) - 1) * 100;
      out.push({ date: p.obsDate, value: Number(yoy.toFixed(3)) });
    }
  }
  return out;
}

export function compute3mAnnualizedFromIndex(points: Observation[]): DatedValue[] {
  const byMonth = new Map<string, number>();
  for (const p of points) {
    byMonth.set(monthKey(p.obsDate), p.value);
  }

  const out: DatedValue[] = [];
  for (const p of points) {
    const prev = byMonth.get(shiftMonthKey(monthKey(p.obsDate), -3));
    if (prev && prev > 0) {
      const ann = (Math.pow(p.value / prev, 4) - 1) * 100;
      out.push({ date: p.obsDate, value: Number(ann.toFixed(3)) });
    }
  }
  return out;
}

export function computeRealPolicyRateSeries(
  fedFunds: Observation[],
  inflationYoY: DatedValue[],
): DatedValue[] {
  if (fedFunds.length === 0 || inflationYoY.length === 0) return [];
  const sortedInf = [...inflationYoY].sort((a, b) => a.date.localeCompare(b.date));
  const out: DatedValue[] = [];
  let infIdx = 0;

  for (const ff of fedFunds) {
    while (infIdx + 1 < sortedInf.length && sortedInf[infIdx + 1].date <= ff.obsDate) {
      infIdx++;
    }
    if (sortedInf[infIdx].date <= ff.obsDate) {
      out.push({
        date: ff.obsDate,
        value: Number((ff.value - sortedInf[infIdx].value).toFixed(3)),
      });
    }
  }
  return out;
}

export function computeDeltaObservations(points: Observation[], lookbackObs = 20): number | null {
  if (points.length <= lookbackObs) return null;
  const latest = points[points.length - 1].value;
  const prev = points[points.length - 1 - lookbackObs].value;
  return Number((latest - prev).toFixed(4));
}

/** Average of the readings in the last `days` days, so weekly and daily readings mean the same thing. */
export function computeTrailingAverage(points: Observation[], days: number): Array<DatedValue & { count: number }> {
  const time = points.map((p) => Date.parse(p.obsDate));
  let start = 0;
  let sum = 0;
  return points.map((p, i) => {
    sum += p.value;
    while (time[start] <= time[i] - days * 86_400_000) sum -= points[start++].value;
    const count = i - start + 1;
    return { date: p.obsDate, count, value: Number((sum / count).toFixed(4)) };
  });
}

// First day of market data for the 10-year TIPS yield (DFII10)
const TIPS_START = "2003-01-02";

/** 10-year real yield before TIPS data exists, estimated as the nominal yield minus that month's CPI inflation. */
export function estimateRealYieldBeforeTips(nominalYield: Observation[], cpiYoY: DatedValue[]): DatedValue[] {
  const cpiByMonth = new Map(cpiYoY.map((p) => [monthKey(p.date), p.value]));
  const out: DatedValue[] = [];
  for (const p of nominalYield) {
    if (p.obsDate >= TIPS_START) break;
    const cpi = cpiByMonth.get(monthKey(p.obsDate));
    if (cpi != null) out.push({ date: p.obsDate, value: Number((p.value - cpi).toFixed(2)) });
  }
  return out;
}

/** Ranks the latest reading among all readings of the series, from 0 (lowest) to 100 (highest). Ties count half. */
export function rankInHistory(series: DatedValue[], through = new Date().toISOString().slice(0, 10)): HistoryRank | null {
  // Some index levels start in 1996 to calculate 1997 inflation. Keep that warm-up year out of every rank.
  const readings = series.filter((p) => p.date >= "1997-01-01" && p.date <= through && Number.isFinite(p.value));
  if (!readings.length) return null;
  const first = readings[0];
  const latest = readings[readings.length - 1];
  let below = 0;
  let equal = 0;
  const months = new Set<string>();
  for (const p of readings) {
    months.add(p.date.slice(0, 7));
    if (p.value < latest.value) below++;
    else if (p.value === latest.value) equal++;
  }
  return {
    rank: Number((((below + equal / 2) / readings.length) * 100).toFixed(1)),
    from: first.date,
    through: latest.date,
    count: readings.length,
    months: months.size,
    years: Number(((Date.parse(latest.date) - Date.parse(first.date)) / (365.25 * 86_400_000)).toFixed(1)),
  };
}
