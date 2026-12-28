import fs from "node:fs";
import path from "node:path";
import { Pool } from "pg";
import { DEFAULT_ALERT_RULES, DEFAULT_SERIES_META } from "@/db/defaults";
import type {
  AiBriefPayload,
  AiBriefRecord,
  AlertEvent,
  AlertRule,
  AlertState,
  MacroMetricsSnapshot,
  Observation,
  PillarScore,
  RegimeSnapshot,
  RegimeVerdict,
  SeriesFrequency,
  SeriesMeta,
  SyncRun,
} from "@/lib/types";

interface SqliteStatement {
  run: (...args: unknown[]) => { lastInsertRowid?: number | bigint; changes: number | bigint };
  get: (...args: unknown[]) => Record<string, unknown> | undefined;
  all: (...args: unknown[]) => Array<Record<string, unknown>>;
}

interface SqliteDatabase {
  exec: (sql: string) => void;
  prepare: (sql: string) => SqliteStatement;
}

const ERI_REQUESTS_SQL = `
CREATE TABLE IF NOT EXISTS eri_collection_requests (
  day TEXT PRIMARY KEY,
  requested_at TEXT NOT NULL,
  status TEXT NOT NULL,
  lease_id TEXT,
  lease_until TEXT,
  attempts INTEGER NOT NULL DEFAULT 0
);
`;

const PG_SCHEMA_SQL = ERI_REQUESTS_SQL + `
CREATE TABLE IF NOT EXISTS series_meta (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  source TEXT NOT NULL,
  frequency TEXT NOT NULL,
  unit TEXT NOT NULL,
  last_synced_at TIMESTAMPTZ,
  latest_obs_date TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  error_message TEXT
);
CREATE TABLE IF NOT EXISTS observations (
  series_id TEXT NOT NULL REFERENCES series_meta(id) ON DELETE CASCADE,
  obs_date TEXT NOT NULL,
  value DOUBLE PRECISION NOT NULL,
  metadata JSONB,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (series_id, obs_date)
);
CREATE INDEX IF NOT EXISTS idx_obs_series_date ON observations(series_id, obs_date);
CREATE TABLE IF NOT EXISTS regime_snapshots (
  id SERIAL PRIMARY KEY,
  computed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  composite_score INTEGER NOT NULL,
  verdict TEXT NOT NULL,
  fin_cond_score INTEGER NOT NULL,
  liquidity_score INTEGER NOT NULL,
  earnings_score INTEGER NOT NULL,
  policy_score INTEGER NOT NULL,
  pillars_json JSONB NOT NULL,
  metrics_json JSONB NOT NULL
);
CREATE TABLE IF NOT EXISTS ai_briefs (
  id SERIAL PRIMARY KEY,
  snapshot_id INTEGER REFERENCES regime_snapshots(id) ON DELETE SET NULL,
  model TEXT NOT NULL,
  verdict TEXT NOT NULL,
  headline TEXT NOT NULL,
  payload_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS alert_rules (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  metric_key TEXT NOT NULL,
  unit TEXT NOT NULL,
  comparator TEXT NOT NULL,
  warning_threshold DOUBLE PRECISION NOT NULL,
  critical_threshold DOUBLE PRECISION NOT NULL,
  hysteresis_buffer DOUBLE PRECISION NOT NULL,
  cooldown_hours INTEGER NOT NULL DEFAULT 12,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  current_state TEXT NOT NULL DEFAULT 'OK',
  last_notified_at TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS alert_events (
  id SERIAL PRIMARY KEY,
  rule_id TEXT NOT NULL REFERENCES alert_rules(id) ON DELETE CASCADE,
  prev_state TEXT NOT NULL,
  new_state TEXT NOT NULL,
  observed_value DOUBLE PRECISION NOT NULL,
  message TEXT NOT NULL,
  delivery_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS sync_runs (
  id SERIAL PRIMARY KEY,
  job_name TEXT NOT NULL,
  status TEXT NOT NULL,
  rows_upserted INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  started_at TIMESTAMPTZ NOT NULL,
  finished_at TIMESTAMPTZ NOT NULL
);
`;

