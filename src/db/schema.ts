import {
  pgTable,
  text,
  doublePrecision,
  timestamp,
  serial,
  integer,
  boolean,
  jsonb,
  primaryKey,
} from "drizzle-orm/pg-core";

export const seriesMeta = pgTable("series_meta", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  source: text("source").notNull(),
  frequency: text("frequency").notNull(),
  unit: text("unit").notNull(),
  lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
  latestObsDate: text("latest_obs_date"),
  status: text("status").notNull().default("pending"),
  errorMessage: text("error_message"),
});

export const observations = pgTable(
  "observations",
  {
    seriesId: text("series_id")
      .notNull()
      .references(() => seriesMeta.id, { onDelete: "cascade" }),
    obsDate: text("obs_date").notNull(),
    value: doublePrecision("value").notNull(),
    metadata: jsonb("metadata"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.seriesId, table.obsDate] })],
);

export const regimeSnapshots = pgTable("regime_snapshots", {
  id: serial("id").primaryKey(),
  computedAt: timestamp("computed_at", { withTimezone: true }).defaultNow().notNull(),
  compositeScore: integer("composite_score").notNull(),
  verdict: text("verdict").notNull(),
  finCondScore: integer("fin_cond_score").notNull(),
  liquidityScore: integer("liquidity_score").notNull(),
  earningsScore: integer("earnings_score").notNull(),
  policyScore: integer("policy_score").notNull(),
  pillarsJson: jsonb("pillars_json").notNull(),
  metricsJson: jsonb("metrics_json").notNull(),
});

export const aiBriefs = pgTable("ai_briefs", {
  id: serial("id").primaryKey(),
  snapshotId: integer("snapshot_id").references(() => regimeSnapshots.id, {
    onDelete: "set null",
  }),
  model: text("model").notNull(),
  verdict: text("verdict").notNull(),
  headline: text("headline").notNull(),
  payloadJson: jsonb("payload_json").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const alertRules = pgTable("alert_rules", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  metricKey: text("metric_key").notNull(),
  unit: text("unit").notNull(),
  comparator: text("comparator").notNull(),
  warningThreshold: doublePrecision("warning_threshold").notNull(),
  criticalThreshold: doublePrecision("critical_threshold").notNull(),
  hysteresisBuffer: doublePrecision("hysteresis_buffer").notNull(),
  cooldownHours: integer("cooldown_hours").notNull().default(12),
  enabled: boolean("enabled").notNull().default(true),
  currentState: text("current_state").notNull().default("OK"),
  lastNotifiedAt: timestamp("last_notified_at", { withTimezone: true }),
});

export const alertEvents = pgTable("alert_events", {
  id: serial("id").primaryKey(),
  ruleId: text("rule_id")
    .notNull()
    .references(() => alertRules.id, { onDelete: "cascade" }),
  prevState: text("prev_state").notNull(),
  newState: text("new_state").notNull(),
  observedValue: doublePrecision("observed_value").notNull(),
  message: text("message").notNull(),
  deliveryJson: jsonb("delivery_json").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const syncRuns = pgTable("sync_runs", {
  id: serial("id").primaryKey(),
  jobName: text("job_name").notNull(),
  status: text("status").notNull(),
  rowsUpserted: integer("rows_upserted").notNull().default(0),
  errorMessage: text("error_message"),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
  finishedAt: timestamp("finished_at", { withTimezone: true }).notNull(),
});

export const eriCollectionRequests = pgTable("eri_collection_requests", {
  day: text("day").primaryKey(),
  requestedAt: text("requested_at").notNull(),
  status: text("status").notNull(),
  leaseId: text("lease_id"),
  leaseUntil: text("lease_until"),
  attempts: integer("attempts").notNull().default(0),
});
