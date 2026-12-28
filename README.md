# macropulse

Dynamic 4-pillar macroeconomic & global liquidity dashboard built with Next.js 15, TypeScript, Tailwind CSS, Apache ECharts, Drizzle/PostgreSQL (Neon), and Vercel AI SDK (Groq `openai/gpt-oss-120b` / Gemini / OpenAI / Anthropic).

## Features

- **10Y Real Yield vs. High-Yield Credit Spread** (dual-axis overlay with stress zones)
- **Inflation vs. Federal Reserve Policy Rates** (CPI, Core PCE, 10Y breakeven, and real policy rate gap)
- **S&P 500 Earnings Revisions by Sector** (companies with estimates raised minus lowered over 4 weeks, all 500 companies, scanned once a day + CSV import)
- **Global Real M2 Money Supply** (Big-5 central banks: Fed, PBOC, ECB, BOJ, BoE — USD-converted, CPI-deflated, live FX pulse)
- **Composite Macro Regime Score (0–100)** comparing today with history since 1997, with credit circuit breaker & **Grounded AI Market Brief**
- **Responsive Sidebar Dashboard** for desktop, tablet, and mobile (dark & light themes)
- **Data Feeds Telemetry** with searchable/filterable status table, mobile cards, and sync history

## Local Development

```bash
npm install
cp .env.example .env.local
# Optional: add GROQ_API_KEY, FRED_API_KEY, DATABASE_URL (empty = built-in local SQLite)
npm run dev
```

## How the macro score works

Each input with enough history is ranked against its readings from January 1997 or its first available date through the latest observation. Ties count half. The score runs from 0 to 100, with 50 representing a typical reading. Changing the chart range leaves these rankings unchanged. Open **View inputs** for the dates, observation counts, scoring method and weighted calculation.

| Pillar (weight) | Inputs | Better when | History starts |
|---|---|---|---|
| Financial conditions (35%) | High-yield spread (65%), 10Y real yield (35%) | Low | Public spread from Dec 2023, real yield from 1997 |
| Global liquidity (25%) | Real M2 growth over 1 year (70%) and 3 months (30%) | High | 2000 and 1999 |
| Earnings momentum (25%) | S&P 500 net earnings revisions | High | December 2026 |
| Monetary policy (15%) | Distance of core PCE inflation from 2% (55%), real Fed funds rate (45%) | Low | 1997 |

- The 10Y real yield before 2003 is an estimate (10Y Treasury yield minus CPI inflation), because TIPS data starts in 2003.
- Global money supply starts in 1999, when the euro starts. Japan before April 2003 comes from FRED's copy of the Bank of Japan series.
- Ranking requires a span of at least ten years and observations in at least 120 distinct months. Until comparable earnings history reaches this threshold, the 25% earnings pillar uses its existing fixed scale. With no comparable scan or import it scores a neutral 50. The remaining inputs account for up to 75% of the composite.
- A fast rise in spreads or real yields within 20 days still takes points off, and a spread of 600 bps or a 100 bps jump still caps the total at 24.

The public dashboard uses the shorter FRED window for high-yield spreads. While this input (22.75% of the score) and earnings (25%) use fixed scales, historical ranks cover 52.25% of the score. A private database with the full high-yield history can produce a different score for the same day.

## Earnings revisions

The scan checks Nasdaq's analyst forecasts for 500 companies in 11 sectors. The roster comes from [datasets/s-and-p-500-companies](https://github.com/datasets/s-and-p-500-companies), with a bundled copy as backup. A company with multiple share classes counts once. At two requests per second the scan takes about four minutes. It stops on a feed refusal and saves a result only if at least 95% of all companies and 80% of each sector have usable forecasts.

For each company the scan sums upward and downward estimate changes over four weeks across up to two annual forecasts, using quarterly forecasts if annual rows are absent. The larger count determines the direction. Equal counts are flat. Missing counts are excluded. Net breadth is (companies up − companies down) / covered companies. Expand **Companies by sector** for the tickers in each group. The old 44-company sample is excluded from both the score and the chart.