const SQLITE_SCHEMA_SQL = ERI_REQUESTS_SQL + `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS series_meta (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  source TEXT NOT NULL,
  frequency TEXT NOT NULL,
  unit TEXT NOT NULL,
  last_synced_at TEXT,
  latest_obs_date TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  error_message TEXT
);
CREATE TABLE IF NOT EXISTS observations (
  series_id TEXT NOT NULL REFERENCES series_meta(id) ON DELETE CASCADE,
  obs_date TEXT NOT NULL,
  value REAL NOT NULL,
  metadata TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (series_id, obs_date)
);
CREATE INDEX IF NOT EXISTS idx_obs_series_date ON observations(series_id, obs_date);
CREATE TABLE IF NOT EXISTS regime_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  computed_at TEXT NOT NULL DEFAULT (datetime('now')),
  composite_score INTEGER NOT NULL,
  verdict TEXT NOT NULL,
  fin_cond_score INTEGER NOT NULL,
  liquidity_score INTEGER NOT NULL,
  earnings_score INTEGER NOT NULL,
  policy_score INTEGER NOT NULL,
  pillars_json TEXT NOT NULL,
  metrics_json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ai_briefs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  snapshot_id INTEGER REFERENCES regime_snapshots(id) ON DELETE SET NULL,
  model TEXT NOT NULL,
  verdict TEXT NOT NULL,
  headline TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS alert_rules (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  metric_key TEXT NOT NULL,
  unit TEXT NOT NULL,
  comparator TEXT NOT NULL,
  warning_threshold REAL NOT NULL,
  critical_threshold REAL NOT NULL,
  hysteresis_buffer REAL NOT NULL,
  cooldown_hours INTEGER NOT NULL DEFAULT 12,
  enabled INTEGER NOT NULL DEFAULT 1,
  current_state TEXT NOT NULL DEFAULT 'OK',
  last_notified_at TEXT
);
CREATE TABLE IF NOT EXISTS alert_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  rule_id TEXT NOT NULL REFERENCES alert_rules(id) ON DELETE CASCADE,
  prev_state TEXT NOT NULL,
  new_state TEXT NOT NULL,
  observed_value REAL NOT NULL,
  message TEXT NOT NULL,
  delivery_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sync_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_name TEXT NOT NULL,
  status TEXT NOT NULL,
  rows_upserted INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  started_at TEXT NOT NULL,
  finished_at TEXT NOT NULL
);
`;

function parseJson<T>(val: unknown): T {
  if (typeof val === "string") return JSON.parse(val) as T;
  return val as T;
}

function isoString(val: unknown): string | null {
  if (val == null) return null;
  if (val instanceof Date) return val.toISOString();
  return String(val);
}

// ponytail: global singleton avoids opening new SQLite/PG handles per Next.js hot-reload; swap for dedicated connection manager if scaled across multi-tenant shards
const globalDb = globalThis as unknown as {
  __macropulsePg?: Pool;
  __macropulseSqlite?: SqliteDatabase;
  __macropulseInit?: Promise<void>;
};

function isPostgres(): boolean {
  const url = process.env.DATABASE_URL ?? "";
  return url.startsWith("postgres://") || url.startsWith("postgresql://");
}

function getPgPool(): Pool {
  if (!globalDb.__macropulsePg) {
    globalDb.__macropulsePg = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 10,
    });
  }
  return globalDb.__macropulsePg;
}

