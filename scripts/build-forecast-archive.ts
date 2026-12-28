import { createReadStream } from "node:fs";
import { writeFile } from "node:fs/promises";
import { createInterface } from "node:readline";

// Open Source Asset Pricing, AnalystRevision. A ratio above one can mean a deeper loss.
// Only count changes, without inferring their direction or joining PERMNO to present-day tickers.
async function main() {
  const paths = process.argv.slice(2);
  if (!paths.length) throw new Error("Pass the two AnalystRevision CSV files in chronological order.");
  const months: Array<{ date: string; changed: number; total: number }> = [];
  let previousId = 0;
  for (const path of paths) {
    const file = createInterface({ input: createReadStream(path), crlfDelay: Infinity });
    let line = 0;
    for await (const row of file) {
      line++;
      if (line === 1) {
        if (row.replaceAll('"', "").trim() !== "permno,yyyymm,AnalystRevision") {
          throw new Error(`Expected the AnalystRevision extract in ${path}.`);
        }
        continue;
      }
      if (!row.trim()) continue;
      const fields = row.split(",");
      const [id, ym, ratio] = fields;
      if (fields.length !== 3 || !/^\d+$/.test(id) || !/^\d{4}(0[1-9]|1[0-2])$/.test(ym) ||
          !ratio.trim() || !Number.isFinite(Number(ratio))) throw new Error(`Invalid row in ${path}, line ${line}.`);
      if (ym < "199701") continue;
      const date = `${ym.slice(0, 4)}-${ym.slice(4)}`;
      let month = months.at(-1);
      if (!month || date !== month.date) {
        if (month && date < month.date) throw new Error("Order the files and rows by month.");
        month = { date, changed: 0, total: 0 };
        months.push(month);
        previousId = 0;
      }
      if (Number(id) <= previousId) throw new Error(`Duplicate or unsorted security ID in ${date}.`);
      previousId = Number(id);
      if (Number(ratio) !== 1) month.changed++;
      month.total++;
    }
  }
  if (!months.length) throw new Error("No usable observations.");
  const output = "[\n" + months.map((month) => "  " + JSON.stringify(month)).join(",\n") + "\n]\n";
  await writeFile("src/lib/forecast-archive.json", output);
  console.log(`Built ${months.length} months from ${months[0].date} to ${months.at(-1)!.date}.`);
}

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
