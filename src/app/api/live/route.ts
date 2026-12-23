import { NextRequest, NextResponse } from "next/server";
import { getLivePulse } from "@/lib/ingestors/live-pulse";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const fresh = req.nextUrl.searchParams.get("fresh") === "1";
    const pulse = await getLivePulse(fresh);
    return NextResponse.json(pulse, {
      headers: { "Cache-Control": "public, max-age=30, stale-while-revalidate=30" },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load live pulse" },
      { status: 500 },
    );
  }
}
