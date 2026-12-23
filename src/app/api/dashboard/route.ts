import { NextRequest, NextResponse } from "next/server";
import { getDashboardPayload, type TimeRangeKey } from "@/lib/dashboard-data";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const ALLOWED_RANGES = new Set<TimeRangeKey>(["6M", "1Y", "3Y", "5Y", "10Y", "MAX"]);

export async function GET(req: NextRequest) {
  try {
    const raw = (req.nextUrl.searchParams.get("range") || "10Y").toUpperCase() as TimeRangeKey;
    const range: TimeRangeKey = ALLOWED_RANGES.has(raw) ? raw : "10Y";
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
