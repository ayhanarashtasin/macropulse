import { NextRequest, NextResponse } from "next/server";
import { getDashboardPayload } from "@/lib/dashboard-data";
import { parseTimeRange } from "@/lib/time-range";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  try {
    const range = parseTimeRange(req.nextUrl.searchParams.get("range"));
    const payload = await getDashboardPayload(range);
    return NextResponse.json(payload);
  } catch (err) {
    console.error("[GET /api/dashboard]", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load dashboard data" },
      { status: 500 },
    );
  }
}
