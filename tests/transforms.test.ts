import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildGlobalRealM2Series,
  computeLiveGlobalM2WithBaseUsdRates,
  convertCountryStocksToUsdTrillions,
} from "../src/lib/transforms/global-m2";
import {
  computeDeltaObservations,
  computeRealPolicyRateSeries,
  computeYoYFromIndex,
} from "../src/lib/transforms/inflation";
import { computeEriFromRevisions, parseOfficialEriCsv } from "../src/lib/ingestors/eri";
import type { Observation } from "../src/lib/types";

describe("Macro Mathematical Transforms", () => {
  it("converts multi-currency M2 stocks accurately using FRED H.10 FX quote conventions", () => {
    const usd = convertCountryStocksToUsdTrillions({
      usBillions: 22000, // $22.0T
      ezMillions: 16_000_000, // €16.0T
      cnHundredMillions: 3_500_000, // ¥350T CNY
      jpHundredMillions: 12_000_000, // ¥1200T JPY
      ukMillions: 3_000_000, // £3.0T
      usdPerEur: 1.1, // €16T * 1.1 = $17.6T
      usdPerGbp: 1.25, // £3T * 1.25 = $3.75T
      jpyPerUsd: 150, // ¥1200T / 150 = $8.0T
      cnyPerUsd: 7.0, // ¥350T / 7.0 = $50.0T
    });

    assert.equal(usd.us, 22);
    assert.equal(usd.ez, 17.6);
    assert.equal(usd.cn, 50);
    assert.equal(usd.jp, 8);
    assert.equal(usd.uk, 3.75);
    assert.equal(usd.total, 101.35);
  });

  it("matches Frankfurter base=USD conversion against FRED convention", () => {
    const live = computeLiveGlobalM2WithBaseUsdRates({
      usBillions: 22000,
      ezMillions: 16_000_000,
      cnHundredMillions: 3_500_000,
      jpHundredMillions: 12_000_000,
      ukMillions: 3_000_000,
      ratesPerUsd: { EUR: 1 / 1.1, CNY: 7.0, JPY: 150, GBP: 1 / 1.25 },
      latestCpi: 320,
      cpiBase: 320,
    });

    assert.ok(Math.abs(live.nominalUsdTrillions - 101.35) < 0.001);
    assert.ok(Math.abs(live.realUsdTrillions - 101.35) < 0.001);
  });

  it("deflates Global Nominal M2 by US CPI into constant-USD Global Real M2 and computes YoY", () => {
    const months = Array.from({ length: 14 }, (_, i) => {
      const y = 2025 + Math.floor(i / 12);
      const m = (i % 12) + 1;
      return `${y}-${String(m).padStart(2, "0")}-01`;
    });

    // Nominal US M2 grows +10% YoY while CPI grows +5% YoY => Real M2 grows ~+4.76% YoY
    const mk = (id: string, fn: (i: number) => number): Observation[] =>
      months.map((obsDate, i) => ({ seriesId: id, obsDate, value: fn(i) }));

    const result = buildGlobalRealM2Series({
      usM2Billions: mk("M2SL", (i) => 20000 * Math.pow(1.1, i / 12)),
      ezM2Millions: [],
      cnM2HundredMillions: [],
      jpM2HundredMillions: [],
      ukM4Millions: [],
      fxUsdPerEur: [],
      fxUsdPerGbp: [],
      fxJpyPerUsd: [],
      fxCnyPerUsd: [],
      usCpiIndex: mk("CPIAUCSL", (i) => 300 * Math.pow(1.05, i / 12)),
    });

    assert.equal(result.points.length, 14);
    assert.ok(result.latestYoYRealPct != null);
    assert.ok(Math.abs(result.latestYoYRealPct - 4.76) < 0.08, `Expected ~4.76%, got ${result.latestYoYRealPct}`);
  });

  it("computes CPI YoY %, Real Policy Rate, and 20D deltas accurately", () => {
    const cpi: Observation[] = [];
    for (let i = 0; i < 13; i++) {
      const y = 2025 + Math.floor(i / 12);
      const m = (i % 12) + 1;
      cpi.push({ seriesId: "CPIAUCSL", obsDate: `${y}-${String(m).padStart(2, "0")}-01`, value: i === 12 ? 309 : 300 });
    }
    const yoy = computeYoYFromIndex(cpi);
    assert.equal(yoy.length, 1);
    assert.equal(yoy[0].value, 3);

    const rp = computeRealPolicyRateSeries(
      [{ seriesId: "DFF", obsDate: "2026-01-15", value: 4.5 }],
      yoy,
    );
    assert.equal(rp.length, 1);
    assert.equal(rp[0].value, 1.5);

    const daily: Observation[] = Array.from({ length: 25 }, (_, i) => ({
      seriesId: "DFII10",
      obsDate: `2026-01-${String(i + 1).padStart(2, "0")}`,
      value: 2.0 + i * 0.02,
    }));
    const d20 = computeDeltaObservations(daily, 20);
    assert.equal(d20, 0.4);
  });

  it("computes Citi ERI diffusion breadth and normalizes percentage CSV imports", () => {
    const scan = computeEriFromRevisions([
      { symbol: "AAPL", sector: "Technology", up4w: 5, down4w: 1 },
      { symbol: "MSFT", sector: "Technology", up4w: 3, down4w: 0 },
      { symbol: "JPM", sector: "Financials", up4w: 1, down4w: 4 },
      { symbol: "XOM", sector: "Energy", up4w: 2, down4w: 2 },
    ]);
    // 2 up, 1 down, 1 flat out of 4 => (2 - 1)/4 = +0.25
    assert.equal(scan.eri, 0.25);
    assert.equal(scan.upCompanies, 2);
    assert.equal(scan.downCompanies, 1);
    assert.equal(scan.flatCompanies, 1);

    const parsedPct = parseOfficialEriCsv("date,eri\n2026-10-01,-25\n2026-11-01,15");
    assert.equal(parsedPct.length, 2);
    assert.equal(parsedPct[0].value, -0.25);
    assert.equal(parsedPct[1].value, 0.15);
  });
});
