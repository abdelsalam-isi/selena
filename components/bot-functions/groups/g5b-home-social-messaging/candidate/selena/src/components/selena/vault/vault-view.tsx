// Selena :3100 — Vault view (CANDIDATE).
//
// User-facing password vault UI. Zero-knowledge: the master password is
// typed here, the key is derived here, entries are decrypted here —
// in memory only. Nothing plaintext ever leaves this page.
//
// States: locked (needs master password + salt) -> unlocked (list,
// add, reveal, copy, delete) -> export (downloads the user's data ZIP;
// vault items inside it are ciphertext blobs only).

"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  decryptEntry,
  deriveAuthVerifier,
  deriveVaultKey,
  encryptEntry,
  labelHash,
  vaultApi,
  type VaultEntryMeta,
} from "@/lib/selena/vault-client";

const KIND_LABEL: Record<VaultEntryMeta["kind"], string> = {
  login: "تسجيل دخول",
  card: "بطاقة",
  secure_note: "ملاحظة آمنة",
  totp: "رمز تحقق",
  api_key: "مفتاح API",
};

type EntryForm = {
  kind: VaultEntryMeta["kind"];
  label: string;
  username: string;
  password: string;
  url: string;
  notes: string;
};

const EMPTY_FORM: EntryForm = {
  kind: "login",
  label: "",
  username: "",
  password: "",
  url: "",
  notes: "",
};

