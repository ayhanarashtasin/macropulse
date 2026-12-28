import { NextRequest, NextResponse } from "next/server";
import { verifySecret } from "@/lib/auth";
import { runEriSync } from "@/lib/engine/pipeline";
import { queueEriCollection } from "@/db/store";

export const dynamic = "force-dynamic";
export const maxDuration = 300; // the scan takes about 4 minutes; 300 is the most Vercel Hobby allows

async function handler(req: NextRequest) {
  const collector = process.env.ERI_COLLECTOR_SECRET?.trim();
  if (collector && (!process.env.CRON_SECRET?.trim() || collector.length < 32)) {
    return NextResponse.json({ error: "Earnings collector is not configured" }, { status: 503 });
  }
  if (!verifySecret(req, "CRON_SECRET")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    if (collector) {
      const request = await queueEriCollection();
      return NextResponse.json({ ok: true, ...request }, { status: request.queued ? 202 : 200 });
    }
    const res = await runEriSync();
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
