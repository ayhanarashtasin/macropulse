import crypto from "node:crypto";
import type { NextRequest } from "next/server";

export function verifySecret(req: NextRequest, envKey: "CRON_SECRET" | "ADMIN_SECRET" | "ERI_COLLECTOR_SECRET"): boolean {
  const expected = process.env[envKey]?.trim();
  if (envKey === "ERI_COLLECTOR_SECRET" && (!expected || expected.length < 32)) return false;
  if (!expected) return true; // Local/unconfigured mode

  const authHeader = req.headers.get("authorization") ?? "";
  const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const custom = req.headers.get("x-admin-secret")?.trim() ?? "";
  const candidate = bearer || custom;
  if (!candidate || Buffer.byteLength(candidate) !== Buffer.byteLength(expected)) return false;

  return crypto.timingSafeEqual(Buffer.from(candidate), Buffer.from(expected));
}
