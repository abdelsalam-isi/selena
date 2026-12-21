// V23 (أمر المالك 2026-10-04): تدوير ذكي على كل مفاتيح OpenRouter + الموديلات
// المجانية بس للباقات المجانية.
//
// القواعد:
//  1) المفاتيح بتتقري من OPENROUTER_API_KEYS (فاصلة/سطر/مسافة) مع رجوع
//     لـ OPENROUTER_API_KEY — مفتاح واحد أو عشرين بنفس الكود.
//  2) الباقات المجانية بتسحب بس من freeModels() (تكلفة صفر).
//  3) التدوير: round-robin لكل طلب + تخطي المفتاح اللي رجّع 429/401/5xx
//     (cooldown مؤقت) عشان مفتاح واحد ميثقلش الدور كله.
//
// أمن: المفاتيح مش بتتطبع ولا بتترجع؛ اللوج بيستخدم بصمة غير قابلة للعكس.

let _cursor = 0;
const _cooldown = new Map<string, number>();
const COOLDOWN_MS = 45_000;

function _split(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(/[,\s\n]+/)
    .map((k) => k.trim())
    .filter((k) => k.length > 8);
}

function _fp(key: string): string {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) | 0;
  return `k${Math.abs(h).toString(36)}`;
}

export function allKeys(): string[] {
  const multi = _split(process.env.OPENROUTER_API_KEYS);
  if (multi.length) return Array.from(new Set(multi));
  return Array.from(new Set(_split(process.env.OPENROUTER_API_KEY)));
}

export function keyCount(): number {
  return allKeys().length;
}

/** المفتاح التالي المتاح (round-robin + تخطي اللي في cooldown) */
export function nextKey(exclude?: Set<string>): string | null {
  const keys = allKeys();
  if (!keys.length) return null;
  const now = Date.now();
  for (let i = 0; i < keys.length; i++) {
    const k = keys[(_cursor + i) % keys.length];
    if (exclude?.has(k)) continue;
    const until = _cooldown.get(_fp(k)) ?? 0;
    if (until > now) continue;
    _cursor = (_cursor + i + 1) % keys.length;
    return k;
  }
  return keys.find((k) => !exclude?.has(k)) ?? keys[0];
}

export function coolDown(key: string): void {
  _cooldown.set(_fp(key), Date.now() + COOLDOWN_MS);
}

export function markHealthy(key: string): void {
  _cooldown.delete(_fp(key));
}

export function keyLabel(key: string): string {
  return `${_fp(key)}…${key.slice(-4)}`;
}

// ── الموديلات المجانية (تكلفة صفر) للباقات المجانية ────────────────
const FREE_DEFAULT =
  "";

export function freeModels(): string[] {
  const raw = process.env.OPENROUTER_FREE_MODELS || FREE_DEFAULT;
  return raw
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);
}

let _freeCursor = 0;

/** تدوير الموديلات المجانية — كل طلب بياخد اللي بعده */
export function nextFreeModel(): string | null {
  const list = freeModels();
  if (!list.length) return null;
  const m = list[_freeCursor % list.length];
  _freeCursor = (_freeCursor + 1) % list.length;
  return m;
}

export function isFreeModel(id: string): boolean {
  return /:free$/i.test(id) || freeModels().includes(id);
}