function getSqlite(): SqliteDatabase {
  if (!globalDb.__macropulseSqlite) {
    const dbPath = process.env.SQLITE_PATH || path.join(process.cwd(), "data", "macropulse.db");
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    // process.getBuiltinModule avoids static bundler resolution for Node 24's built-in node:sqlite
    const getBuiltin = (process as unknown as { getBuiltinModule?: (id: string) => unknown }).getBuiltinModule;
    const sqliteMod = getBuiltin?.("node:sqlite") as { DatabaseSync: new (p: string) => SqliteDatabase } | undefined;
    if (!sqliteMod?.DatabaseSync) {
      throw new Error("Node built-in node:sqlite unavailable. Use Node 22.5+ or configure DATABASE_URL for PostgreSQL.");
    }
    globalDb.__macropulseSqlite = new sqliteMod.DatabaseSync(dbPath);
  }
  return globalDb.__macropulseSqlite;
}

export async function ensureDbReady(): Promise<void> {
  if (!globalDb.__macropulseInit) {
    globalDb.__macropulseInit = (async () => {
      if (isPostgres()) {
        const pool = getPgPool();
        await pool.query(PG_SCHEMA_SQL);
        for (const meta of DEFAULT_SERIES_META) {
          await pool.query(
            `INSERT INTO series_meta (id, name, source, frequency, unit)
             VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
            [meta.id, meta.name, meta.source, meta.frequency, meta.unit],
          );
        }
        for (const rule of DEFAULT_ALERT_RULES) {
          await pool.query(
            `INSERT INTO alert_rules (id, name, metric_key, unit, comparator, warning_threshold, critical_threshold, hysteresis_buffer, cooldown_hours, enabled, current_state)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
             ON CONFLICT (id) DO NOTHING`,
            [
              rule.id,
              rule.name,
              rule.metricKey,
              rule.unit,
              rule.comparator,
              rule.warningThreshold,
              rule.criticalThreshold,
              rule.hysteresisBuffer,
              rule.cooldownHours,
              rule.enabled,
              rule.currentState,
            ],
          );
        }
      } else {
        const db = getSqlite();
        db.exec(SQLITE_SCHEMA_SQL);
        const insMeta = db.prepare(
          `INSERT INTO series_meta (id, name, source, frequency, unit) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (id) DO UPDATE SET name = excluded.name`,
        );
        for (const meta of DEFAULT_SERIES_META) {
          insMeta.run(meta.id, meta.name, meta.source, meta.frequency, meta.unit);
        }
        const insRule = db.prepare(
          `INSERT OR IGNORE INTO alert_rules (id, name, metric_key, unit, comparator, warning_threshold, critical_threshold, hysteresis_buffer, cooldown_hours, enabled, current_state)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        for (const rule of DEFAULT_ALERT_RULES) {
          insRule.run(
            rule.id,
            rule.name,
            rule.metricKey,
            rule.unit,
            rule.comparator,
            rule.warningThreshold,
            rule.criticalThreshold,
            rule.hysteresisBuffer,
            rule.cooldownHours,
            rule.enabled ? 1 : 0,
            rule.currentState,
          );
        }
      }
    })();
  }
  await globalDb.__macropulseInit;
}

// Both databases support UPDATE ... RETURNING. Compare UTC ISO strings on the server's clock.
async function eriRequest(sql: string, values: string[]) {
  await ensureDbReady();
  if (isPostgres()) {
    let index = 0;
    return (await getPgPool().query(sql.replace(/\?/g, () => "$" + ++index), values)).rows[0];
  }
  return getSqlite().prepare(sql).get(...values);
}

/** Only the existing protected cron can request a scan. Repeat triggers coalesce by day. */
export async function queueEriCollection(now = new Date()) {
  const day = now.toISOString().slice(0, 10);
  const inserted = await eriRequest(
    `INSERT INTO eri_collection_requests (day, requested_at, status) VALUES (?, ?, 'queued')
     ON CONFLICT (day) DO UPDATE SET status = 'queued', requested_at = excluded.requested_at,
       lease_id = NULL, lease_until = NULL, attempts = 0
     WHERE eri_collection_requests.status = 'failed'
     RETURNING day`, [day, now.toISOString()]);
  return { day, queued: Boolean(inserted) };
}

/** Reclaim interrupted requests, but never start a scan just because a worker is online. */
export async function claimEriCollection(leaseId: string, now = new Date()) {
  const iso = now.toISOString();
  const day = iso.slice(0, 10);
  const until = new Date(now.getTime() + 15 * 60_000).toISOString();
  const row = await eriRequest(
    `UPDATE eri_collection_requests
     SET status = 'running', lease_id = ?, lease_until = ?, attempts = attempts + 1
     WHERE day = ? AND (status = 'queued' OR
       (status IN ('running', 'saving') AND lease_until < ? AND attempts < 3))
     RETURNING day`, [leaseId, until, day, iso]);
  return row ? { day, leaseId } : null;
}

export async function beginEriSave(leaseId: string, now = new Date()): Promise<string | null> {
  const iso = now.toISOString();
  const row = await eriRequest(
    `UPDATE eri_collection_requests SET status = 'saving', lease_until = ?
     WHERE day = ? AND status = 'running' AND lease_id = ? AND lease_until >= ?
     RETURNING requested_at`,
    [new Date(now.getTime() + 3 * 60_000).toISOString(), iso.slice(0, 10), leaseId, iso]);
  return row ? String(row.requested_at) : null;
}

export async function finishEriCollection(leaseId: string, status: "done" | "failed") {
  await eriRequest(
    `UPDATE eri_collection_requests SET status = ?, lease_until = NULL, lease_id = NULL
     WHERE status = 'saving' AND lease_id = ? RETURNING day`, [status, leaseId]);
}

export async function upsertObservations(
  seriesId: string,
  points: Array<{ obsDate: string; value: number; metadata?: Record<string, unknown> | null }>,
  metaUpdate?: { status?: "ok" | "stale" | "error"; errorMessage?: string | null; source?: string },
  onConflict: "update" | "skip" = "update",
): Promise<number> {
  await ensureDbReady();
  let written = 0;
  const valid = points.filter((p) => Number.isFinite(p.value) && /^\d{4}-\d{2}-\d{2}$/.test(p.obsDate));
  const nowIso = new Date().toISOString();
  const latestObsDate =
    valid.length > 0 ? valid.reduce((max, p) => (p.obsDate > max ? p.obsDate : max), valid[0].obsDate) : null;

  if (isPostgres()) {
    const pool = getPgPool();
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const chunkSize = 500;
      for (let i = 0; i < valid.length; i += chunkSize) {
        const chunk = valid.slice(i, i + chunkSize);
        const values: unknown[] = [];
        const placeholders: string[] = [];
        chunk.forEach((p, idx) => {
          const base = idx * 4;
          placeholders.push(`($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}::jsonb, NOW())`);
          values.push(seriesId, p.obsDate, p.value, p.metadata ? JSON.stringify(p.metadata) : null);
        });
        const result = await client.query(
          `INSERT INTO observations (series_id, obs_date, value, metadata, updated_at)
           VALUES ${placeholders.join(",")}
           ON CONFLICT (series_id, obs_date) DO ${onConflict === "skip" ? "NOTHING" :
             "UPDATE SET value = EXCLUDED.value, metadata = COALESCE(EXCLUDED.metadata, observations.metadata), updated_at = NOW()"}`,
          values,
        );
        written += result.rowCount ?? 0;
      }
      if (onConflict === "skip" && !written) {
        await client.query("COMMIT");
        return 0;
      }
      await client.query(
        `UPDATE series_meta
         SET last_synced_at = $2,
             latest_obs_date = GREATEST($3, latest_obs_date),
             status = COALESCE($4, status),
             error_message = $5,
             source = COALESCE($6, source)
         WHERE id = $1`,
        [
          seriesId,
          nowIso,
          latestObsDate,
          metaUpdate?.status ?? (valid.length > 0 ? "ok" : undefined),
          metaUpdate?.errorMessage ?? null,
          metaUpdate?.source ?? null,
        ],
      );
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  } else {
    const db = getSqlite();
    db.exec("BEGIN");
    try {
      const stmt = db.prepare(
        `INSERT INTO observations (series_id, obs_date, value, metadata, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (series_id, obs_date) DO ${onConflict === "skip" ? "NOTHING" :
           "UPDATE SET value = excluded.value, metadata = COALESCE(excluded.metadata, observations.metadata), updated_at = excluded.updated_at"}`,
      );
      for (const p of valid) {
        const result = stmt.run(seriesId, p.obsDate, p.value, p.metadata ? JSON.stringify(p.metadata) : null, nowIso);
        written += Number(result.changes);
      }
      if (onConflict === "skip" && !written) {
        db.exec("COMMIT");
        return 0;
      }
      db.prepare(
        `UPDATE series_meta
         SET last_synced_at = ?,
             latest_obs_date = (SELECT MAX(obs_date) FROM observations WHERE series_id = ?),
             status = COALESCE(?, status),
             error_message = ?,
             source = COALESCE(?, source)
         WHERE id = ?`,
      ).run(
        nowIso,
        seriesId,
        metaUpdate?.status ?? (valid.length > 0 ? "ok" : null),
        metaUpdate?.errorMessage ?? null,
        metaUpdate?.source ?? null,
        seriesId,
      );
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }

  return written;
}

export async function markSeriesError(seriesId: string, errorMessage: string): Promise<void> {
  await ensureDbReady();
  const nowIso = new Date().toISOString();
  if (isPostgres()) {
    await getPgPool().query(
      `UPDATE series_meta SET status = 'error', error_message = $2, last_synced_at = $3 WHERE id = $1`,
      [seriesId, errorMessage.slice(0, 500), nowIso],
    );
  } else {
    getSqlite()
      .prepare(`UPDATE series_meta SET status = 'error', error_message = ?, last_synced_at = ? WHERE id = ?`)
      .run(errorMessage.slice(0, 500), nowIso, seriesId);
  }
}

export async function getObservations(seriesId: string, sinceDate?: string): Promise<Observation[]> {
  await ensureDbReady();
  if (isPostgres()) {
    const res = sinceDate
      ? await getPgPool().query(
          `SELECT series_id, obs_date, value, metadata FROM observations WHERE series_id = $1 AND obs_date >= $2 ORDER BY obs_date ASC`,
          [seriesId, sinceDate],
        )
      : await getPgPool().query(
          `SELECT series_id, obs_date, value, metadata FROM observations WHERE series_id = $1 ORDER BY obs_date ASC`,
          [seriesId],
        );
    return res.rows.map((r) => ({
      seriesId: String(r.series_id),
      obsDate: String(r.obs_date),
      value: Number(r.value),
      metadata: r.metadata ? parseJson<Record<string, unknown>>(r.metadata) : null,
    }));
  }

  const db = getSqlite();
  const rows = sinceDate
    ? db
        .prepare(
          `SELECT series_id, obs_date, value, metadata FROM observations WHERE series_id = ? AND obs_date >= ? ORDER BY obs_date ASC`,
        )
        .all(seriesId, sinceDate)
    : db
        .prepare(`SELECT series_id, obs_date, value, metadata FROM observations WHERE series_id = ? ORDER BY obs_date ASC`)
        .all(seriesId);

  return rows.map((r) => ({
    seriesId: String(r.series_id),
    obsDate: String(r.obs_date),
    value: Number(r.value),
    metadata: r.metadata ? parseJson<Record<string, unknown>>(r.metadata) : null,
  }));
}

export async function getAllSeriesMeta(): Promise<SeriesMeta[]> {
  await ensureDbReady();
  const rows = isPostgres()
    ? (await getPgPool().query(`SELECT * FROM series_meta ORDER BY id ASC`)).rows
    : getSqlite().prepare(`SELECT * FROM series_meta ORDER BY id ASC`).all();

  return rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    source: String(r.source),
    frequency: String(r.frequency) as SeriesFrequency,
    unit: String(r.unit),
    lastSyncedAt: isoString(r.last_synced_at),
    latestObsDate: r.latest_obs_date ? String(r.latest_obs_date) : null,
    status: String(r.status) as SeriesMeta["status"],
    errorMessage: r.error_message ? String(r.error_message) : null,
  }));
}

