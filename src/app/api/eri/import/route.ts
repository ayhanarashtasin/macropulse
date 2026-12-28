import { NextRequest, NextResponse } from "next/server";
import { upsertObservations } from "@/db/store";
import { verifySecret } from "@/lib/auth";
import { runRegimeAlertsAndBrief } from "@/lib/engine/pipeline";
import { getEriReadings } from "@/lib/ingestors/eri";
import { ERI_HISTORY_SOURCE, ERI_IMPORT_LIMIT, parseOfficialEriCsv, type BreadthPoint } from "@/lib/eri-history";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  if (!verifySecret(req, "ADMIN_SECRET")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const invalid = (error: string) => NextResponse.json({ error }, { status: 400 });
  if (Number(req.headers.get("content-length")) > ERI_IMPORT_LIMIT + 100_000) {
    return invalid("Use a daily or weekly aggregate CSV under 1 MB.");
  }

  let points: BreadthPoint[];
  let source = ERI_HISTORY_SOURCE;
  try {
    const json = req.headers.get("content-type")?.includes("application/json");
    const body = json ? await req.json() : { csv: await req.text() };
    if (typeof body?.csv !== "string") return invalid("Select or paste a CSV file.");
    if (typeof body.source === "string" && body.source.trim()) source = body.source.trim().slice(0, 80);
    points = parseOfficialEriCsv(body.csv);
  } catch (err) {
    return invalid(err instanceof Error ? err.message : "Invalid earnings history.");
  }

  try {
    // Never replace an existing scan or silently rewrite a previously imported date.
    const saved = new Set((await getEriReadings()).map((p) => p.obsDate));
    const missing = points.filter((p) => !saved.has(p.obsDate));
    // The database also checks for date collisions if two uploads arrive together.
    const rowsImported = missing.length ? await upsertObservations(
      "ERI_US_HISTORY",
      missing.map((point) => ({ ...point, metadata: { source } })),
      { status: "ok", source },
      "skip",
    ) : 0;
    if (rowsImported) await runRegimeAlertsAndBrief({ forceAiRefresh: true });
    return NextResponse.json({ ok: true, rowsImported, skipped: points.length - rowsImported, source });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to import ERI CSV" },
      { status: 500 },
    );
  }
}
