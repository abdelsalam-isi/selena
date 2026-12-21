-- BotForge per-user registry — ADDITIVE, raw SQL only.
-- Never `prisma db push`. Idempotent (IF NOT EXISTS) so a second
-- apply is a no-op, and a future `prisma migrate deploy` can also
-- track it. No existing table is altered; no data is migrated.
-- Internal identity is (ownerUserId, agentId); display names may
-- repeat across users. selenaBotId links the mirrored user-facing
-- Selena Bot row (بوتاتي); forgeProfileId is the helper profile id
-- (== agentId by construction in the web layer).
CREATE TABLE IF NOT EXISTS BotForgeAgent (
  agentId        TEXT PRIMARY KEY,
  ownerUserId    TEXT NOT NULL,
  selenaBotId    TEXT,
  displayName    TEXT NOT NULL,
  persona        TEXT NOT NULL,
  forgeProfileId TEXT NOT NULL,
  createdAt      TEXT NOT NULL,
  updatedAt      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS BotForgeAgent_ownerUserId_idx
  ON BotForgeAgent (ownerUserId);
CREATE INDEX IF NOT EXISTS BotForgeAgent_ownerUserId_createdAt_idx
  ON BotForgeAgent (ownerUserId, createdAt);
