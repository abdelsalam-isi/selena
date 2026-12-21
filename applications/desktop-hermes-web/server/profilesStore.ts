// BFF SQLite store (node:sqlite, Node 24 built-in) — accounts, UI profiles,
// BFF sessions (token hashes only, never raw tokens) and an audit log that
// never stores secrets. The gateway key is NEVER stored here.

import { createHash, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

export interface AccountRow {
  id: string;
  email: string;
  password_hash: string;
  created_at: string;
}

export interface ProfileRow {
  id: string;
  account_id: string;
  name: string;
  color: string;
  hermes_profile: string;
  soul_md: string | null;
  created_at: string;
}

export interface CreateProfileInput {
  name: string;
  color: string;
  hermesProfile: string;
  soulMd: string | null;
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export class ProfilesStore {
  private db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ":memory:") mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS accounts (
        id TEXT PRIMARY KEY,
        email TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS profiles (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id),
        name TEXT NOT NULL,
        color TEXT NOT NULL,
        hermes_profile TEXT NOT NULL,
        soul_md TEXT,
        created_at TEXT NOT NULL,
        UNIQUE(account_id, hermes_profile)
      );
      CREATE TABLE IF NOT EXISTS bff_sessions (
        token_hash TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id),
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS audit (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        account_id TEXT,
        action TEXT NOT NULL,
        profile_id TEXT,
        success INTEGER NOT NULL,
        detail TEXT,
        created_at TEXT NOT NULL
      );
    `);
  }

  createAccount(email: string, passwordHash: string): AccountRow {
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    this.db
      .prepare("INSERT INTO accounts (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)")
      .run(id, email, passwordHash, createdAt);
    return { id, email, password_hash: passwordHash, created_at: createdAt };
  }

  findAccountByEmail(email: string): AccountRow | null {
    const row = this.db.prepare("SELECT * FROM accounts WHERE email = ?").get(email) as
      AccountRow | undefined;
    return row ?? null;
  }

  findAccountById(id: string): AccountRow | null {
    const row = this.db.prepare("SELECT * FROM accounts WHERE id = ?").get(id) as
      AccountRow | undefined;
    return row ?? null;
  }

  createProfile(accountId: string, input: CreateProfileInput): ProfileRow {
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    this.db
      .prepare(
        "INSERT INTO profiles (id, account_id, name, color, hermes_profile, soul_md, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
      .run(id, accountId, input.name, input.color, input.hermesProfile, input.soulMd, createdAt);
    return {
      id,
      account_id: accountId,
      name: input.name,
      color: input.color,
      hermes_profile: input.hermesProfile,
      soul_md: input.soulMd,
      created_at: createdAt,
    };
  }

  listProfiles(accountId: string): ProfileRow[] {
    return this.db
      .prepare("SELECT * FROM profiles WHERE account_id = ? ORDER BY created_at ASC")
      .all(accountId) as unknown as ProfileRow[];
  }

  findProfile(accountId: string, profileId: string): ProfileRow | null {
    const row = this.db
      .prepare("SELECT * FROM profiles WHERE account_id = ? AND id = ?")
      .get(accountId, profileId) as ProfileRow | undefined;
    return row ?? null;
  }

  findProfileByHermes(accountId: string, hermesProfile: string): ProfileRow | null {
    const row = this.db
      .prepare("SELECT * FROM profiles WHERE account_id = ? AND hermes_profile = ?")
      .get(accountId, hermesProfile) as ProfileRow | undefined;
    return row ?? null;
  }

  updateProfile(
    accountId: string,
    profileId: string,
    patch: Partial<Pick<ProfileRow, "name" | "color" | "soul_md">>,
  ): ProfileRow | null {
    const current = this.findProfile(accountId, profileId);
    if (!current) return null;
    const next = { ...current, ...patch };
    this.db
      .prepare(
        "UPDATE profiles SET name = ?, color = ?, soul_md = ? WHERE account_id = ? AND id = ?",
      )
      .run(next.name, next.color, next.soul_md, accountId, profileId);
    return next;
  }

  deleteProfile(accountId: string, profileId: string): boolean {
    const result = this.db
      .prepare("DELETE FROM profiles WHERE account_id = ? AND id = ?")
      .run(accountId, profileId);
    return result.changes > 0;
  }

  createSession(accountId: string, token: string, ttlMs: number): void {
    const createdAt = new Date();
    const expiresAt = new Date(createdAt.getTime() + ttlMs);
    this.db
      .prepare(
        "INSERT INTO bff_sessions (token_hash, account_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
      )
      .run(hashToken(token), accountId, createdAt.toISOString(), expiresAt.toISOString());
  }

  findSessionAccount(token: string): AccountRow | null {
    const row = this.db
      .prepare("SELECT * FROM bff_sessions WHERE token_hash = ? AND expires_at > ?")
      .get(hashToken(token), new Date().toISOString()) as { account_id: string } | undefined;
    if (!row) return null;
    return this.findAccountById(row.account_id);
  }

  deleteSession(token: string): void {
    this.db.prepare("DELETE FROM bff_sessions WHERE token_hash = ?").run(hashToken(token));
  }

  audit(
    accountId: string | null,
    action: string,
    profileId: string | null,
    success: boolean,
    detail?: string,
  ): void {
    this.db
      .prepare(
        "INSERT INTO audit (account_id, action, profile_id, success, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .run(accountId, action, profileId, success ? 1 : 0, detail ?? null, new Date().toISOString());
  }

  close(): void {
    this.db.close();
  }
}
