import { NextRequest, NextResponse } from "next/server";
import { getLatestRegimeSnapshot, insertAlertEvent } from "@/db/store";
import { verifySecret } from "@/lib/auth";
import { dispatchNotifications } from "@/lib/notifications/dispatcher";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  if (!verifySecret(req, "ADMIN_SECRET")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const snap = await getLatestRegimeSnapshot();
    const score = snap?.compositeScore ?? 0;
    const verdict = snap?.verdict ?? "MIXED";

    const delivery = await dispatchNotifications({
      title: "MacroPulse Alert Channel Test",
      body: `Test notification dispatched successfully.\nCurrent Macro Regime: ${verdict} (${score}/100)\nTimestamp: ${new Date().toISOString()}`,
      severity: "INFO",
    });

    const event = await insertAlertEvent({
      ruleId: "composite_ugly",
      prevState: "OK",
      newState: "OK",
      observedValue: score,
      message: `Manual test alert dispatched (${Object.entries(delivery)
        .map(([k, v]) => `${k}: ${v}`)
        .join(", ")})`,
      deliveryStatus: delivery,
    });

    return NextResponse.json({ ok: true, delivery, event });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Test alert failed" },
      { status: 500 },
    );
  }
}
