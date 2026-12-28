import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { saveRegimeSnapshot, upsertObservations } from "../src/db/store";
import { getDashboardPayload } from "../src/lib/dashboard-data";
import { computeCurrentMetricsSnapshot } from "../src/lib/engine/pipeline";
import { scoreMacroRegime } from "../src/lib/engine/regime-scorer";
import { parseFredCsv } from "../src/lib/ingestors/fred";
import { HY_ARCHIVE, mergeHyHistory } from "../src/lib/ingestors/hy-history";
import { parseTimeRange } from "../src/lib/time-range";

describe("High-yield OAS history", () => {
  const archive = parseFredCsv(
    "observation_date,BAMLH0A0HYM2\n2023-12-29,3.34\n2023-12-31,3.39\n2024-01-01,.\n2024-01-02,3.54",
  );
  const live = [{ obsDate: "2024-01-02", value: 3.54 }, { obsDate: "2024-01-03", value: 3.71 }];

  it("opens the Max link and keeps the default range for missing or unknown values", () => {
    assert.equal(parseTimeRange("max"), "MAX");
    assert.equal(parseTimeRange("3Y"), "3Y");
    assert.equal(parseTimeRange(null), "10Y");
    assert.equal(parseTimeRange("all"), "10Y");
  });

  it("keeps month-end weekend closes, skips holidays and merges the shared date only once", () => {
    const merged = mergeHyHistory(archive, [], live);
    assert.equal(merged.overlap, 1);
    assert.deepEqual(merged.points.map((p) => p.obsDate), ["2023-12-29", "2023-12-31", "2024-01-02", "2024-01-03"]);
    assert.deepEqual(mergeHyHistory(archive, merged.points, live), merged);
  });

  it("rejects conflicts and missing coverage before updating the database", () => {
    assert.throws(() => mergeHyHistory(archive, [], []), /no current/i);
    assert.throws(() => mergeHyHistory(archive, live, [{ ...live[0], value: 354 }]), /conflicting/i);
    assert.throws(() => mergeHyHistory(archive, [], [live[1]]), /no overlap/i);
    assert.throws(() => mergeHyHistory(archive, live, [{ obsDate: "2024-02-01", value: 3.4 }]), /missing/i);
  });

  it("keeps every daily spread in Max after a rolling refresh, independent of Treasury dates", async (t) => {
    process.env.DATABASE_URL = "";
    process.env.SQLITE_PATH = ":memory:";
    t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
    await upsertObservations("BAMLH0A0HYM2", [
      { obsDate: "1996-12-31", value: 3.13 },
      { obsDate: "1997-01-02", value: 3.06 },
      { obsDate: "2008-12-15", value: 21.82 },
      ...archive,
    ], { source: HY_ARCHIVE.source });
    await upsertObservations("BAMLH0A0HYM2", live);
    await upsertObservations("DFII10", [{ obsDate: "2024-01-04", value: 1.8 }]);
    await upsertObservations("GLOBAL_REAL_M2", [{ obsDate: "2024-01-01", value: 100 }]);
    await saveRegimeSnapshot(scoreMacroRegime(await computeCurrentMetricsSnapshot()));

    const { charts } = await getDashboardPayload("MAX");
    assert.equal(charts.hyArchiveUrl, HY_ARCHIVE.url);
    assert.deepEqual(charts.realYieldVsHy.map((p) => p.hySpreadBps), [306, 2182, 334, 339, 354, 371, null]);
    assert.equal(charts.realYieldVsHy[0].date, "1997-01-02");
    assert.equal(charts.realYieldVsHy.at(-1)?.realYield10y, 1.8);
  });
});
