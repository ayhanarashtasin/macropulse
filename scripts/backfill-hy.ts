import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import { getObservations, upsertObservations } from "../src/db/store";
import { fetchFredSeries, parseFredCsv, type ParsedPoint } from "../src/lib/ingestors/fred";
import { HY_ARCHIVE, mergeHyHistory } from "../src/lib/ingestors/hy-history";

const series = HY_ARCHIVE.series;
const start = "1997-01-01";
const archivePath = `data/${series}-2025-11-04.csv`;
const exportPath = `data/${series}-since-1997.csv`;
const mirrorUrl = "https://raw.githubusercontent.com/maaurocp/Trading_Protocol/bf64e83fa4c2a6e72c37d3883476dc81bd9d2e31/data/raw/fred_BAMLH0A0HYM2.csv";

async function download(url: string): Promise<string> {
  const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).hostname}`);
  let bytes: Buffer = Buffer.from(await res.arrayBuffer());
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) bytes = gunzipSync(bytes);
  return bytes.toString("utf8").replace(/\r\n/g, "\n");
}

// Pin the full original capture, including missing days, regardless of the download location.
function verifyCapture(csv: string): string {
  const digest = createHash("sha256").update(csv).digest("hex");
  if (digest !== "d8506703bd3464bfdad7c56d3b4383ddb542c6897df5cceea7ae6331b0b43b49") {
    throw new Error(`Unexpected contents for the 2025-11-04 FRED capture of ${series}.`);
  }
  return csv;
}

async function readArchive(): Promise<ParsedPoint[]> {
  let csv: string;
  if (existsSync(archivePath)) {
    csv = verifyCapture((await readFile(archivePath, "utf8")).replace(/\r\n/g, "\n"));
  } else {
    try {
      csv = verifyCapture(await download(HY_ARCHIVE.url));
    } catch (err) {
      console.warn(`${err instanceof Error ? err.message : err}. Checking the pinned FRED mirror.`);
      // The later export uses a shorter header and omits trailing zeroes.
      const rows = (await download(mirrorUrl)).trim().split("\n").slice(1);
      const lines = rows.filter((row) => row.slice(0, 10) <= HY_ARCHIVE.lastClose).map((row) => {
        const [date, value] = row.split(",");
        return `${date},${value ? Number(value).toFixed(2) : ""}`;
      });
      csv = verifyCapture([`observation_date,${series}`, ...lines, ""].join("\n"));
    }
    await writeFile(archivePath, csv, { flag: "wx" });
  }
  return parseFredCsv(csv).filter((p) => p.obsDate >= start);
}

async function main() {
  await mkdir("data", { recursive: true });
  const archive = await readArchive();
  const live = await fetchFredSeries(series, start);
  const stored = await getObservations(series, start);
  const { points, overlap } = mergeHyHistory(archive, stored, live);
  await upsertObservations(series, points, { source: HY_ARCHIVE.source });
  const rows = points.map((p) => `${p.obsDate},${p.value.toFixed(2)},${Math.round(p.value * 100)}`);
  await writeFile(exportPath, ["observation_date,spread_percent,spread_bps", ...rows, ""].join("\n"));
  console.log(`${series} · ${points.length} closes from ${points[0].obsDate} to ${points.at(-1)!.obsDate}`);
  console.log(`${overlap} live dates matched the archive. Internal-use CSV saved to ${exportPath}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
