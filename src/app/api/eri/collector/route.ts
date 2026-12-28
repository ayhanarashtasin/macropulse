import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { beginEriSave, claimEriCollection, finishEriCollection, markSeriesError, recordSyncRun } from "@/db/store";
import { verifySecret } from "@/lib/auth";
import { runRegimeAlertsAndBrief } from "@/lib/engine/pipeline";
import { DatedScanError, decodeEriScan, saveVpsEriScan } from "@/lib/ingestors/eri";
import { BUNDLED_SP500_DATE, bundledSp500Companies, loadSp500Companies } from "@/lib/ingestors/sp500";

export const dynamic = "force-dynamic";
export const maxDuration = 90;

const MAX_BYTES = 32_768;
const FAILURES = {
  refused: "Nasdaq refused the request. The VPS stopped the scan.",
  coverage: "VPS earnings scan did not reach the required company and sector coverage.",
  network: "The VPS could not complete the Nasdaq scan.",
};
const reply = (body: object, status = 200) => NextResponse.json(body, {
  status, headers: { "Cache-Control": "no-store" },
});

async function readBody(req: NextRequest) {
  if (req.headers.get("content-type")?.split(";")[0].trim() !== "application/json") return null;
  const length = Number(req.headers.get("content-length"));
  if (length > MAX_BYTES || !req.body) return null;
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > MAX_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

async function recordFailure(leaseId: string, startedAt: string, errorMessage: string) {
  await markSeriesError("ERI_US", errorMessage);
  await recordSyncRun({
    jobName: "sync-eri", status: "error", rowsUpserted: 0, startedAt,
    finishedAt: new Date().toISOString(), errorMessage,
  });
  await finishEriCollection(leaseId, "failed");
}

export async function POST(req: NextRequest) {
  if (!verifySecret(req, "ERI_COLLECTOR_SECRET")) return reply({ error: "Unauthorized" }, 401);
  const body = await readBody(req).catch(() => null);
  if (!body || typeof body !== "object") return reply({ error: "Invalid request" }, 400);
  try {
    if (body.action === "check") return reply({ ok: true, version: 1 });
    if (body.action === "claim") return reply({ job: await claimEriCollection(randomUUID()) });

    const { action, leaseId } = body;
    if (typeof leaseId !== "string" || !/^[a-f0-9-]{36}$/.test(leaseId) ||
        (action !== "submit" && action !== "fail")) return reply({ error: "Invalid request" }, 400);
    if (action === "fail" && !Object.hasOwn(FAILURES, body.reason)) return reply({ error: "Invalid reason" }, 400);
    const today = new Date().toISOString().slice(0, 10);
    if (action === "submit" && body.scan?.date !== today) return reply({ error: "Wrong observation date" }, 400);

    // One writer per request. A repeated delivery or an expired lease can never overwrite new data.
    const startedAt = await beginEriSave(leaseId);
    if (!startedAt) return reply({ error: "Inactive scan" }, 409);
    if (action === "fail") {
      await recordFailure(leaseId, startedAt, FAILURES[body.reason as keyof typeof FAILURES]);
      return reply({ ok: true, saved: false });
    }

    let scan;
    try {
      const companies = today === BUNDLED_SP500_DATE ? bundledSp500Companies() : await loadSp500Companies();
      scan = decodeEriScan(JSON.stringify(body.scan), companies, today);
    } catch (err) {
      if (!(err instanceof DatedScanError)) throw err;
      await recordFailure(leaseId, startedAt, "The VPS scan failed roster or coverage validation.");
      return reply({ error: "Invalid earnings scan" }, 422);
    }
    const rowsUpserted = await saveVpsEriScan(scan);
    // Also finish the score after a worker interruption between storage and scoring.
    await runRegimeAlertsAndBrief({ forceAiRefresh: true });
    await recordSyncRun({
      jobName: "sync-eri", status: "ok", rowsUpserted, startedAt,
      finishedAt: new Date().toISOString(), errorMessage: null,
    });
    await finishEriCollection(leaseId, "done");
    return reply({ ok: true, saved: rowsUpserted > 0, date: scan.obsDate, covered: scan.basketSize });
  } catch {
    // The lease expires if the database or a serverless function fails during delivery.
    return reply({ error: "Collector temporarily unavailable" }, 503);
  }
}
