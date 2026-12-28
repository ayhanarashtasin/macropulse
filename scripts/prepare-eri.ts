import { mkdir, writeFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { decodeEriScan, findCoverageProblem, scanRevisions } from "../src/lib/ingestors/eri";
import { loadSp500Companies } from "../src/lib/ingestors/sp500";

// Prepare one dated snapshot off-host. Never write forecasts or credentials into the repository.
async function main() {
  const companies = await loadSp500Companies();
  const results = await scanRevisions(companies);
  const problem = findCoverageProblem(results, companies);
  if (problem) throw new Error(problem);

  const date = new Date().toISOString().slice(0, 10);
  const byTicker = new Map(results.map((c) => [c.symbol, c]));
  const rows = companies.map(({ symbol, sector }) => {
    const counts = byTicker.get(symbol);
    return [symbol, sector, counts?.up4w ?? null, counts?.down4w ?? null];
  });
  const payload = "gz1:" + gzipSync(JSON.stringify({ date, rows })).toString("base64url");
  const verified = decodeEriScan(payload, companies);
  const file = `data/eri-scan-${date}.txt`;
  await mkdir("data", { recursive: true });
  await writeFile(file, payload, { flag: "wx", mode: 0o600 });
  console.log(`${file} · ${verified.basketSize} of ${verified.universeSize} companies · ${(100 * verified.eri).toFixed(2)}% net`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : "Could not collect a complete scan.");
  process.exitCode = 1;
});
