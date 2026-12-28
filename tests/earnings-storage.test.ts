import assert from "node:assert/strict";
import { it } from "node:test";
import { getAllSeriesMeta, getObservations, upsertObservations } from "../src/db/store";
import { computeCurrentMetricsSnapshot } from "../src/lib/engine/pipeline";
import { scoreMacroRegime } from "../src/lib/engine/regime-scorer";
import { getEriReadings, importDatedEriScan, saveEriScan } from "../src/lib/ingestors/eri";
import { bundledSp500Companies } from "../src/lib/ingestors/sp500";

// Node runs this test file in its own process. Use no file, network, scheduler, or credentials.
it("preserves overlapping backfills and switches to rankings without losing the latest sector scan", async () => {
  process.env.DATABASE_URL = "";
  process.env.SQLITE_PATH = ":memory:";
  const companies = bundledSp500Companies();
  const responses = companies.map((c) => ({ ...c, up4w: 1, down4w: 0 }));
  const obsDate = "2010-01-01";
  await saveEriScan(companies, responses, obsDate);
  const first = scoreMacroRegime(await computeCurrentMetricsSnapshot());
  assert.equal(first.metrics.history?.earningsRevisions?.count, 1);
  assert.match(first.pillars[2].history![0], /only one comparable reading/);
  const history = "ERI_US_HISTORY";
  const insert = (date: string, value: number) =>
    upsertObservations(history, [{ obsDate: date, value }], { status: "ok" }, "skip");
  const duplicate = "2009-01-01";
  const counts = await Promise.all([insert(duplicate, 0.25), insert(duplicate, -0.5)]);
  assert.equal(counts[0] + counts[1], 1);
  const saved = (await getObservations(history))[0].value;
  assert.equal(saved, counts[0] ? 0.25 : -0.5);
  assert.equal(await insert(duplicate, -0.75), 0);

  const months = Array.from({ length: 144 }, (_, i) => ({
    obsDate: new Date(Date.UTC(1997, i, 1)).toISOString().slice(0, 10), value: 0,
  }));
  const written = await upsertObservations(history, [...months, { obsDate: duplicate, value: 0.9 }], {}, "skip");
  assert.equal(written, 144);
  assert.equal((await getAllSeriesMeta()).find((m) => m.id === history)?.latestObsDate, duplicate);
  assert.equal((await getObservations(history)).at(-1)?.value, saved);

  // A live scan and an import can arrive together. Resolve their shared date in favor of Nasdaq.
  await insert(obsDate, -1);
  const readings = await getEriReadings();
  assert.equal(readings.length, 146);
  assert.equal(readings.at(-1)?.seriesId, "ERI_US");
  assert.equal(readings.at(-1)?.value, 1);
  assert.equal((readings.at(-1)?.metadata?.sectors as unknown[]).length, 11);
  const final = scoreMacroRegime(await computeCurrentMetricsSnapshot());
  assert.equal(final.metrics.history?.earningsRevisions?.count, readings.length);
  assert.equal(final.metrics.historicalWeight, 0.25); // Only the earnings series has been populated.
  assert.equal(final.earningsScore, 100);
  assert.doesNotMatch(final.pillars[2].history![0], /fixed scale/);

  const file = (date: string) => JSON.stringify({
    date, rows: companies.map((c) => [c.symbol, c.sector, 0, 1]),
  });
  assert.equal(await importDatedEriScan(file(obsDate), companies), null);
  assert.equal(await importDatedEriScan(file("2009-12-30"), companies), null);
  assert.equal((await getEriReadings()).at(-1)?.value, 1);
  const localDate = "2010-01-02";
  assert.equal((await importDatedEriScan(file(localDate), companies))?.eri, -1);
  assert.equal((await getEriReadings()).at(-1)?.metadata?.collection, "local");
  assert.equal(await importDatedEriScan(file(localDate), companies), null);
  await saveEriScan(companies, responses, localDate);
  assert.equal((await getEriReadings()).at(-1)?.value, 1);
  assert.equal((await getEriReadings()).at(-1)?.metadata?.collection, undefined);
});