The existing `sync-eri` job requests a scan once per weekday on Vercel. A standalone dashboard uses the built-in timer. The feed can change or refuse access. Use it only with permission. A failed scan preserves the last good reading and reports the failure in **Data feeds**.

### VPS earnings collector

Production keeps the website, database access, scoring and AI on Vercel. The VPS runs only the collector. It uses outbound HTTPS and needs no inbound web port, database connection string, AI key, admin key or Vercel token.

1. Build the standalone collector with `npm run build:collector`. Install `out/eri-collector.cjs` as `/opt/macropulse-eri/collector.cjs` and `scripts/macropulse-eri.service` as `/etc/systemd/system/macropulse-eri.service`. The unit uses `/usr/bin/node` and a temporary, unprivileged system account.
2. Keep `/etc/macropulse-eri/` private to root (0700). Its `site` file contains `MACROPULSE_ORIGIN=https://your-production-host`. Its `collector` file contains a dedicated random 32-byte value encoded as hex. Protect both files with mode 0600. Keep this credential out of Git, URLs, command arguments and logs.
3. Set the same value as the sensitive, production-only `ERI_COLLECTOR_SECRET` and keep a separate `CRON_SECRET`. Redeploy the website. Reload systemd and enable the service. The worker checks for requested scans every 15 minutes. It never chooses a scan date or starts a new scan on its own.
4. The existing Vercel job queues one request per UTC day. The worker has a 15-minute lease to complete the scan. Vercel verifies the date, company list, counts and sector coverage, computes breadth, stores the reading and refreshes the score. A new verified scan can replace a same-day local fallback. Completed dates cannot be queued again. An interrupted lease can be reclaimed twice. A provider refusal stops collection and requires a new authorized request.
5. Inspect `systemctl status macropulse-eri` and `journalctl -u macropulse-eri` alongside **Data feeds → Recent sync runs**. A successful delivery is labeled **VPS scan** in **Earnings revisions**. For a manual run use the existing protected Vercel job. Allow time for the worker to pick up the request plus about four minutes for the scan.

To return to in-process collection, stop and disable the collector, remove `ERI_COLLECTOR_SECRET` from production and redeploy. Saved readings are retained.

### Recover a missing sector scan

The following one-off recovery applies to **in-process mode** with `ERI_COLLECTOR_SECRET` unset. The scanner stops on a refusal or once 26 missing results make 95% coverage impossible.

1. On a machine with permitted Nasdaq access, run `npm run prepare:eri`. It writes `data/eri-scan-YYYY-MM-DD.txt` only after the same roster and coverage checks used by the dashboard. Keep this file out of Git.
2. For one deployment, provide the single line from that file as the server-only environment variable `ERI_VERIFIED_SCAN`. Use the sensitive setting in Vercel and deploy.
3. Run the existing `/api/cron/sync-eri` job. It tries the hosted feed first. On failure it can import the local counts if the date is valid, membership matches and there is no same-day or newer scan. An import recalculates the score, marks the run as partial and labels the chart with the actual date and source.
4. Check **Data feeds** and **Earnings revisions**, then remove the variable and redeploy. Verify that the chart still shows the saved observation. A later successful hosted scan takes precedence. A dated import cannot update itself on subsequent days.

### Import historical revisions

Under **Earnings revisions → Import CSV**, use one S&P 500 four-week net breadth observation per date, starting in 1997 or later. Use the actual membership on each observation date. The importer checks the file layout, dates, values and count coverage. Check the source methodology before importing. The app cannot infer the underlying universe from a percentage alone.

| CSV header | Value format |
|---|---|
| `date,value` | Fraction from −1 to 1 |
| `date,percent` | Percentage points from −100 to 100 |
| `date,up,down,flat,unavailable` | Company counts, excluding unavailable names from the denominator. The last column is optional. |

