import { NextRequest, NextResponse } from "next/server";
import { verifySecret } from "@/lib/auth";
import { runFullMacroSync } from "@/lib/engine/pipeline";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function handler(req: NextRequest) {
  if (!verifySecret(req, "CRON_SECRET")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const result = await runFullMacroSync();
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Macro sync failed" },
      { status: 500 },
    );
  }
}

export const GET = handler;
export const POST = handler;
