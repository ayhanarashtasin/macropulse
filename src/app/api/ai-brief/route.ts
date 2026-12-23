import { NextResponse } from "next/server";
import { getLatestAiBrief } from "@/db/store";
import { runRegimeAlertsAndBrief } from "@/lib/engine/pipeline";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

let lastManualRefreshMs = 0;

export async function POST() {
  try {
    const now = Date.now();
    if (now - lastManualRefreshMs < 30_000) {
      const existing = await getLatestAiBrief();
      return NextResponse.json(
        { brief: existing, rateLimited: true, retryAfterSeconds: Math.ceil((30_000 - (now - lastManualRefreshMs)) / 1000) },
        { status: 429 },
      );
    }

    lastManualRefreshMs = now;
    await runRegimeAlertsAndBrief({ forceAiRefresh: true });
    const brief = await getLatestAiBrief();
    return NextResponse.json({ brief, regenerated: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "AI brief regeneration failed" },
      { status: 500 },
    );
  }
}
