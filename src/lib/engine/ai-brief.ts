import { generateText, Output } from "ai";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { createAnthropic } from "@ai-sdk/anthropic";
import { z } from "zod";
import type { AiBriefPayload, AlertRule, RegimeSnapshot } from "@/lib/types";

export const AiBriefSchema = z.object({
  verdict: z.enum(["FAVORABLE", "MIXED", "CAUTIOUS", "UNFAVORABLE"]),
  headline: z.string().max(130),
  executiveSummary: z.string(),
  pillarBreakdown: z
    .array(
      z.object({
        pillar: z.enum([
          "Financial Conditions",
          "Monetary Policy",
          "Earnings Momentum",
          "Global Liquidity",
        ]),
        status: z.enum(["BULLISH", "NEUTRAL", "BEARISH"]),
        takeaway: z.string(),
        citedMetrics: z
          .array(z.string())
          .describe('Human-readable metric badges with exact values, e.g. "10Y Real Yield: 2.87%" or "HY OAS: 357 bps" — never raw camelCase JSON keys.'),
      }),
    )
    .length(4),
  keyRisks: z.array(z.string()).min(1).max(4),
  keyTailwinds: z.array(z.string()).min(1).max(4),
  whatToWatchNext: z.string(),
});

function selectLanguageModel(): { model: Parameters<typeof generateText>[0]["model"]; modelLabel: string } | null {
  const override = process.env.AI_MODEL?.trim();

  if (process.env.GROQ_API_KEY?.trim()) {
    const id = override || "openai/gpt-oss-120b";
    const groq = createOpenAI({
      apiKey: process.env.GROQ_API_KEY.trim(),
      baseURL: "https://api.groq.com/openai/v1",
    });
    return { model: groq.chat(id), modelLabel: `groq/${id}` };
  }

  if (process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim()) {
    const id = override || "gemini-2.5-flash";
    const google = createGoogleGenerativeAI({ apiKey: process.env.GOOGLE_GENERATIVE_AI_API_KEY.trim() });
    return { model: google(id), modelLabel: `google/${id}` };
  }

  if (process.env.OPENAI_API_KEY?.trim()) {
    const id = override || "gpt-4o-mini";
    const openai = createOpenAI({ apiKey: process.env.OPENAI_API_KEY.trim() });
    return { model: openai(id), modelLabel: `openai/${id}` };
  }

  if (process.env.ANTHROPIC_API_KEY?.trim()) {
    const id = override || "claude-3-5-haiku-latest";
    const anthropic = createAnthropic({ apiKey: process.env.ANTHROPIC_API_KEY.trim() });
    return { model: anthropic(id), modelLabel: `anthropic/${id}` };
  }

  return null;
}

