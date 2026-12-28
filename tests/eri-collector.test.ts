import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { it } from "node:test";
import { NextRequest } from "next/server";
import { POST as receive } from "../src/app/api/eri/collector/route";
import { GET as trigger } from "../src/app/api/cron/sync-eri/route";
import {
  beginEriSave, claimEriCollection, finishEriCollection, getLatestRegimeSnapshot,
  getObservations, getRecentSyncRuns, queueEriCollection,
} from "../src/db/store";
import { bundledSp500Companies } from "../src/lib/ingestors/sp500";
import { importDatedEriScan } from "../src/lib/ingestors/eri";

process.env.DATABASE_URL = "";
process.env.SQLITE_PATH = ":memory:";
for (const key of ["GROQ_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY", "ANTHROPIC_API_KEY", "OPENAI_API_KEY",
  "TELEGRAM_BOT_TOKEN", "RESEND_API_KEY", "ALERT_WEBHOOK_URL", "ERI_COLLECTOR_SECRET"]) delete process.env[key];

const secret = randomUUID();
const cron = randomUUID();
const submit = (data: unknown, token = secret) => receive(new NextRequest("https://example.test/api/eri/collector", {
  method: "POST", headers: { authorization: "Bearer " + token, "content-type": "application/json" },
  body: JSON.stringify(data),
}));
const schedule = (token: string) => trigger(new NextRequest("https://example.test/api/cron/sync-eri", {
  headers: { authorization: "Bearer " + token },
}));

it("fails closed and keeps the collector separate from the scheduler", async () => {
  assert.equal((await submit({ action: "check" })).status, 401);
  process.env.ERI_COLLECTOR_SECRET = secret;
  delete process.env.CRON_SECRET;
  assert.equal((await schedule(cron)).status, 503);
  process.env.CRON_SECRET = cron;
  assert.equal((await schedule(secret)).status, 401);
  assert.equal((await submit({ action: "claim" }, cron)).status, 401);
  assert.equal((await submit({ action: "check" }, "é".repeat(36))).status, 401);
  assert.equal((await submit({ action: "claim", extra: "x".repeat(33000) })).status, 400);
  assert.equal((await submit({ action: "check" })).status, 200);
  assert.deepEqual(await (await submit({ action: "claim" })).json(), { job: null });
});

it("only one worker can claim a scan and interrupted work is recoverable", async () => {
  const now = new Date("2025-09-01T12:00:00Z");
  const lease = randomUUID();
  assert.equal((await queueEriCollection(now)).queued, true);
  assert.equal((await queueEriCollection(now)).queued, false);
  assert.ok(await claimEriCollection(lease, now));
  assert.equal(await claimEriCollection(randomUUID(), now), null);
  const later = new Date(+now + 16 * 60_000);
  assert.equal(await beginEriSave(lease, later), null);
  const retry = randomUUID();
  assert.ok(await claimEriCollection(retry, later));
  assert.equal(await beginEriSave(lease, later), null);
  assert.ok(await beginEriSave(retry, later));
  assert.equal(await beginEriSave(retry, later), null);
  await finishEriCollection(retry, "done");
  assert.equal((await queueEriCollection(later)).queued, false);
});

it("retains the fallback on failure, validates the roster and scores one real delivery exactly once", async (t) => {
  process.env.ERI_COLLECTOR_SECRET = secret;
  process.env.CRON_SECRET = cron;
  // Test roster changes offline even on days after the bundled list's effective date.
  t.mock.method(globalThis, "fetch", async () => new Response("offline", { status: 503 }));
  const companies = bundledSp500Companies();
  const date = new Date().toISOString().slice(0, 10);
  const rows = companies.map(c => [c.symbol, c.sector, 0, 1]);
  await importDatedEriScan(JSON.stringify({ date, rows }), companies);
  async function request() {
    assert.equal((await schedule(cron)).status, 202);
    const { job } = await (await submit({ action: "claim" })).json();
    assert.equal(job.day, date);
    return job.leaseId;
  }
  const first = await request();
  assert.equal((await submit({ action: "fail", leaseId: first, reason: "arbitrary error" })).status, 400);
  assert.equal((await submit({ action: "fail", leaseId: first, reason: "refused" })).status, 200);
  assert.equal((await getRecentSyncRuns(1))[0].status, "error");
  const bad = await request();
  assert.equal((await submit({ action: "submit", leaseId: bad, scan: { date, rows: rows.slice(1) } })).status, 422);
  assert.equal((await getObservations("ERI_US"))[0].value, -1);
  const leaseId = await request();
  const scan = { date, rows: companies.map(c => [c.symbol, c.sector, 3, 1]), eri: -0.9 };
  assert.equal((await submit({ action: "submit", leaseId, scan: { ...scan, date: "2001-01-01" } })).status, 400);
  const delivered = { action: "submit", leaseId, scan };
  const res = await Promise.all([submit(delivered), submit(delivered)]);
  assert.deepEqual(res.map(r => r.status).sort(), [200, 409]);
  assert.equal((await schedule(cron)).status, 200);
  assert.equal((await submit(delivered)).status, 409);
  const saved = await getObservations("ERI_US");
  assert.equal(saved.length, 1);
  assert.equal(saved[0].metadata?.collection, "vps");
  assert.equal(saved[0].value, 1);
  assert.equal((await getLatestRegimeSnapshot())?.metrics.eriLatest, 1);
  assert.equal((await getRecentSyncRuns(5)).filter(r => r.status === "ok").length, 1);
});
