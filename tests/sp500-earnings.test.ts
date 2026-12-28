import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isEriScanDue } from "../src/lib/auto-sync";
import {
  comparableEriReadings,
  computeEriFromRevisions,
  FeedRefusedError,
  findCoverageProblem,
  scanRevisions,
} from "../src/lib/ingestors/eri";
import { bundledSp500Companies, GICS_SECTORS, parseSp500Csv } from "../src/lib/ingestors/sp500";
import type { SyncRun } from "../src/lib/types";

const companies = bundledSp500Companies();
const answered = companies.map((c) => ({ ...c, up4w: 1, down4w: 0 }));

describe("S&P 500 earnings revisions", () => {
  it("bundles 500 different companies in all 11 sectors", () => {
    assert.equal(companies.length, 500);
    assert.equal(new Set(companies.map((c) => c.symbol)).size, 500);
    assert.equal(GICS_SECTORS.length, 11);
    assert.equal(computeEriFromRevisions(answered).sectors.length, 11);
  });

  it("reads the public list and counts a company with two share classes once", () => {
    const parsed = parseSp500Csv(
      [
        "Symbol,Security,GICS Sector,GICS Sub-Industry,Headquarters Location,Date added,CIK,Founded,Exchange",
        'MMM,3M,Industrials,Industrial Conglomerates,"Saint Paul, Minnesota",1957-03-04,66740,1902,NYSE',
        'GOOGL,Alphabet Inc. (Class A),Communication Services,Interactive Media,"Mountain View, California",2014-04-03,1652044,1998,NASDAQ',
        'GOOG,Alphabet Inc. (Class C),Communication Services,Interactive Media,"Mountain View, California",2006-04-03,1652044,1998,NASDAQ',
      ].join("\n"),
    );
    assert.deepEqual(parsed, [
      { symbol: "MMM", sector: "Industrials" },
      { symbol: "GOOGL", sector: "Communication Services" },
    ]);
    assert.deepEqual(parseSp500Csv("<html>Not found</html>"), []);
  });

  it("stops asking as soon as the feed refuses", async () => {
    const asked: string[] = [];
    await assert.rejects(
      scanRevisions(
        companies,
        async (symbol) => {
          asked.push(symbol);
          if (asked.length === 3) throw new FeedRefusedError("HTTP 403");
          return { up4w: 1, down4w: 0 };
        },
        1,
      ),
      FeedRefusedError,
    );
    assert.equal(asked.length, 3);
  });

  it("loses only one company when a single request fails", async () => {
    const rows = await scanRevisions(
      companies.slice(0, 5),
      async (symbol) => {
        if (symbol === companies[1].symbol) throw new Error("timeout");
        return { up4w: 0, down4w: 2 };
      },
      1,
    );
    assert.equal(rows.length, 4);
  });

  it("refuses to save a partial scan or a scan with a missing sector", () => {
    assert.equal(findCoverageProblem(answered, companies), null);
    assert.equal(findCoverageProblem(answered.slice(3), companies), null);
    assert.match(findCoverageProblem(answered.slice(0, 400), companies) ?? "", /Only 400 of 500/);
    const withoutEnergy = answered.filter((r) => r.sector !== "Energy");
    assert.match(findCoverageProblem(withoutEnergy, companies) ?? "", /Only 0 of 22 Energy/);
  });

  it("ignores readings from the old 44-company sample but keeps imported rows", () => {
    const readings = [
      { seriesId: "ERI_US", obsDate: "2026-12-22", value: 0.1, metadata: null },
      { seriesId: "ERI_US", obsDate: "2026-12-23", value: 0.05, metadata: { basketSize: 44 } },
      { seriesId: "ERI_US", obsDate: "2026-12-28", value: -0.03, metadata: { basketSize: 497 } },
    ];
    assert.deepEqual(comparableEriReadings(readings).map((r) => r.obsDate), ["2026-12-22", "2026-12-28"]);
  });

  it("scans once per weekday and waits three hours after a failure", () => {
    const run = (status: SyncRun["status"], finishedAt: string): SyncRun => ({
      id: 1, jobName: "sync-eri", status, rowsUpserted: 1, errorMessage: null, startedAt: finishedAt, finishedAt,
    });
    const monday = new Date("2026-12-28T09:00:00Z");
    const saturday = new Date("2026-12-26T09:00:00Z");
    assert.equal(isEriScanDue(undefined, saturday), true);
    assert.equal(isEriScanDue(run("ok", "2026-12-28T00:10:00Z"), monday), false);
    assert.equal(isEriScanDue(run("ok", "2026-12-25T00:10:00Z"), monday), true);
    assert.equal(isEriScanDue(run("ok", "2026-12-25T00:10:00Z"), saturday), false);
    assert.equal(isEriScanDue(run("error", "2026-12-28T07:00:00Z"), monday), false);
    assert.equal(isEriScanDue(run("error", "2026-12-28T05:59:00Z"), monday), true);
  });
});
