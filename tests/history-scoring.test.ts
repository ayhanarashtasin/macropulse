import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildDeterministicBrief } from "../src/lib/engine/ai-brief";
import { scoreMacroRegime, weightedPillarTotal } from "../src/lib/engine/regime-scorer";
import { fetchJapanM2 } from "../src/lib/ingestors/central-banks";
import { buildGlobalRealM2Series } from "../src/lib/transforms/global-m2";
import {
  computeTrailingAverage,
  estimateRealYieldBeforeTips,
  rankInHistory,
} from "../src/lib/transforms/inflation";
import type { HistoryRank, MacroMetricsSnapshot, Observation } from "../src/lib/types";

const obs = (points: Array<[string, number]>): Observation[] =>
  points.map(([obsDate, value]) => ({ seriesId: "TEST", obsDate, value }));

const months = (first: string, count: number, value: (i: number) => number): Observation[] =>
  Array.from({ length: count }, (_, i) => {
    const d = new Date(`${first}T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() + i);
    return { seriesId: "TEST", obsDate: d.toISOString().slice(0, 10), value: value(i) };
  });

const rank = (value: number, years = 29.9): HistoryRank => ({ rank: value, from: "1997-01-02", years });

function metrics(history: MacroMetricsSnapshot["history"]): MacroMetricsSnapshot {
  return {
    asOf: "2026-12-28T00:00:00Z",
    realYield10y: 2.86, realYield10yDate: "2026-12-23", realYield10yDelta20dBps: 7,
    hySpreadBps: 355, hySpreadDate: "2026-12-23", hySpreadDelta20dBps: -22,
    cpiYoY: 3.1, cpiDate: "2026-11-01", corePceYoY: 3.41, corePceDate: "2026-11-01",
    breakeven10y: 2.3, breakeven10yDate: "2026-12-23",
    fedFundsRate: 4.14, fedFundsDate: "2026-12-23", fedTargetUpper: 4.25, fedTargetLower: 4, realPolicyRate: 0.73,
    eriLatest: 0, eriMa4w: 0, eriDate: "2026-12-28", eriSource: "Test",
    globalRealM2Trillions: 108, globalNominalM2Trillions: 108, globalRealM2YoY: 3.22, globalRealM2Ann3m: -4.03,
    globalM2Date: "2026-11-01", globalM2Breakdown: { us: 23, ez: 18, cn: 50, jp: 9, uk: 4 },
    circuitBreakerActive: false, circuitBreakerReason: null,
    history,
  };
}

const allAt = (value: number, years?: number): NonNullable<MacroMetricsSnapshot["history"]> => ({
  hySpread: rank(value, years), realYield10y: rank(value, years), realM2YoY: rank(value, years),
  realM2Ann3m: rank(value, years), inflationGap: rank(value, years), realPolicyRate: rank(value, years),
  earningsRevisions: rank(value, years),
});

describe("Scores based on history", () => {
  it("ranks the latest reading among all past readings", () => {
    const series = [3, 1, 2, 5, 4].map((value, i) => ({ date: `${2000 + i}-01-01`, value }));
    assert.equal(rankInHistory(series)?.rank, 70); // three below, itself counts half
    assert.equal(rankInHistory(series)?.from, "2000-01-01");
    assert.equal(rankInHistory(series)?.years, 4);
    assert.equal(rankInHistory([2, 2, 2, 2].map((value, i) => ({ date: `200${i}-01-01`, value })))?.rank, 50);
    assert.equal(rankInHistory([]), null);
  });

  it("gives every pillar 50 when every input is typical, and rewards the right direction", () => {
    const typical = scoreMacroRegime(metrics(allAt(50)));
    assert.deepEqual(
      [typical.compositeScore, typical.finCondScore, typical.liquidityScore, typical.earningsScore, typical.policyScore],
      [50, 50, 50, 50, 50],
    );
    // Low spreads, yields, inflation gap and policy rate are good; high money growth and revisions are good
    const good = scoreMacroRegime(metrics({
      hySpread: rank(10), realYield10y: rank(10), inflationGap: rank(10), realPolicyRate: rank(10),
      realM2YoY: rank(90), realM2Ann3m: rank(90), earningsRevisions: rank(90),
    }));
    assert.equal(good.compositeScore, 90);
    assert.equal(good.verdict, "FAVORABLE");
  });

  it("rounds a weighted score of 43.50 up to 44 as shown in the input breakdown", () => {
    const scored = scoreMacroRegime(metrics({
      hySpread: rank(44), realYield10y: rank(44), realM2YoY: rank(33), realM2Ann3m: rank(33),
      earningsRevisions: rank(50), inflationGap: rank(79), realPolicyRate: rank(79),
    }));
    assert.deepEqual(scored.pillars.map((p) => p.score), [56, 33, 50, 21]);
    assert.equal(weightedPillarTotal(scored.pillars), 43.5);
    assert.equal(scored.compositeScore, 44);
  });

  it("counts only ranked inputs in the displayed share of the score", () => {
    const score = (history: MacroMetricsSnapshot["history"]) => scoreMacroRegime(metrics(history));
    assert.equal(score(undefined).metrics.historicalWeight, 0);
    assert.equal(score(allAt(30)).metrics.historicalWeight, 1);
    const sparse = { ...rank(90), through: "2026-12-28", count: 2, months: 2 };
    const partial = score({ ...allAt(30), earningsRevisions: sparse });
    assert.equal(partial.metrics.historicalWeight, 0.75);
    assert.equal(partial.earningsScore, score(undefined).earningsScore);
    assert.deepEqual(partial.pillars.map((p) => p.weight), [0.35, 0.25, 0.25, 0.15]);
    const less = score({ ...allAt(30), earningsRevisions: sparse, realM2Ann3m: null });
    assert.equal(less.metrics.historicalWeight, 0.675);
  });

  it("explains each score in words with the start year", () => {
    const scored = scoreMacroRegime(metrics({ ...allAt(50), hySpread: rank(27.9), realYield10y: rank(86.1), inflationGap: rank(99.98) }));
    const lines = scored.pillars.flatMap((p) => p.history ?? []);
    assert.ok(lines.includes("High-yield spread 355 bps: tighter than 72% of days since 1997"), lines.join("\n"));
    assert.ok(lines.includes("10Y real yield 2.86%: higher than 86% of days since 1997"));
    assert.ok(lines.includes("Core PCE inflation 3.4%: further from the 2% target than 99% of months since 1997"));
  });

  it("keeps the fixed scale, and says so, while a history is shorter than ten years", () => {
    const short = scoreMacroRegime(metrics(allAt(5, 3)));
    const none = scoreMacroRegime(metrics(undefined));
    assert.equal(short.compositeScore, none.compositeScore);
    assert.match(short.pillars[2].history![0], /fixed scale, history only starts in Jan 1997/);
    assert.match(none.pillars[2].history![0], /fixed scale, no history loaded/);
  });

  it("writes a brief that agrees with the scores", () => {
    const brief = (values: MacroMetricsSnapshot) =>
      buildDeterministicBrief({ id: 1, computedAt: "2026-12-28T00:00:00Z", ...scoreMacroRegime(values) }, []);

    // Money is growing, but more slowly than usual: that is a risk, not a tailwind
    const slowMoney = brief(metrics({ ...allAt(50), realM2YoY: rank(20), realM2Ann3m: rank(20) }));
    assert.ok(slowMoney.keyRisks.some((line) => line.includes("Global Real M2")));
    assert.ok(!slowMoney.keyTailwinds.some((line) => line.includes("Global Real M2")));
    assert.ok(brief(metrics(allAt(50))).keyTailwinds.some((line) => line.includes("Global Real M2")));

    const noScanYet = brief({ ...metrics(allAt(50)), eriLatest: null, eriMa4w: null, eriDate: null });
    assert.match(noScanYet.executiveSummary, /first S&P 500 earnings scan has not finished/);
    assert.doesNotMatch(JSON.stringify(noScanYet), /N\/A/);
  });

  it("averages four weeks of readings whether they are weekly or daily", () => {
    const weekly = obs([["2026-11-02", 10], ["2026-11-09", 1], ["2026-11-16", 2], ["2026-11-23", 3], ["2026-11-30", 4]]);
    assert.equal(computeTrailingAverage(weekly, 28).at(-1)?.value, 2.5); // the reading 28 days back has dropped out
    const daily = obs(Array.from({ length: 40 }, (_, i) => [`2026-${i < 30 ? "11" : "12"}-${String((i % 30) + 1).padStart(2, "0")}`, i]));
    assert.equal(computeTrailingAverage(daily, 28).at(-1)?.value, 25.5); // days 12 to 39
  });

  it("estimates the real yield only before TIPS data starts", () => {
    const estimate = estimateRealYieldBeforeTips(
      obs([["1997-01-02", 6.54], ["2002-12-31", 3.83], ["2003-01-02", 4.07]]),
      [{ date: "1997-01-01", value: 3.04 }, { date: "2002-12-01", value: 2.48 }, { date: "2003-01-01", value: 2.76 }],
    );
    assert.deepEqual(estimate, [{ date: "1997-01-02", value: 3.5 }, { date: "2002-12-31", value: 1.35 }]);
  });
});

describe("Longer money supply history", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = realFetch; });

  it("puts FRED's yen series before the Bank of Japan series and converts it to 100 million yen", async () => {
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("stlouisfed.org")) {
        return new Response("observation_date,MYAGM2JPM189N\n2003-02-01,670000000000000\n2003-03-01,674000000000000\n2003-04-01,999\n");
      }
      return Response.json({
        STATUS: 200,
        RESULTSET: [{ VALUES: { SURVEY_DATES: [200304, 200305], VALUES: [6767067, 6800000] } }],
      });
    }) as typeof fetch;

    assert.deepEqual(await fetchJapanM2("199701"), [
      { obsDate: "2003-02-01", value: 6700000 },
      { obsDate: "2003-03-01", value: 6740000 },
      { obsDate: "2003-04-01", value: 6767067 },
      { obsDate: "2003-05-01", value: 6800000 },
    ]);
  });

  it("starts global money supply only when real exchange rates exist", () => {
    const flat = (start: string, count: number, value: number) => months(start, count, () => value);
    const result = buildGlobalRealM2Series({
      usM2Billions: flat("1997-01-01", 30, 4000), ezM2Millions: flat("1997-01-01", 30, 4_000_000),
      cnM2HundredMillions: [], jpM2HundredMillions: [], ukM4Millions: [],
      fxUsdPerEur: flat("1999-01-04", 6, 1.17), fxUsdPerGbp: [], fxJpyPerUsd: [], fxCnyPerUsd: [],
      usCpiIndex: flat("1997-01-01", 30, 165),
    });
    assert.equal(result.points[0].obsDate, "1999-01-01");
  });
});
