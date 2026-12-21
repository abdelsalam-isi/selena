// Selena :3100 — vault client + zero-knowledge crypto (CANDIDATE).
//
// The vault is zero-knowledge: encryption happens HERE, in the browser,
// with the Web Crypto API. The master password and the derived key never
// leave this device; Hermes stores opaque ciphertext blobs only and has
// no decrypt function (see hermes/sentinel/user_vault.py).
//
// Crypto: PBKDF2-SHA256, 600,000 iterations -> AES-256-GCM key.
// Per-entry: fresh 12-byte IV, prepended to the ciphertext.
// Label hash: SHA-256 of the label, used only for duplicate detection
// (the server never sees the plaintext label).

export type VaultEntryMeta = {
  entry_id: string;
  kind: "login" | "card" | "secure_note" | "totp" | "api_key";
  label_hash: string;
  created_at: number;
  updated_at: number;
};

const encoder = new TextEncoder();
const decoder = new TextDecoder();

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", encoder.encode(text));
  return [...new Uint8Array(buf)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function deriveVaultKey(
  masterPassword: string,
  saltB64: string,
): Promise<CryptoKey> {
  const salt = Uint8Array.from(atob(saltB64), (c) => c.charCodeAt(0));
  const base = await crypto.subtle.importKey(
    "raw",
    encoder.encode(masterPassword),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: 600_000, hash: "SHA-256" },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function deriveAuthVerifier(
  masterPassword: string,
  saltB64: string,
): Promise<string> {
  // Separate derivation for the auth verifier: the server stores this
  // to recognise a wrong master password early. It cannot decrypt
  // anything. It MUST be slow (fix-round §C4): PBKDF2-HMAC-SHA256,
  // 600,000 iterations — the same standard as the vault key — never a
  // single SHA-256, which is brute-forceable offline at full speed
  // if the verifier store leaks. Domain label v2 matches the Python
  // reference implementation (hermes/sentinel/user_vault.py:
  // derive_auth_verifier); the two must stay byte-identical.
  // NOTE: v1 verifiers (single SHA-256) are NOT accepted any more.
  // Nothing is live yet, so there is no v1 verifier store to migrate.
  const salt = encoder.encode(`selena-vault-auth-v2:${saltB64}`);
  const base = await crypto.subtle.importKey(
    "raw",
    encoder.encode(masterPassword),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: 600_000, hash: "SHA-256" },
    base,
    256,
  );
  return [...new Uint8Array(bits)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function encryptEntry(
  key: CryptoKey,
  plaintext: string,
): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    encoder.encode(plaintext),
  );
  const packed = new Uint8Array(iv.length + ct.byteLength);
  packed.set(iv, 0);
  packed.set(new Uint8Array(ct), iv.length);
  return btoa(String.fromCharCode(...packed));
}

export async function decryptEntry(
  key: CryptoKey,
  blobB64: string,
): Promise<string> {
  const packed = Uint8Array.from(atob(blobB64), (c) => c.charCodeAt(0));
  const iv = packed.slice(0, 12);
  const ct = packed.slice(12);
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ct);
  return decoder.decode(pt);
}

export async function labelHash(label: string): Promise<string> {
  return sha256Hex(`selena-vault-label-v1:${label.trim().toLowerCase()}`);
}

// --- API ---------------------------------------------------------------

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api/v1/vault${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    credentials: "same-origin",
  });
  if (!res.ok) throw new Error(`vault request failed: ${res.status}`);
  return res.json() as Promise<T>;
}

export const vaultApi = {
  list: () => api<{ entries: VaultEntryMeta[] }>(""),
  getBlob: (entryId: string) =>
    api<{ blob: string }>(`/${encodeURIComponent(entryId)}`),
  create: (kind: VaultEntryMeta["kind"], blob: string, hash: string) =>
    api<{ entry_id: string }>("", {
      method: "POST",
      body: JSON.stringify({ kind, blob, label_hash: hash }),
    }),
  update: (entryId: string, blob: string, hash: string) =>
    api<void>(`/${encodeURIComponent(entryId)}`, {
      method: "PUT",
      body: JSON.stringify({ blob, label_hash: hash }),
    }),
  remove: (entryId: string) =>
    api<void>(`/${encodeURIComponent(entryId)}`, { method: "DELETE" }),
  // Verify-before-set (fix-round §C4): the UI MUST call
  // verifyVerifier() on every unlock and only call setVerifier()
  // when the server reports reason "no_verifier" (first-time setup).
  // A wrong password must never reach setVerifier — the old code
  // called setVerifier on every unlock, "unlocking" with a wrong
  // password and clobbering the stored verifier with it.
  // Server contract (REST wiring, gap #3): POST /verifier/verify
  // answers { ok, reason? } where reason is "no_verifier" (no
  // verifier stored yet), "wrong_password", or "locked" (5 failures
  // in 15 min). The server-side check is
  // UserVault.verify_or_set_auth_verifier.
  verifyVerifier: (verifier: string) =>
    api<{
      ok: boolean;
      reason?: "no_verifier" | "wrong_password" | "locked";
    }>("/verifier/verify", {
      method: "POST",
      body: JSON.stringify({ verifier }),
    }),
  setVerifier: (verifier: string) =>
    api<void>("/verifier", {
      method: "POST",
      body: JSON.stringify({ verifier }),
    }),
  exportData: async (): Promise<Blob> => {
    const res = await fetch("/api/v1/users/me/export", {
      credentials: "same-origin",
    });
    if (!res.ok) throw new Error(`export failed: ${res.status}`);
    return res.blob();
  },
};