export async function saveRegimeSnapshot(
  snapshot: Omit<RegimeSnapshot, "id" | "computedAt">,
): Promise<RegimeSnapshot> {
  await ensureDbReady();
  const nowIso = new Date().toISOString();

  if (isPostgres()) {
    const res = await getPgPool().query(
      `INSERT INTO regime_snapshots (computed_at, composite_score, verdict, fin_cond_score, liquidity_score, earnings_score, policy_score, pillars_json, metrics_json)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb)
       RETURNING id, computed_at`,
      [
        nowIso,
        snapshot.compositeScore,
        snapshot.verdict,
        snapshot.finCondScore,
        snapshot.liquidityScore,
        snapshot.earningsScore,
        snapshot.policyScore,
        JSON.stringify(snapshot.pillars),
        JSON.stringify(snapshot.metrics),
      ],
    );
    return {
      ...snapshot,
      id: Number(res.rows[0].id),
      computedAt: isoString(res.rows[0].computed_at) ?? nowIso,
    };
  }

  const info = getSqlite()
    .prepare(
      `INSERT INTO regime_snapshots (computed_at, composite_score, verdict, fin_cond_score, liquidity_score, earnings_score, policy_score, pillars_json, metrics_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      nowIso,
      snapshot.compositeScore,
      snapshot.verdict,
      snapshot.finCondScore,
      snapshot.liquidityScore,
      snapshot.earningsScore,
      snapshot.policyScore,
      JSON.stringify(snapshot.pillars),
      JSON.stringify(snapshot.metrics),
    );

  return {
    ...snapshot,
    id: Number(info.lastInsertRowid ?? 0),
    computedAt: nowIso,
  };
}

export async function getLatestRegimeSnapshot(): Promise<RegimeSnapshot | null> {
  await ensureDbReady();
  const row = isPostgres()
    ? (await getPgPool().query(`SELECT * FROM regime_snapshots ORDER BY id DESC LIMIT 1`)).rows[0]
    : getSqlite().prepare(`SELECT * FROM regime_snapshots ORDER BY id DESC LIMIT 1`).get();

  if (!row) return null;
  return {
    id: Number(row.id),
    computedAt: isoString(row.computed_at) ?? new Date().toISOString(),
    compositeScore: Number(row.composite_score),
    verdict: String(row.verdict) as RegimeVerdict,
    finCondScore: Number(row.fin_cond_score),
    liquidityScore: Number(row.liquidity_score),
    earningsScore: Number(row.earnings_score),
    policyScore: Number(row.policy_score),
    pillars: parseJson<PillarScore[]>(row.pillars_json),
    metrics: parseJson<MacroMetricsSnapshot>(row.metrics_json),
  };
}

export async function saveAiBrief(brief: {
  snapshotId: number | null;
  model: string;
  payload: AiBriefPayload;
}): Promise<AiBriefRecord> {
  await ensureDbReady();
  const nowIso = new Date().toISOString();

  if (isPostgres()) {
    const res = await getPgPool().query(
      `INSERT INTO ai_briefs (snapshot_id, model, verdict, headline, payload_json, created_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6)
       RETURNING id`,
      [
        brief.snapshotId,
        brief.model,
        brief.payload.verdict,
        brief.payload.headline,
        JSON.stringify(brief.payload),
        nowIso,
      ],
    );
    return {
      id: Number(res.rows[0].id),
      snapshotId: brief.snapshotId,
      model: brief.model,
      verdict: brief.payload.verdict,
      headline: brief.payload.headline,
      payload: brief.payload,
      createdAt: nowIso,
    };
  }

  const info = getSqlite()
    .prepare(
      `INSERT INTO ai_briefs (snapshot_id, model, verdict, headline, payload_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(
      brief.snapshotId,
      brief.model,
      brief.payload.verdict,
      brief.payload.headline,
      JSON.stringify(brief.payload),
      nowIso,
    );

  return {
    id: Number(info.lastInsertRowid ?? 0),
    snapshotId: brief.snapshotId,
    model: brief.model,
    verdict: brief.payload.verdict,
    headline: brief.payload.headline,
    payload: brief.payload,
    createdAt: nowIso,
  };
}

export async function getLatestAiBrief(): Promise<AiBriefRecord | null> {
  await ensureDbReady();
  const row = isPostgres()
    ? (await getPgPool().query(`SELECT * FROM ai_briefs ORDER BY id DESC LIMIT 1`)).rows[0]
    : getSqlite().prepare(`SELECT * FROM ai_briefs ORDER BY id DESC LIMIT 1`).get();

  if (!row) return null;
  return {
    id: Number(row.id),
    snapshotId: row.snapshot_id == null ? null : Number(row.snapshot_id),
    model: String(row.model),
    verdict: String(row.verdict) as RegimeVerdict,
    headline: String(row.headline),
    payload: parseJson<AiBriefPayload>(row.payload_json),
    createdAt: isoString(row.created_at) ?? new Date().toISOString(),
  };
}

export async function getAlertRules(): Promise<AlertRule[]> {
  await ensureDbReady();
  const rows = isPostgres()
    ? (await getPgPool().query(`SELECT * FROM alert_rules ORDER BY id ASC`)).rows
    : getSqlite().prepare(`SELECT * FROM alert_rules ORDER BY id ASC`).all();

  return rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    metricKey: String(r.metric_key),
    unit: String(r.unit),
    comparator: String(r.comparator) as AlertRule["comparator"],
    warningThreshold: Number(r.warning_threshold),
    criticalThreshold: Number(r.critical_threshold),
    hysteresisBuffer: Number(r.hysteresis_buffer),
    cooldownHours: Number(r.cooldown_hours),
    enabled: Boolean(r.enabled),
    currentState: String(r.current_state) as AlertState,
    lastNotifiedAt: isoString(r.last_notified_at),
  }));
}

