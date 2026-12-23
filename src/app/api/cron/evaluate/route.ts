import { NextRequest, NextResponse } from "next/server";
import { verifySecret } from "@/lib/auth";
import { runRegimeAlertsAndBrief } from "@/lib/engine/pipeline";

export const dynamic = "force-dynamic";

async function handler(req: NextRequest) {
  if (!verifySecret(req, "CRON_SECRET")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const force = req.nextUrl.searchParams.get("forceAi") === "1";
    const result = await runRegimeAlertsAndBrief({ forceAiRefresh: force });
    return NextResponse.json({
      ok: true,
      compositeScore: result.snapshot.compositeScore,
      verdict: result.snapshot.verdict,
      triggeredAlerts: result.triggeredEvents.length,
      aiRegenerated: result.aiRegenerated,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Evaluation failed" },
      { status: 500 },
    );
  }
}

export const GET = handler;
export const POST = handler;
