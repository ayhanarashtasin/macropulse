import { NextRequest, NextResponse } from "next/server";
import { verifySecret } from "@/lib/auth";
import { runEriSync } from "@/lib/engine/pipeline";

export const dynamic = "force-dynamic";
export const maxDuration = 300; // the scan takes about 4 minutes; 300 is the most Vercel Hobby allows

async function handler(req: NextRequest) {
  if (!verifySecret(req, "CRON_SECRET")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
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
