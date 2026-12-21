// Shared shapes for the API layer (src/api/*).
// Response shapes marked UNVERIFIED are best-effort: the gateway code proves
// the method/route names, but the exact response JSON was not read from a
// handler. Fields are optional until a live call proves them. Never invent a
// value to fill a field — surface `undefined` honestly instead.

/** A session row as returned by WS `session.list` (verified shape). */
export interface SessionListEntry {
  session_id: string;
  id?: string;
  resolved_id?: string;
  title?: string;
  root_title?: string;
  source?: string;
  started_at?: string;
  message_count?: number;
  running?: boolean;
  hidden?: boolean;
  archived?: boolean;
}

/** A session row from REST `/api/sessions` (UNVERIFIED response shape). */
export interface RestSession {
  id?: string;
  session_id?: string;
  title?: string;
  source?: string;
  started_at?: string;
  updated_at?: string;
  message_count?: number;
  hidden?: boolean;
  archived?: boolean;
  [key: string]: unknown;
}

/** A scheduled job from REST `/api/jobs` (UNVERIFIED response shape). */
export interface CronJob {
  id?: string;
  job_id?: string;
  name?: string;
  prompt?: string;
  schedule?: string;
  enabled?: boolean;
  paused?: boolean;
  next_run?: string;
  last_run?: string;
  [key: string]: unknown;
}

/** A skill from REST `/v1/skills` (UNVERIFIED response shape). */
export interface Skill {
  id?: string;
  name?: string;
  description?: string;
  enabled?: boolean;
  source?: string;
  [key: string]: unknown;
}

/** A toolset from REST `/v1/toolsets` (UNVERIFIED response shape). */
export interface Toolset {
  id?: string;
  name?: string;
  description?: string;
  needs_key?: boolean;
  [key: string]: unknown;
}

/** A model from REST `/v1/models` (UNVERIFIED response shape). */
export interface ModelInfo {
  id?: string;
  name?: string;
  provider?: string;
  [key: string]: unknown;
}

/** A bot roster entry via WS `bot_relay.roster.sync` (UNVERIFIED shape). */
export interface BotRosterEntry {
  name?: string;
  handle?: string;
  title?: string;
  last_message?: string;
  last_seen?: string;
  needs_attention?: boolean;
  [key: string]: unknown;
}

/** Restricted settings readable via WS `config.get` (verified keys only). */
export interface RestrictedConfig {
  display?: Record<string, unknown>;
  approvals?: Record<string, unknown>;
  paste_collapse_threshold?: unknown;
  paste_collapse_lines?: unknown;
  voice?: { record_key?: unknown; submit_mode?: unknown };
  [key: string]: unknown;
}

/** A single event frame pushed by the gateway over WS. */
export interface GatewayEventFrame {
  method?: string;
  params?: Record<string, unknown>;
  seq?: number;
  [key: string]: unknown;
}