export async function updateAlertRule(
  id: string,
  patch: Partial<
    Pick<
      AlertRule,
      "warningThreshold" | "criticalThreshold" | "hysteresisBuffer" | "cooldownHours" | "enabled" | "currentState" | "lastNotifiedAt"
    >
  >,
): Promise<AlertRule | null> {
  await ensureDbReady();
  const rules = await getAlertRules();
  const existing = rules.find((r) => r.id === id);
  if (!existing) return null;

  const next: AlertRule = {
    ...existing,
    warningThreshold: patch.warningThreshold ?? existing.warningThreshold,
    criticalThreshold: patch.criticalThreshold ?? existing.criticalThreshold,
    hysteresisBuffer: patch.hysteresisBuffer ?? existing.hysteresisBuffer,
    cooldownHours: patch.cooldownHours ?? existing.cooldownHours,
    enabled: patch.enabled ?? existing.enabled,
    currentState: patch.currentState ?? existing.currentState,
    lastNotifiedAt: patch.lastNotifiedAt !== undefined ? patch.lastNotifiedAt : existing.lastNotifiedAt,
  };

  if (isPostgres()) {
    await getPgPool().query(
      `UPDATE alert_rules
       SET warning_threshold = $2, critical_threshold = $3, hysteresis_buffer = $4, cooldown_hours = $5,
           enabled = $6, current_state = $7, last_notified_at = $8
       WHERE id = $1`,
      [
        id,
        next.warningThreshold,
        next.criticalThreshold,
        next.hysteresisBuffer,
        next.cooldownHours,
        next.enabled,
        next.currentState,
        next.lastNotifiedAt,
      ],
    );
  } else {
    getSqlite()
      .prepare(
        `UPDATE alert_rules
         SET warning_threshold = ?, critical_threshold = ?, hysteresis_buffer = ?, cooldown_hours = ?,
             enabled = ?, current_state = ?, last_notified_at = ?
         WHERE id = ?`,
      )
      .run(
        next.warningThreshold,
        next.criticalThreshold,
        next.hysteresisBuffer,
        next.cooldownHours,
        next.enabled ? 1 : 0,
        next.currentState,
        next.lastNotifiedAt,
        id,
      );
  }

  return next;
}

