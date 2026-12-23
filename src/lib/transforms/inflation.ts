import type { Observation } from "@/lib/types";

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

export function computeRollingAverage(points: Observation[], windowSize: number): DatedValue[] {
  const out: DatedValue[] = [];
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    sum += points[i].value;
    if (i >= windowSize) sum -= points[i - windowSize].value;
    const denom = Math.min(i + 1, windowSize);
    out.push({
      date: points[i].obsDate,
      value: Number((sum / denom).toFixed(4)),
    });
  }
  return out;
}
