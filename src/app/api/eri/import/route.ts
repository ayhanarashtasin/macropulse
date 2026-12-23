import { NextRequest, NextResponse } from "next/server";
import { upsertObservations } from "@/db/store";
import { verifySecret } from "@/lib/auth";
import { runRegimeAlertsAndBrief } from "@/lib/engine/pipeline";
import { parseOfficialEriCsv } from "@/lib/ingestors/eri";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  if (!verifySecret(req, "ADMIN_SECRET")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const contentType = req.headers.get("content-type") ?? "";
    let csvText = "";
    let sourceLabel = "Official Citi ERI (CSV Import)";

    if (contentType.includes("application/json")) {
      const body = (await req.json()) as { csv?: string; source?: string };
      csvText = String(body.csv ?? "");
      if (body.source) sourceLabel = String(body.source).slice(0, 80);
    } else {
      csvText = await req.text();
    }

    const points = parseOfficialEriCsv(csvText);
    if (points.length === 0) {
      return NextResponse.json(
        { error: "No valid date,value rows found. Expected CSV like: 2026-12-01,0.14" },
        { status: 400 },
      );
    }

    const upserted = await upsertObservations("ERI_US", points, {
      status: "ok",
      errorMessage: null,
      source: sourceLabel,
    });

    await runRegimeAlertsAndBrief({ forceAiRefresh: true });
    return NextResponse.json({ ok: true, rowsImported: upserted, source: sourceLabel });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to import ERI CSV" },
      { status: 500 },
    );
  }
}
