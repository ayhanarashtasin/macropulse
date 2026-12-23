export async function register() {
  // Vercel has no long-running server; vercel.json schedules the sync there instead.
  if (process.env.NEXT_RUNTIME === "nodejs" && !process.env.VERCEL) {
    const { startAutoSync } = await import("@/lib/auto-sync");
    startAutoSync();
  }
}
