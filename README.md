# macropulse

Dynamic 4-pillar macroeconomic & global liquidity dashboard built with Next.js 15, TypeScript, Tailwind CSS, Apache ECharts, Drizzle/PostgreSQL (Neon), and Vercel AI SDK (Groq `openai/gpt-oss-120b` / Gemini / OpenAI / Anthropic).

## Features

- **10Y Real Yield vs. High-Yield Credit Spread** (dual-axis overlay with stress zones)
- **Inflation vs. Federal Reserve Policy Rates** (CPI, Core PCE, 10Y breakeven, and real policy rate gap)
- **Earnings Revision Index (Citi Methodology)** (4-week consensus EPS breadth across 11 S&P 500 sectors + CSV import)
- **Global Real M2 Money Supply** (Big-5 central banks: Fed, PBOC, ECB, BOJ, BoE — USD-converted, CPI-deflated, live FX pulse)
- **Composite Macro Regime Score (0–100)** with credit circuit breaker & **Grounded AI Market Brief**
- **Responsive Sidebar Dashboard** for desktop, tablet, and mobile (dark & light themes)
- **Data Feeds Telemetry** with searchable/filterable status table, mobile cards, and sync history

## Local Development

```bash
npm install
cp .env.example .env.local
# Optional: add GROQ_API_KEY, FRED_API_KEY, DATABASE_URL (empty = built-in local SQLite)
npm run dev
```

## Verification

```bash
npm test
npm run typecheck
npm run build
```

## Deployment (Vercel Hobby + Neon Postgres)

1. Provision a free **Neon Postgres** project and set `DATABASE_URL` to the pooled connection string (`-pooler`).
2. Set `GROQ_API_KEY`, `CRON_SECRET`, and `ADMIN_SECRET` in Vercel environment variables.
3. Optional: set `FRED_API_KEY` for full historical depth on ICE BofA high-yield credit spreads (`BAMLH0A0HYM2`).
4. `vercel.json` is configured with daily weekday crons compatible with the **Vercel Hobby** free tier.
