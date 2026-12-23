import { NextRequest, NextResponse } from "next/server";
import { recordSyncRun } from "@/db/store";
import { verifySecret } from "@/lib/auth";
import { runRegimeAlertsAndBrief } from "@/lib/engine/pipeline";
import { syncEriBreadth } from "@/lib/ingestors/eri";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function handler(req: NextRequest) {
  if (!verifySecret(req, "CRON_SECRET")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const startedAt = new Date().toISOString();
  try {
    const res = await syncEriBreadth();
    await recordSyncRun({
      jobName: "sync-eri",
      status: res.error ? "error" : "ok",
      rowsUpserted: res.result ? 1 : 0,
      errorMessage: res.error,
      startedAt,
      finishedAt: new Date().toISOString(),
    });
    if (!res.error) {
      await runRegimeAlertsAndBrief({ forceAiRefresh: false });
    }
    return NextResponse.json({ ok: !res.error, ...res });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "ERI sync failed" },
      { status: 500 },
    );
  }
}

export const GET = handler;
export const POST = handler;