export function buildDeterministicBrief(
  snapshot: RegimeSnapshot,
  activeAlerts: AlertRule[],
): AiBriefPayload {
  const m = snapshot.metrics;
  const verdictLabel: Record<RegimeSnapshot["verdict"], string> = {
    FAVORABLE: "Favorable macro backdrop for risk assets",
    MIXED: "Constructive but selective macro regime",
    CAUTIOUS: "Macro headwinds warrant caution",
    UNFAVORABLE: "Unfavorable macro stress regime — defensive posture advised",
  };

  const hyStr = m.hySpreadBps != null ? `${Math.round(m.hySpreadBps)} bps` : "N/A";
  const ryStr = m.realYield10y != null ? `${m.realYield10y.toFixed(2)}%` : "N/A";
  const cpiStr = m.cpiYoY != null ? `${m.cpiYoY.toFixed(2)}%` : "N/A";
  const pceStr = m.corePceYoY != null ? `${m.corePceYoY.toFixed(2)}%` : "N/A";
  const ffStr = m.fedFundsRate != null ? `${m.fedFundsRate.toFixed(2)}%` : "N/A";
  const realPolStr = m.realPolicyRate != null ? `${m.realPolicyRate >= 0 ? "+" : ""}${m.realPolicyRate.toFixed(2)}%` : "N/A";
  const eriVal = m.eriMa4w ?? m.eriLatest;
  const singleReading = m.eriWindowReadings === 1;
  const eriStr = eriVal != null ? `${eriVal >= 0 ? "+" : ""}${(eriVal * 100).toFixed(1)}%` : "N/A";
  const m2LvlStr = m.globalRealM2Trillions != null ? `$${m.globalRealM2Trillions.toFixed(2)}T` : "N/A";
  const m2YoYStr = m.globalRealM2YoY != null ? `${m.globalRealM2YoY >= 0 ? "+" : ""}${m.globalRealM2YoY.toFixed(2)}%` : "N/A";

  const alertClause =
    activeAlerts.length > 0
      ? ` ${activeAlerts.length} stress alert${activeAlerts.length > 1 ? "s are" : " is"} currently active (${activeAlerts.map((a) => a.name).join(", ")}).`
      : " No quantitative stress thresholds are currently breached.";

  const cbClause = m.circuitBreakerActive && m.circuitBreakerReason
    ? ` The credit circuit breaker has engaged (${m.circuitBreakerReason}), overriding slower monthly data.`
    : "";

  const executiveSummary =
    `The composite 4-pillar macro score stands at ${snapshot.compositeScore}/100 (${snapshot.verdict}). ` +
    `In financial conditions, the 10-year real yield sits at ${ryStr} alongside a US high-yield credit spread of ${hyStr}, ` +
    `while policy rates (${ffStr} effective Fed funds) remain ${m.realPolicyRate != null && m.realPolicyRate > 1.5 ? "restrictive" : "near neutral"} against Core PCE of ${pceStr} and headline CPI of ${cpiStr}.${cbClause}\n\n` +
    `${eriVal != null ? `S&P 500 net earnings revisions ${singleReading ? "stand at" : "average"} ${eriStr} over 4 weeks (${m.eriSource})` : "The first S&P 500 earnings scan has not finished, so earnings count as neutral"}, while inflation-adjusted Global Real M2 stands at ${m2LvlStr} (${m2YoYStr} YoY).${alertClause}`;

  const finPillar = snapshot.pillars.find((p) => p.key === "financial_conditions")!;
  const polPillar = snapshot.pillars.find((p) => p.key === "monetary_policy")!;
  const eriPillar = snapshot.pillars.find((p) => p.key === "earnings_momentum")!;
  const liqPillar = snapshot.pillars.find((p) => p.key === "global_liquidity")!;

  const keyRisks: string[] = [];
  const keyTailwinds: string[] = [];

  if (m.realYield10y != null && m.realYield10y >= 2.1) {
    keyRisks.push(`Elevated 10-year real yield (${ryStr}) compresses long-duration equity valuation multiples.`);
  } else if (m.realYield10y != null) {
    keyTailwinds.push(`Contained 10-year real yield (${ryStr}) supports equity duration valuations.`);
  }

  if (m.hySpreadBps != null && m.hySpreadBps >= 450) {
    keyRisks.push(`Widening high-yield credit spread (${hyStr}) signals tightening corporate credit access.`);
  } else if (m.hySpreadBps != null) {
    keyTailwinds.push(`Calm high-yield credit spread (${hyStr}) confirms low immediate corporate default stress.`);
  }

  if (m.globalRealM2YoY != null && m.globalRealM2YoY <= 0.5) {
    keyRisks.push(`Sluggish or contracting Global Real M2 (${m2YoYStr} YoY) removes liquidity support.`);
  } else if (m.globalRealM2YoY != null && liqPillar.status === "BEARISH") {
    keyRisks.push(`Global Real M2 is growing more slowly than usual (${m2YoYStr} YoY), so liquidity support is weak.`);
  } else if (m.globalRealM2YoY != null) {
    keyTailwinds.push(`Expanding Global Real M2 (${m2YoYStr} YoY to ${m2LvlStr}) provides a cross-asset liquidity tailwind.`);
  }

  if (eriVal != null && eriVal < 0) {
    keyRisks.push(`Negative earnings revision breadth (${eriStr}) reflects downward analyst EPS momentum.`);
  } else if (eriVal != null && eriVal > 0) {
    keyTailwinds.push(`Positive earnings revision breadth (${eriStr}) confirms resilient corporate profit expectations.`);
  }

  if (m.realPolicyRate != null && m.realPolicyRate >= 2.25) {
    keyRisks.push(`Restrictive real Fed policy rate (${realPolStr}) continues to weigh on rate-sensitive sectors.`);
  } else if (polPillar.status === "BEARISH" && m.corePceYoY != null && m.corePceYoY > 2.5) {
    keyRisks.push(`Core PCE inflation (${pceStr}) remains well above the 2% target.`);
  }

  if (keyRisks.length === 0) keyRisks.push("Watch for sudden credit spread widening above 450 bps or real yield breakouts.");
  if (keyTailwinds.length === 0) keyTailwinds.push("High-frequency bond and FX indicators remain actively monitored for inflection.");

  return {
    verdict: snapshot.verdict,
    headline: `${verdictLabel[snapshot.verdict]} (${snapshot.compositeScore}/100)`,
    executiveSummary,
    pillarBreakdown: [
      {
        pillar: "Financial Conditions",
        status: finPillar.status,
        takeaway:
          m.hySpreadBps != null && m.hySpreadBps < 400 && m.realYield10y != null && m.realYield10y > 2.0
            ? `Real yields (${ryStr}) are applying valuation pressure, but tight credit spreads (${hyStr}) keep systemic liquidation risk contained.`
            : `10Y real yield (${ryStr}) and HY OAS (${hyStr}) produce a ${finPillar.score}/100 financial conditions score.`,
        citedMetrics: [
          `10Y Real Yield: ${ryStr}`,
          `HY OAS: ${hyStr}`,
          ...(m.hySpreadDelta20dBps != null ? [`20D HY Delta: ${m.hySpreadDelta20dBps >= 0 ? "+" : ""}${Math.round(m.hySpreadDelta20dBps)} bps`] : []),
        ],
      },
      {
        pillar: "Monetary Policy",
        status: polPillar.status,
        takeaway: `Effective Fed Funds (${ffStr}) minus Core PCE (${pceStr}) leaves the real policy rate at ${realPolStr} with headline CPI at ${cpiStr}.`,
        citedMetrics: [
          `Fed Funds: ${ffStr}`,
          `CPI YoY: ${cpiStr}`,
          `Core PCE YoY: ${pceStr}`,
          `Real Policy: ${realPolStr}`,
        ],
      },
      {
        pillar: "Earnings Momentum",
        status: eriPillar.status,
        takeaway:
          eriVal != null
            ? `${eriPillar.history?.[0] ?? `Net earnings revisions were ${eriStr}`}. Earnings scores ${eriPillar.score}/100.`
            : "The first S&P 500 earnings scan has not finished, so this pillar counts as neutral.",
        citedMetrics: eriVal != null ? [`Net Revisions: ${eriStr}`, `As of: ${m.eriDate ?? "N/A"}`] : [],
      },
      {
        pillar: "Global Liquidity",
        status: liqPillar.status,
        takeaway: `Inflation-adjusted Big-5 Global Real M2 stands at ${m2LvlStr} (${m2YoYStr} YoY), scoring ${liqPillar.score}/100.`,
        citedMetrics: [
          `Global Real M2: ${m2LvlStr}`,
          `Real M2 YoY: ${m2YoYStr}`,
          ...(m.globalRealM2Ann3m != null ? [`3M Ann. Impulse: ${m.globalRealM2Ann3m >= 0 ? "+" : ""}${m.globalRealM2Ann3m.toFixed(1)}%`] : []),
        ],
      },
    ],
    keyRisks: keyRisks.slice(0, 4),
    keyTailwinds: keyTailwinds.slice(0, 4),
    whatToWatchNext:
      "Monitor whether high-yield credit spreads hold below 450 bps on any real-yield push higher, alongside upcoming monthly CPI/PCE prints and central bank M2 updates.",
  };
}