export function VaultView() {
  const [saltB64, setSaltB64] = useState<string | null>(null);
  const [master, setMaster] = useState("");
  const [key, setKey] = useState<CryptoKey | null>(null);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [entries, setEntries] = useState<VaultEntryMeta[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const [form, setForm] = useState<EntryForm>(EMPTY_FORM);
  const [showAdd, setShowAdd] = useState(false);
  const [exporting, setExporting] = useState(false);

  // The salt is per-user, stored server-side next to the verifier.
  // It is NOT secret; it only makes the PBKDF2 derivation unique.
  useEffect(() => {
    fetch("/api/v1/vault/salt", { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : { salt: null }))
      .then((j) => setSaltB64(j.salt ?? null))
      .catch(() => setSaltB64(null));
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await vaultApi.list();
      setEntries(res.entries);
    } catch {
      setError("تعذّر تحميل الخزنة — حاول مرة أخرى.");
    } finally {
      setLoading(false);
    }
  }, []);

  // Unlock, verify-before-set (fix-round §C4): the verifier is
  // CHECKED against the stored one before anything is stored. A wrong
  // password never unlocks and never overwrites the stored verifier;
  // only a first-time setup (server reports no verifier stored) calls
  // setVerifier, once.
  const unlock = useCallback(async () => {
    if (!saltB64 || master.length < 8) {
      setUnlockError("كلمة المرور الرئيسية 8 أحرف على الأقل.");
      return;
    }
    setUnlockError(null);
    try {
      const derived = await deriveVaultKey(master, saltB64);
      const verifier = await deriveAuthVerifier(master, saltB64);
      const check = await vaultApi.verifyVerifier(verifier);
      if (!check.ok && check.reason === "no_verifier") {
        // First-time setup only: no verifier stored yet.
        await vaultApi.setVerifier(verifier);
      } else if (!check.ok) {
        setUnlockError(
          check.reason === "locked"
            ? "تم قفل الخزنة مؤقتًا بعد محاولات خاطئة — حاول بعد 15 دقيقة."
            : "كلمة المرور الرئيسية غير صحيحة.",
        );
        return;
      }
      setKey(derived);
      setMaster("");
      await load();
    } catch {
      setUnlockError("تعذّر فتح الخزنة — تحقق من كلمة المرور.");
    }
  }, [master, saltB64, load]);

  const reveal = useCallback(
    async (entryId: string) => {
      if (!key) return;
      try {
        const { blob } = await vaultApi.getBlob(entryId);
        const plain = await decryptEntry(key, blob);
        setRevealed((prev) => ({ ...prev, [entryId]: plain }));
      } catch {
        setError("تعذّر فك تشفير هذا العنصر.");
      }
    },
    [key],
  );

  const copyRevealed = useCallback(async (entryId: string) => {
    const text = revealed[entryId];
    if (!text) return;
    await navigator.clipboard.writeText(text);
  }, [revealed]);

  const saveEntry = useCallback(async () => {
    if (!key || !form.label.trim()) return;
    try {
      const blob = await encryptEntry(
        key,
        JSON.stringify({
          label: form.label,
          username: form.username,
          password: form.password,
          url: form.url,
          notes: form.notes,
        }),
      );
      const hash = await labelHash(form.label);
      await vaultApi.create(form.kind, blob, hash);
      setForm(EMPTY_FORM);
      setShowAdd(false);
      await load();
    } catch {
      setError("تعذّر حفظ العنصر.");
    }
  }, [key, form, load]);

  const removeEntry = useCallback(
    async (entryId: string) => {
      if (!confirm("حذف هذا العنصر نهائيًا؟")) return;
      try {
        await vaultApi.remove(entryId);
        await load();
      } catch {
        setError("تعذّر حذف العنصر.");
      }
    },
    [load],
  );

  const doExport = useCallback(async () => {
    setExporting(true);
    try {
      const blob = await vaultApi.exportData();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "selena-export.zip";
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      setError("تعذّر تصدير البيانات.");
    } finally {
      setExporting(false);
    }
  }, []);

  const unlocked = key !== null;
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const e of entries ?? []) c[e.kind] = (c[e.kind] ?? 0) + 1;
    return c;
  }, [entries]);

  if (!unlocked) {
    return (
      <div className="flex flex-col gap-4 max-w-md">
        <p className="text-sm opacity-80">
          خزنتك مشفّرة على جهازك قبل أن تغادره. كلمة المرور الرئيسية لا
          تُرسَل إلى الخادم أبدًا — ولا نستطيع استعادتها إن نسيتها.
        </p>
        <label className="flex flex-col gap-1 text-sm">
          كلمة المرور الرئيسية
          <input
            type="password"
            value={master}
            onChange={(e) => setMaster(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && unlock()}
            className="rounded-xl border px-3 py-2 bg-transparent"
            autoComplete="off"
          />
        </label>
        {unlockError && <p className="text-sm text-red-500">{unlockError}</p>}
        <button
          onClick={unlock}
          className="rounded-xl px-4 py-2 bg-amber-500 text-black font-semibold"
        >
          فتح الخزنة
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3 flex-wrap">
        <button
          onClick={() => setShowAdd((v) => !v)}
          className="rounded-xl px-4 py-2 bg-amber-500 text-black font-semibold"
        >
          {showAdd ? "إلغاء" : "＋ إضافة عنصر"}
        </button>
        <button
          onClick={doExport}
          disabled={exporting}
          className="rounded-xl px-4 py-2 border"
        >
          {exporting ? "جارٍ التصدير…" : "تصدير بياناتي (ZIP)"}
        </button>
        <span className="text-sm opacity-70">
          {entries ? `${entries.length} عناصر` : ""}{" "}
          {Object.entries(counts)
            .map(([k, n]) => `${KIND_LABEL[k as VaultEntryMeta["kind"]]}: ${n}`)
            .join(" · ")}
        </span>
      </div>

      {showAdd && (
        <div className="flex flex-col gap-2 rounded-2xl border p-4 max-w-md">
          <select
            value={form.kind}
            onChange={(e) =>
              setForm({ ...form, kind: e.target.value as EntryForm["kind"] })
            }
            className="rounded-xl border px-3 py-2 bg-transparent"
          >
            {Object.entries(KIND_LABEL).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
          {(
            [
              ["label", "الاسم (مثال: Gmail)"],
              ["username", "اسم المستخدم"],
              ["password", "كلمة المرور"],
              ["url", "الرابط"],
              ["notes", "ملاحظات"],
            ] as const
          ).map(([field, label]) => (
            <input
              key={field}
              type={field === "password" ? "password" : "text"}
              placeholder={label}
              value={form[field]}
              onChange={(e) => setForm({ ...form, [field]: e.target.value })}
              className="rounded-xl border px-3 py-2 bg-transparent"
            />
          ))}
          <button
            onClick={saveEntry}
            disabled={!form.label.trim()}
            className="rounded-xl px-4 py-2 bg-amber-500 text-black font-semibold disabled:opacity-50"
          >
            حفظ مشفّرًا
          </button>
          <p className="text-xs opacity-60">
            يُشفَّر العنصر في متصفحك قبل إرساله؛ الخادم يرى نصًا مشفّرًا فقط.
          </p>
        </div>
      )}

      {loading && <p className="text-sm opacity-70">جارٍ التحميل…</p>}
      {error && <p className="text-sm text-red-500">{error}</p>}
      {entries && entries.length === 0 && (
        <p className="text-sm opacity-70">خزنتك فارغة — أضف أول عنصر.</p>
      )}
      <ul className="flex flex-col gap-3">
        {(entries ?? []).map((e) => (
          <li key={e.entry_id} className="rounded-2xl border p-4 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-3">
              <span className="font-semibold">{KIND_LABEL[e.kind]}</span>
              <span className="text-xs opacity-60">
                {new Date(e.updated_at * 1000).toLocaleDateString("ar-EG")}
              </span>
            </div>
            {revealed[e.entry_id] ? (
              <pre className="text-sm whitespace-pre-wrap break-all bg-black/5 dark:bg-white/5 rounded-xl p-3">
                {revealed[e.entry_id]}
              </pre>
            ) : (
              <p className="text-sm opacity-60">•••••••• (مشفر)</p>
            )}
            <div className="flex gap-2">
              <button
                onClick={() => reveal(e.entry_id)}
                className="rounded-lg px-3 py-1 border text-sm"
              >
                إظهار
              </button>
              {revealed[e.entry_id] && (
                <button
                  onClick={() => copyRevealed(e.entry_id)}
                  className="rounded-lg px-3 py-1 border text-sm"
                >
                  نسخ
                </button>
              )}
              <button
                onClick={() => removeEntry(e.entry_id)}
                className="rounded-lg px-3 py-1 border text-sm text-red-500"
              >
                حذف
              </button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
