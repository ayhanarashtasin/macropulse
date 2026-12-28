import type { ParsedPoint } from "./fred";

export const HY_ARCHIVE = {
  series: "BAMLH0A0HYM2",
  url: "https://web.archive.org/web/20251104204105id_/https://fred.stlouisfed.org/graph/fredgraph.csv?id=BAMLH0A0HYM2",
  lastClose: "2025-11-03",
  source: "ICE BofA / FRED (archived + current)",
};

export function mergeHyHistory(archive: ParsedPoint[], stored: ParsedPoint[], live: ParsedPoint[]) {
  if (!live.length) throw new Error("FRED returned no current HY spreads.");
  const values = new Map(archive.map((p) => [p.obsDate, p.value]));
  // Only the live window is an independent check on reruns of the backfill.
  const overlap = live.filter((p) => values.has(p.obsDate)).length;
  if (!overlap && !stored.some((p) => values.has(p.obsDate))) {
    throw new Error("No overlap with the FRED archive. Check for a gap before importing.");
  }
  // Preserve observations as they roll off FRED. A new release supersedes the local cache.
  const recent = new Map([...stored, ...live].map((p) => [p.obsDate, p.value]));
  for (const [date, value] of recent) {
    if (values.has(date) && values.get(date) !== value) throw new Error(`Conflicting HY spread on ${date}.`);
    values.set(date, value);
  }
  const points = Array.from(values, ([obsDate, value]) => ({ obsDate, value }))
    .sort((a, b) => a.obsDate.localeCompare(b.obsDate));
  for (let i = 1; i < points.length; i++) {
    if (Date.parse(points[i].obsDate) - Date.parse(points[i - 1].obsDate) > 7 * 86_400_000) {
      throw new Error(`Missing a week or more of daily HY spreads after ${points[i - 1].obsDate}.`);
    }
  }
  return { points, overlap };
}
