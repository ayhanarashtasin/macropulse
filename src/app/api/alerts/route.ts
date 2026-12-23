import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getAlertRules, getRecentAlertEvents, updateAlertRule } from "@/db/store";
import { verifySecret } from "@/lib/auth";
import { runRegimeAlertsAndBrief } from "@/lib/engine/pipeline";

export const dynamic = "force-dynamic";

const PatchRuleSchema = z.object({
  id: z.string().min(1),
  warningThreshold: z.number().finite().optional(),
  criticalThreshold: z.number().finite().optional(),
  hysteresisBuffer: z.number().finite().min(0).optional(),
  cooldownHours: z.number().int().min(1).max(168).optional(),
  enabled: z.boolean().optional(),
});

export async function GET() {
  try {
    const [rules, events] = await Promise.all([getAlertRules(), getRecentAlertEvents(50)]);
    return NextResponse.json({ rules, events });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load alerts" },
      { status: 500 },
    );
  }
}

export async function PATCH(req: NextRequest) {
  if (!verifySecret(req, "ADMIN_SECRET")) {
    return NextResponse.json({ error: "Unauthorized — set x-admin-secret header" }, { status: 401 });
  }

  try {
    const body = await req.json();
    const parsed = PatchRuleSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid alert rule payload", issues: parsed.error.issues }, { status: 400 });
    }

    const { id, ...patch } = parsed.data;
    const updated = await updateAlertRule(id, patch);
    if (!updated) {
      return NextResponse.json({ error: `Alert rule '${id}' not found` }, { status: 404 });
    }

    // Re-evaluate against latest snapshot so state reflects updated thresholds immediately
    await runRegimeAlertsAndBrief({ forceAiRefresh: false });
    const [rules, events] = await Promise.all([getAlertRules(), getRecentAlertEvents(50)]);
    return NextResponse.json({ updated, rules, events });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update alert rule" },
      { status: 500 },
    );
  }
}