Use ISO dates (`YYYY-MM-DD`). A month (`YYYY-MM`) means its first day. An invalid row or duplicate date rejects the entire file. Saved dates are preserved. Imports are stored separately from live scans, which take precedence on the same date. **Over time** shows the four-week moving average when the window has multiple observations. The score uses the available readings in each trailing 28-day window. Protect `/api/eri/import` with `ADMIN_SECRET` on shared deployments.

### Forecast activity archive

**Archive** shows the share of US stocks with a change in the mean annual EPS forecast each month from January 1997 through November 2025. This broader sample includes fiscal-year rollovers. A change in the [forecast ratio](https://github.com/OpenSourceAP/CrossSection/blob/master/Signals/pyCode/Predictors/AnalystRevision.py) cannot reliably identify upgrades or downgrades. The archive is excluded from the score.

The monthly totals are derived from [Open Source Asset Pricing, Chen & Zimmermann (2022)](https://huggingface.co/datasets/OpenSourceAP/CrossSection), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). To regenerate the bundled totals, run `npm run build:forecast-archive -- AnalystRevision_1997-2010.csv AnalystRevision_2011-2025.csv` with paths to the two extracts sorted by month and PERMNO.

## High-yield spread history

In **Overview → Real yield and credit spread**, select **Max** or open `/?range=MAX#chart-real-yield`. The orange line is the [ICE BofA US High Yield Index Option-Adjusted Spread (BAMLH0A0HYM2)](https://fred.stlouisfed.org/series/BAMLH0A0HYM2). Check the dates below the chart for its available history. The separate Moody’s Baa line measures investment-grade credit.

**Keep the January 1997 backfill private.** The public Vercel site uses the shorter series from FRED. Before running `npm run backfill:hy`, check `DATABASE_URL` in your shell and `.env.local`. Use the default local SQLite database or a private database. The dashboard API serves stored observations, so never point this command at the public site's database.

The command verifies the [November 4, 2025 capture of FRED’s CSV](https://web.archive.org/web/20251104204105id_/https://fred.stlouisfed.org/graph/fredgraph.csv?id=BAMLH0A0HYM2) through November 3, 2025 against [recent FRED data](https://fred.stlouisfed.org/data/BAMLH0A0HYM2) and existing observations. It skips missing values and keeps weekend month-end readings. Regular syncs preserve older rows. Rerun the command to refresh the local CSV.

- `data/BAMLH0A0HYM2-2025-11-04.csv` caches the original capture for reuse. If the archive is unavailable, a [pinned copy of the FRED series](https://raw.githubusercontent.com/maaurocp/Trading_Protocol/bf64e83fa4c2a6e72c37d3883476dc81bd9d2e31/data/raw/fred_BAMLH0A0HYM2.csv) is accepted only if the same date range in FRED’s CSV format matches the original SHA-256 checksum.
- `data/BAMLH0A0HYM2-since-1997.csv` contains observation dates, percent and basis points (1 percentage point = 100 bps).

Keep both files and the database private. The [ICE terms in FRED’s notes](https://fred.stlouisfed.org/series/BAMLH0A0HYM2) require prior written permission for redistribution or public display.

## Verification

```bash
npm test
npm run typecheck
npm run build
```

## Deployment (Vercel Hobby + Neon Postgres)

1. Provision a free **Neon Postgres** project and set `DATABASE_URL` to the pooled connection string (`-pooler`).
2. Set `GROQ_API_KEY`, `CRON_SECRET`, and `ADMIN_SECRET` in Vercel environment variables.
   Keep Fluid Compute on (the default): the daily earnings scan needs the 300-second function limit.
3. Optionally set `FRED_API_KEY` to use the FRED API. It does not extend the three-year ICE data window.
4. `vercel.json` is configured with daily weekday crons compatible with the **Vercel Hobby** free tier.
