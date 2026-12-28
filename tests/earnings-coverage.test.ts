import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import { parseOfficialEriCsv } from "../src/lib/eri-history";
import {
  comparableEriReadings, computeEriFromRevisions, decodeEriScan, findCoverageProblem, parseNasdaqRevisions, scanRevisions,
} from "../src/lib/ingestors/eri";
import { bundledSp500Companies } from "../src/lib/ingestors/sp500";
import { computeTrailingAverage, rankInHistory } from "../src/lib/transforms/inflation";
import { hasScoringHistory } from "../src/lib/engine/regime-scorer";
import forecastArchive from "../src/lib/forecast-archive.json";

const roster = bundledSp500Companies();
const today = "2026-12-28";
const unavailable = ["BRK.B", "CBOE", "L"];

describe("S&P 500 company coverage", () => {
  it("stops a failed feed once the 95% coverage threshold is impossible", async () => {
    let calls = 0;
    await assert.rejects(scanRevisions(roster, async () => {
      calls++;
      return null;
    }, 1), /26 missing or invalid forecasts/);
    assert.equal(calls, 26);
    let misses = 0;
    const rows = await scanRevisions(roster, async () => ++misses <= 25 ? null : { up4w: 0, down4w: 0 }, 0);
    assert.equal(rows.length, 475);
  });

  it("accepts only dated company counts matching the full roster and every coverage check", () => {
    const rows = roster.map(({ symbol, sector }) => unavailable.includes(symbol)
      ? [symbol, sector, null, null] : [symbol, sector, 1, 0]);
    const read = (data: unknown[], date = today) => decodeEriScan(JSON.stringify({ date, rows: data }), roster, today);
    const scan = read(rows);
    const packed = "gz1:" + gzipSync(JSON.stringify({ date: today, rows })).toString("base64url");
    assert.deepEqual(decodeEriScan(packed, roster, today), scan);
    assert.throws(() => decodeEriScan(packed.slice(0, -12), roster, today), /format/);
    assert.throws(() => decodeEriScan("gz1:" + gzipSync("x".repeat(50000)).toString("base64url"), roster, today), /format/);
    assert.equal(scan.obsDate, today);
    assert.equal(scan.basketSize, 497);
    assert.equal(scan.upCompanies, 497);
    assert.equal(scan.eri, 1);
    assert.throws(() => read(rows, "2026-12-29"));
    assert.throws(() => read(rows, "2026-02-29"));
    assert.throws(() => read(rows.slice(1)));
    assert.throws(() => read([rows[1], ...rows.slice(1)]));
    assert.throws(() => read([[rows[0][0], "Fake", 0, 0], ...rows.slice(1)]));
    assert.throws(() => read(rows.map(([symbol, sector], i) => [symbol, sector, i < 26 ? null : 1, i < 26 ? null : 0])));
    for (const invalid of [null, "0", false, -5, 1.2]) {
      assert.throws(() => read([[...rows[0].slice(0, 2), invalid, 0], ...rows.slice(1)]));
    }
    assert.throws(() => decodeEriScan("bad private input", roster, today), /Invalid dated earnings scan/);
  });

  it("accepts zero revisions only if real counts are present and validates the four-week window", () => {
    const zero = { up: 0, down: "0", noOfEstimates: "2" };
    const yearly = (row: object) => parseNasdaqRevisions({ yearlyForecast: { rows: [row] } });
    assert.deepEqual(yearly(zero), { up4w: 0, down4w: 0 });
    for (const value of [undefined, null, false, true, "", " ", "N/A", "NaN", "-1", -1, 0.1, "1.2", Infinity]) {
      assert.equal(yearly({ ...zero, up: value }), null);
      assert.equal(yearly({ ...zero, down: value }), null);
    }
    assert.equal(yearly({ ...zero, noOfEstimates: 0 }), null);
    assert.equal(parseNasdaqRevisions({ yearlyForecast: { headers: { up: "30 days", down: "30 days" }, rows: [zero] } }), null);
    assert.equal(parseNasdaqRevisions({ yearlyForecast: { rows: [zero, { up: 1 }] } }), null);
    assert.equal(parseNasdaqRevisions({ yearlyForecast: null, quarterlyForecast: null }), null);
  });

  it("uses at most the first two annual forecasts and falls back to quarters only when annual rows are absent", () => {
    const yearlyForecast = { rows: [{ up: 1, down: "3" }, { up: "4", down: 2 }, { up: 7, down: 9 }] };
    const quarterlyForecast = { rows: [{ up: 2, down: 1 }] };
    assert.deepEqual(parseNasdaqRevisions({ yearlyForecast, quarterlyForecast }), { up4w: 5, down4w: 5 });
    assert.deepEqual(parseNasdaqRevisions({ quarterlyForecast }), { up4w: 2, down4w: 1 });
  });

  it("shows all 500 tickers while computing breadth from the 497 usable results", () => {
    const rows = roster.filter((c) => !unavailable.includes(c.symbol)).map((c, i) => ({
      ...c, up4w: i < 163 ? 1 : 0, down4w: i >= 163 && i < 348 ? 1 : 0,
    }));
    assert.equal(findCoverageProblem(rows, roster), null);
    assert.match(findCoverageProblem(rows, roster.slice(1)) ?? "", /complete roster/);
    assert.ok(findCoverageProblem([{ ...rows[0], up4w: NaN }, ...rows.slice(1)], roster));
    assert.ok(findCoverageProblem([{ ...rows[0], down4w: -1 }, ...rows.slice(1)], roster));
    assert.ok(findCoverageProblem([...rows, rows[0]], roster));
    assert.ok(findCoverageProblem([...rows.slice(1), { ...rows[0], sector: "Unknown" }], roster));
    const result = computeEriFromRevisions(rows, today, "test", roster);
    assert.deepEqual([result.universeSize, result.basketSize, result.upCompanies, result.downCompanies,
      result.flatCompanies, result.eri], [500, 497, 163, 185, 149, -0.0443]);
    assert.equal(result.sectors.length, 11);
    const financials = result.sectors.find((s) => s.sector === "Financials")!;
    assert.deepEqual(financials.symbols?.unavailable, unavailable);
    assert.equal(financials.total, 74);
    const listed = result.sectors.flatMap((s) => Object.values(s.symbols!).flat()).sort();
    assert.deepEqual(listed, roster.map((c) => c.symbol).sort());
    for (const s of result.sectors) {
      assert.equal(s.total, s.symbols!.up.length + s.symbols!.down.length + s.symbols!.flat.length);
      assert.equal(s.eri, Number(((s.upCompanies - s.downCompanies) / s.total).toFixed(4)));
    }
  });
});