export async function generateGroundedAiBrief(
  snapshot: RegimeSnapshot,
  activeAlerts: AlertRule[],
): Promise<{ payload: AiBriefPayload; model: string }> {
  const selected = selectLanguageModel();
  if (!selected) {
    return {
      payload: buildDeterministicBrief(snapshot, activeAlerts),
      model: "deterministic-macro-engine",
    };
  }

  try {
    const contextJson = JSON.stringify(
      {
        compositeScore: snapshot.compositeScore,
        verdict: snapshot.verdict,
        pillars: snapshot.pillars,
        metrics: snapshot.metrics,
        activeAlerts: activeAlerts.map((a) => ({
          name: a.name,
          state: a.currentState,
          warningThreshold: a.warningThreshold,
          criticalThreshold: a.criticalThreshold,
          unit: a.unit,
        })),
      },
      null,
      2,
    );

    const { output } = await generateText({
      model: selected.model,
      output: Output.object({ schema: AiBriefSchema }),
      system: [
        "You are a senior institutional cross-asset macro strategist writing an executive market-conditions briefing.",
        "CRITICAL RULES:",
        "1. Your verdict MUST match the provided deterministic composite verdict exactly.",
        "2. NEVER invent, estimate, or alter any number. Cite ONLY exact numbers from the JSON snapshot.",
        "3. Explain clearly whether current market conditions are favorable or unfavorable and WHY across all 4 pillars: Financial Conditions (10Y Real Yield + HY Credit Spread), Monetary Policy (Inflation + Fed Rates), Earnings Momentum (S&P 500 net earnings revisions), and Global Liquidity (Inflation-Adjusted Global Real M2).",
        "4. Write crisp, sober institutional prose. No exclamation marks, no hype words, no emojis.",
        "5. Explain scores using the history lines. A ranked score of 50 is typical. Never describe a fixed scale as a historical rank. With only one earnings reading, quote the four-week net breadth without calling it an average of scans.",
        "6. A tailwind must help markets and a risk must hurt them. High real yields, high inflation, a high real policy rate, wide credit spreads, falling earnings estimates, and slow money growth all hurt. Put each measure, such as real M2, in one list only, and leave neutral ones out. One real tailwind is better than filler.",
      ].join("\n"),
      prompt: `Generate the structured Macro Market Conditions Brief for this live snapshot:\n\n${contextJson}`,
    });

    return {
      payload: { ...output, verdict: snapshot.verdict },
      model: selected.modelLabel,
    };
  } catch (err) {
    console.error("[ai-brief] LLM generation failed, falling back to deterministic brief:", err);
    return {
      payload: buildDeterministicBrief(snapshot, activeAlerts),
      model: "deterministic-macro-engine (fallback)",
    };
  }
}