export async function insertAlertEvent(event: Omit<AlertEvent, "id" | "createdAt" | "ruleName">): Promise<AlertEvent> {
  await ensureDbReady();
  const nowIso = new Date().toISOString();

  if (isPostgres()) {
    const res = await getPgPool().query(
      `INSERT INTO alert_events (rule_id, prev_state, new_state, observed_value, message, delivery_json, created_at)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)
       RETURNING id`,
      [
        event.ruleId,
        event.prevState,
        event.newState,
        event.observedValue,
        event.message,
        JSON.stringify(event.deliveryStatus),
        nowIso,
      ],
    );
    return { ...event, id: Number(res.rows[0].id), createdAt: nowIso };
  }

  const info = getSqlite()
    .prepare(
      `INSERT INTO alert_events (rule_id, prev_state, new_state, observed_value, message, delivery_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      event.ruleId,
      event.prevState,
      event.newState,
      event.observedValue,
      event.message,
      JSON.stringify(event.deliveryStatus),
      nowIso,
    );
  return { ...event, id: Number(info.lastInsertRowid ?? 0), createdAt: nowIso };
}

export async function getRecentAlertEvents(limit = 50): Promise<AlertEvent[]> {
  await ensureDbReady();
  const sql = `SELECT e.*, r.name AS rule_name
               FROM alert_events e
               LEFT JOIN alert_rules r ON r.id = e.rule_id
               ORDER BY e.id DESC LIMIT ${Math.min(200, Math.max(1, limit))}`;
  const rows = isPostgres() ? (await getPgPool().query(sql)).rows : getSqlite().prepare(sql).all();

  return rows.map((r) => ({
    id: Number(r.id),
    ruleId: String(r.rule_id),
    ruleName: r.rule_name ? String(r.rule_name) : String(r.rule_id),
    prevState: String(r.prev_state) as AlertState,
    newState: String(r.new_state) as AlertState,
    observedValue: Number(r.observed_value),
    message: String(r.message),
    deliveryStatus: parseJson<Record<string, string>>(r.delivery_json),
    createdAt: isoString(r.created_at) ?? new Date().toISOString(),
  }));
}

export async function recordSyncRun(run: Omit<SyncRun, "id">): Promise<void> {
  await ensureDbReady();
  if (isPostgres()) {
    await getPgPool().query(
      `INSERT INTO sync_runs (job_name, status, rows_upserted, error_message, started_at, finished_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [run.jobName, run.status, run.rowsUpserted, run.errorMessage, run.startedAt, run.finishedAt],
    );
  } else {
    getSqlite()
      .prepare(
        `INSERT INTO sync_runs (job_name, status, rows_upserted, error_message, started_at, finished_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(run.jobName, run.status, run.rowsUpserted, run.errorMessage, run.startedAt, run.finishedAt);
  }
}

export async function getRecentSyncRuns(limit = 20, jobName?: string): Promise<SyncRun[]> {
  await ensureDbReady();
  const where = jobName ? `WHERE job_name = ${isPostgres() ? "$1" : "?"}` : "";
  const sql = `SELECT * FROM sync_runs ${where} ORDER BY id DESC LIMIT ${Math.min(100, Math.max(1, limit))}`;
  const params = jobName ? [jobName] : [];
  const rows = isPostgres()
    ? (await getPgPool().query(sql, params)).rows
    : getSqlite().prepare(sql).all(...params);
  return rows.map((r) => ({
    id: Number(r.id),
    jobName: String(r.job_name),
    status: String(r.status) as SyncRun["status"],
    rowsUpserted: Number(r.rows_upserted),
    errorMessage: r.error_message ? String(r.error_message) : null,
    startedAt: isoString(r.started_at) ?? "",
    finishedAt: isoString(r.finished_at) ?? "",
  }));
}