describe("Earnings history for the macro score", () => {
  it("rejects incompatible files and aborts on any invalid row", () => {
    for (const csv of [
      '"permno","yyyymm","AnalystRevision"\n10001,199701,1',
      "10001,199701,1", "199701,1", "2026-12-28,", "2026-12-28,1.04",
      "2026-11-10,0.05\n2026-11-11,NaN", "2026-11-10,0.05\n2026-11-10,0.1",
      "2026-02-29,0.1", "1996-12-31,0.05", "2026-12-29,-0.05",
      "date,value\n2026-12-01,0.01\n2026-12-02,5%", "date,percent\n2026-12-01,-101",
      "date,up,down,flat\n2026-12-01,10,20,14",
      "date,up,down,flat,unavailable\n2026-12-01,163,185,110,42",
    ]) assert.throws(() => parseOfficialEriCsv(csv, today), Error, csv);
  });

  it("supports labeled percentages, decimal fractions and company counts without unavailable companies", () => {
    const parsed = [{ obsDate: today, value: -0.0443 }];
    for (const csv of [
      "date,up,down,flat,unavailable\n2026-12-28,163,185,149,3",
      "date,up,down,flat\n2026-12-28,163,185,149",
      "date,value\n2026-12-28,-0.0443", "date,percent\n2026-12-28,-4.43", "2026-12-28,-4.43%",
    ]) assert.deepEqual(parseOfficialEriCsv(csv, today), parsed);
    assert.deepEqual(parseOfficialEriCsv("date,percent\n2026-12-28,0.4", today), [{ obsDate: today, value: 0.004 }]);
  });

  it("merges by date with live priority, retaining only eligible readings and no look-ahead", () => {
    const live = { obsDate: today, seriesId: "ERI_US", value: 0.1, metadata: { basketSize: 497 } };
    const prior = { obsDate: "2026-12-21", seriesId: "ERI_US_HISTORY", value: -0.1 };
    const data = comparableEriReadings(
      [live, { ...live, obsDate: prior.obsDate, metadata: { basketSize: 44 } }],
      [{ ...prior, obsDate: today }, prior, { ...prior, obsDate: "2027-01-01" }], today,
    );
    assert.deepEqual(data, [prior, live]);
    const averages = computeTrailingAverage(data, 28);
    assert.deepEqual(averages.map((p) => p.count), [1, 2]);
    assert.equal(averages.at(-1)?.value, 0);
    assert.equal(computeTrailingAverage([{ ...prior, obsDate: "2026-11-30" }, live], 28).at(-1)?.count, 1);
  });

  it("requires both ten years and usable monthly coverage and filters dates outside the scoring window", () => {
    const sparse = rankInHistory([
      { date: "1996-01-01", value: 5 }, { date: "1997-01-01", value: 1 },
      { date: today, value: 2 }, { date: "2027-01-01", value: 7 },
    ], today);
    assert.equal(sparse?.rank, 75);
    assert.equal(sparse?.count, 2);
    assert.equal(sparse?.through, today);
    assert.equal(hasScoringHistory(sparse), false);
    const months = Array.from({ length: 121 }, (_, i) => ({
      date: new Date(Date.UTC(2010, i, 1)).toISOString().slice(0, 10), value: i,
    }));
    assert.equal(hasScoringHistory(rankInHistory(months.slice(0, 120), today)), false);
    assert.equal(hasScoringHistory(rankInHistory(months, today)), true);
  });

  it("keeps the monthly research archive separate from ERI imports", () => {
    assert.equal(forecastArchive.length, 347);
    assert.equal(forecastArchive[0].date, "1997-01");
    assert.equal(forecastArchive.at(-1)?.date, "2025-11");
    assert.equal(forecastArchive.reduce((sum, r) => sum + r.total, 0), 1_290_582);
    assert.ok(forecastArchive.every((m) => m.total > 0 && m.changed <= m.total));
  });
});
