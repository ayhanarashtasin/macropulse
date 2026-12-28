import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { collectDatedEriScan, FeedRefusedError } from "../src/lib/ingestors/eri-scan";

// This process only accepts work queued by MacroPulse's existing protected sync route.
// It owns neither a schedule nor any database credentials.
const origin = new URL(process.env.MACROPULSE_ORIGIN ?? "");
if (origin.protocol !== "https:" || origin.username || origin.password || origin.pathname !== "/" ||
    origin.hash || origin.search) throw new Error("Use a bare HTTPS site origin");
const endpoint = new URL("/api/eri/collector", origin);
const secret = readFileSync(join(process.env.CREDENTIALS_DIRECTORY!, "collector"), "utf8").trim();
if (secret.length < 32) throw new Error("Collector credential missing");

class HttpError extends Error {
  constructor(readonly status: number) { super("HTTP " + status); }
}

async function send(body: object) {
  const response = await fetch(endpoint, {
    method: "POST", redirect: "error",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + secret },
    body: JSON.stringify(body), signal: AbortSignal.timeout(100_000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new HttpError(response.status);
  }
  return response.json();
}

async function deliver(body: object) {
  for (const delay of [0, 5_000, 30_000]) {
    if (delay) await wait(delay);
    try {
      const result = await send(body);
      if (result.ok === true) return result;
      throw new Error("Invalid acknowledgement");
    } catch (err) {
      if (err instanceof HttpError && err.status < 500 && err.status !== 429) throw err;
    }
  }
  throw new Error("Delivery failed");
}

async function processRequest() {
  const { job } = await send({ action: "claim" });
  if (job === null) return;
  if (job?.day !== new Date().toISOString().slice(0, 10) ||
      typeof job.leaseId !== "string" || !/^[a-f0-9-]{36}$/.test(job.leaseId)) {
    throw new Error("Invalid work request");
  }
  const { leaseId } = job;
  console.log("Collecting requested earnings scan for " + job.day);
  let scan;
  try {
    scan = await collectDatedEriScan();
    if (scan.date !== job.day) throw new Error("Day changed during scan");
  } catch (err) {
    const reason = err instanceof FeedRefusedError ? "refused"
      : err instanceof Error && /coverage|returned forecasts/.test(err.message) ? "coverage" : "network";
    await deliver({ action: "fail", leaseId, reason });
    console.error("Scan failed (" + reason + "). The prior result was retained.");
    return;
  }
  const receipt = await deliver({ action: "submit", leaseId, scan });
  console.log("Accepted " + job.day + " with " + Number(receipt.covered) + " of 500 companies. Saved=" + Boolean(receipt.saved));
}

async function main() {
  if (process.argv.includes("--check")) {
    const check = await send({ action: "check" });
    if (check.ok !== true || check.version !== 1) throw new Error("Incompatible endpoint");
    console.log("Collector connection verified");
    return;
  }
  for (;;) {
    try {
      await processRequest();
    } catch (err) {
      console.error(err instanceof HttpError ? "Collector HTTP " + err.status : "Collector request failed");
    }
    if (process.argv.includes("--once")) return;
    // The worker waits for work. It cannot enqueue a new job or write arbitrary dates.
    await wait(15 * 60_000);
  }
}
main().catch((err) => {
  console.error(err instanceof HttpError ? "Collector HTTP " + err.status : "Collector startup failed");
  process.exitCode = 1;
});
