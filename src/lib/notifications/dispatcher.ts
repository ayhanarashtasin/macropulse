export interface NotificationPayload {
  title: string;
  body: string;
  severity: "INFO" | "WARNING" | "CRITICAL" | "RECOVERED";
}

export async function dispatchNotifications(
  payload: NotificationPayload,
): Promise<Record<string, string>> {
  const results: Record<string, string> = {};
  const tasks: Array<Promise<void>> = [];

  // 1. Telegram Bot API
  const tgToken = process.env.TELEGRAM_BOT_TOKEN;
  const tgChatId = process.env.TELEGRAM_CHAT_ID;
  if (tgToken && tgChatId) {
    tasks.push(
      (async () => {
        try {
          const text = `*${payload.title}*\n\n${payload.body}`;
          const res = await fetch(`https://api.telegram.org/bot${tgToken}/sendMessage`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              chat_id: tgChatId,
              text,
              parse_mode: "Markdown",
              disable_web_page_preview: true,
            }),
            signal: AbortSignal.timeout(8000),
          });
          results.telegram = res.ok ? "sent" : `error:${res.status}`;
        } catch (err) {
          results.telegram = `error:${err instanceof Error ? err.message : "unknown"}`;
        }
      })(),
    );
  }

  // 2. Email via Resend REST API (no extra SDK dependency needed)
  const resendKey = process.env.RESEND_API_KEY;
  const emailTo = process.env.ALERT_EMAIL_TO;
  const emailFrom = process.env.ALERT_EMAIL_FROM || "MacroPulse Alerts <onboarding@resend.dev>";
  if (resendKey && emailTo) {
    tasks.push(
      (async () => {
        try {
          const recipients = emailTo
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);
          const res = await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: {
              Authorization: `Bearer ${resendKey}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              from: emailFrom,
              to: recipients,
              subject: `[MacroPulse ${payload.severity}] ${payload.title}`,
              text: `${payload.title}\n\n${payload.body}\n\n— MacroPulse Automated Alert Engine`,
            }),
            signal: AbortSignal.timeout(8000),
          });
          results.email = res.ok ? "sent" : `error:${res.status}`;
        } catch (err) {
          results.email = `error:${err instanceof Error ? err.message : "unknown"}`;
        }
      })(),
    );
  }

  // 3. Generic Slack / Discord / Custom Webhook
  const webhookUrl = process.env.ALERT_WEBHOOK_URL;
  if (webhookUrl) {
    tasks.push(
      (async () => {
        try {
          const isDiscord = webhookUrl.includes("discord.com/api/webhooks");
          const body = isDiscord
            ? { content: `**${payload.title}**\n${payload.body}` }
            : { text: `*${payload.title}*\n${payload.body}` };
          const res = await fetch(webhookUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(8000),
          });
          results.webhook = res.ok ? "sent" : `error:${res.status}`;
        } catch (err) {
          results.webhook = `error:${err instanceof Error ? err.message : "unknown"}`;
        }
      })(),
    );
  }

  if (tasks.length === 0) {
    return { in_app: "recorded (no external channel configured)" };
  }

  await Promise.all(tasks);
  results.in_app = "recorded";
  return results;
}
