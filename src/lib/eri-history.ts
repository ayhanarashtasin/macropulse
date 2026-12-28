/** A point is the S&P 500 share with net upgrades minus the share with net downgrades over four weeks. */
export interface BreadthPoint {
  obsDate: string;
  value: number;
}

export const ERI_IMPORT_LIMIT = 1_000_000;
export const ERI_HISTORY_SOURCE = "S&P 500 four-week breadth (CSV)";

function parseDate(text: string, today: string, row: number) {
  const iso = /^\d{4}-\d{2}$/.test(text) ? text + "-01" : text;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || !Number.isFinite(Date.parse(iso)) ||
      new Date(iso).toISOString().slice(0, 10) !== iso || iso < "1997-01-01" || iso > today) {
    throw new Error(`Row ${row} needs a valid date from 1997 through today (YYYY-MM-DD).`);
  }
  return iso;
}

/** Parse the whole file before writing anything. Never guess dates from numeric IDs. */
export function parseOfficialEriCsv(csv: string, today = new Date().toISOString().slice(0, 10)): BreadthPoint[] {
  if (csv.length > ERI_IMPORT_LIMIT) throw new Error("Use a daily or weekly aggregate CSV under 1 MB.");
  const lines = csv.trim().split(/\r?\n/);
  const fields = (line: string) => line.split(",").map((s) => s.trim().replace(/^"([^"]*)"$/, "$1").trim());
  const header = fields(lines[0]).join(",").toLowerCase();
  if (/permno|yyyymm|analystrevision|ticker/.test(header)) {
    throw new Error("This file lists individual securities. Import one S&P 500 net breadth reading per date.");
  }

  const counts = header === "date,up,down,flat" || header === "date,up,down,flat,unavailable";
  const hasHeader = counts || ["date,value", "date,eri", "date,percent"].includes(header);
  const width = counts ? header.split(",").length : 2;
  const points: BreadthPoint[] = [];
  const dates = new Set<string>();
  let percent = header === "date,percent";
  let suffixed: boolean | undefined;
  for (let i = hasHeader ? 1 : 0; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    const cells = fields(lines[i]);
    if (cells.length !== width || cells.some((s) => !s)) {
      throw new Error(`Row ${i + 1} needs exactly ${width} non-empty columns.`);
    }
    const obsDate = parseDate(cells[0], today, i + 1);
    if (dates.has(obsDate)) throw new Error(`Duplicate date ${obsDate}. Use one reading per date.`);
    dates.add(obsDate);
    let value: number;
    if (counts) {
      const values = cells.slice(1);
      if (!values.every((n) => /^\d+$/.test(n))) throw new Error(`Row ${i + 1} needs whole company counts.`);
      const [up, down, flat, unavailable = 0] = values.map(Number);
      const covered = up + down + flat;
      const total = covered + unavailable;
      if (total > 510 || total < (width === 5 ? 490 : 475) || covered < 0.95 * total) {
        throw new Error(`Row ${i + 1} needs a full S&P 500 scan with at least 95% coverage.`);
      }
      value = (up - down) / covered;
    } else {
      if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)%?$/.test(cells[1])) {
        throw new Error(`Row ${i + 1} needs a numeric net breadth reading.`);
      }
      const hasSuffix = cells[1].endsWith("%");
      if (suffixed !== undefined && suffixed !== hasSuffix) throw new Error("Use the same units in every row.");
      suffixed = hasSuffix;
      value = Number(cells[1].replace(/%$/, ""));
      // The older date,eri format allowed percentage values without a % sign.
      if (hasSuffix || (header === "date,eri" && Math.abs(value) > 1.5)) percent = true;
    }
    points.push({ obsDate, value });
  }
  if (!points.length) throw new Error("Add at least one reading.");
  return points.sort((a, b) => a.obsDate.localeCompare(b.obsDate)).map(({ obsDate, value }) => {
    const fraction = percent ? value / 100 : value;
    if (!Number.isFinite(fraction) || Math.abs(fraction) > 1) {
      throw new Error(`Out of range on ${obsDate}. Use −1 to 1 or label percentages with date,percent.`);
    }
    return { obsDate, value: Number(fraction.toFixed(4)) };
  });
}
