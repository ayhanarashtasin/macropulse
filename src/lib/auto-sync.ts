import { getRecentSyncRuns } from "@/db/store";
import { runFullMacroSync } from "@/lib/engine/pipeline";

const DEFAULT_INTERVAL_MINUTES = 30;

const globalTimer = globalThis as typeof globalThis & {
  __macropulseAutoSync?: ReturnType<typeof setInterval>;
};

/**
 * Keeps data fresh while the server is running. Checks the age of the last recorded sync on a
 * short tick, so it catches up promptly after a restart or after the computer wakes from sleep.
 */
export function startAutoSync(): void {
  if (globalTimer.__macropulseAutoSync) return;

  const configured = process.env.AUTO_SYNC_MINUTES?.trim();
  const minutes = configured ? Number(configured) : DEFAULT_INTERVAL_MINUTES;
  if (!Number.isFinite(minutes) || minutes <= 0) {
    console.log("[auto-sync] Off (AUTO_SYNC_MINUTES)");
    return;
  }

  const intervalMs = minutes * 60_000;

  async function tick() {
    try {
      const lastRun = (await getRecentSyncRuns(20)).find((r) => r.jobName === "sync-macro-full");
      if (lastRun && Date.now() - Date.parse(lastRun.finishedAt) < intervalMs) return;
      const { rowsUpserted, errors } = await runFullMacroSync();
      const failed = Object.keys(errors);
      console.log(
        `[auto-sync] Checked ${rowsUpserted} observations${failed.length > 0 ? `; failed feeds: ${failed.join(", ")}` : ""}`,
      );
    } catch (err) {
      console.error("[auto-sync] Failed, will retry on the next check:", err);
    }
  }

  globalTimer.__macropulseAutoSync = setInterval(() => void tick(), Math.min(intervalMs, 5 * 60_000));
  globalTimer.__macropulseAutoSync.unref();
  console.log(`[auto-sync] Checking for new data every ${minutes} minutes`);
}
