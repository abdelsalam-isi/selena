// BOTS-ROOM MVP — صفحة «بوتاتي» 🤖
// بوتات حقيقية فقط: إنشاء/قائمة/محادثة/حذف عبر /selena/api/bots.
// لا بيانات وهمية: أي فشل يظهر كخطأ صادق مع إعادة محاولة.
"use client";

import { useCallback, useEffect, useState } from "react";
import { PageFrame, PageSkeleton, EmptyState, ErrorBanner, RefreshBtn } from "./page-kit";

interface Bot { id: string; name: string; persona: string; avatar: string; createdAt: string }
interface ChatMsg { id: string; role: string; content: string; status: string | null; createdAt: string }

const AVATARS = ["🤖", "🦾", "✨", "🌟", "🧠", "💡"];

async function api(path: string, init?: RequestInit) {
  const res = await fetch(path, { credentials: "same-origin", ...init });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data?.error?.message as string) || `خطأ ${res.status}`);
  return data;
}

export default function BotsPage() {
  const [bots, setBots] = useState<Bot[] | null>(null);
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [persona, setPersona] = useState("");
  const [avatar, setAvatar] = useState("🤖");
  const [creating, setCreating] = useState(false);
  const [selected, setSelected] = useState<Bot | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Bot | null>(null);
  const [history, setHistory] = useState<ChatMsg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setError("");
      const data = await api("/selena/api/bots");
      setBots(data.bots ?? []);
    } catch (e) {
      setError(String((e as Error).message ?? e));
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const loadHistory = useCallback(async (botId: string) => {
    try {
      const data = await api(`/selena/api/bots/${botId}/chat`);
      setHistory(data.messages ?? []);
    } catch { setHistory([]); }
  }, []);

  const create = async () => {
    if (!name.trim() || !persona.trim()) return;
    setCreating(true);
    try {
      const data = await api("/selena/api/bots", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, persona, avatar }),
      });
      setName(""); setPersona("");
      await load();
      setSelected(data.bot);
      setHistory([]);
    } catch (e) { setError(String((e as Error).message ?? e)); }
    finally { setCreating(false); }
  };

  // Delete confirmation is an in-app card, NOT window.confirm: a native
  // dialog returns early (no request, no error) whenever it is dismissed
  // or suppressed, which is exactly the reported "press delete, nothing
  // happens" symptom. The card below can only resolve by a real click.
  const remove = (bot: Bot) => { setPendingDelete(bot); };

  const confirmRemove = async () => {
    const bot = pendingDelete;
    if (!bot) return;
    setPendingDelete(null);
    try {
      await api(`/selena/api/bots/${bot.id}`, { method: "DELETE" });
      // تحديث ذاتي بعد الحذف: إزالة متفائلة من القائمة فور نجاح الحذف
      // ثم إعادة جلب — لا حاجة لزر التحديث ولا لإعادة تحميل الصفحة.
      setBots((prev) => (prev ?? []).filter((x) => x.id !== bot.id));
      if (selected?.id === bot.id) { setSelected(null); setHistory([]); }
      await load();
    } catch (e) { setError(String((e as Error).message ?? e)); }
  };

  const send = async () => {
    if (!selected || !input.trim() || busy) return;
    const text = input;
    setInput("");
    setBusy(true);
    try {
      const data = await api(`/selena/api/bots/${selected.id}/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: text }),
      });
      if (data.status !== "done") setError(`الدور انتهى بالحالة: ${data.status}${data.error ? ` — ${data.error}` : ""}`);
      await loadHistory(selected.id);
    } catch (e) { setError(String((e as Error).message ?? e)); }
    finally { setBusy(false); }
  };

  if (bots === null && !error) return <PageFrame title="بوتاتي" icon="🤖" subtitle="بوتاتك المخصصة — لكل بوت شخصيته ومحادثته"><PageSkeleton rows={5} /></PageFrame>;

  return (
    <PageFrame
      title="بوتاتي"
      icon="🤖"
      subtitle="أنشئ بوتًا بشخصيتك الخاصة وتحدّث معه — البوت يخصّك وحدك ولا يراه غيرك"
      actions={<RefreshBtn onClick={load} loading={false} />}
    >
      <div className="flex flex-col gap-4">
        {error ? <ErrorBanner error={error} onRetry={load} /> : null}
        {pendingDelete ? (
          <section className="rounded-2xl border border-red-400/40 p-4">
            <p className="text-sm font-extrabold text-sl-ink">حذف البوت «{pendingDelete.name}» نهائيًا؟</p>
            <p className="mt-1 text-xs leading-5 text-sl-dim">لا يمكن التراجع عن الحذف.</p>
            <div className="mt-3 flex gap-2">
              <button type="button" onClick={() => void confirmRemove()}
                className="rounded-full bg-red-500 px-4 py-2 text-sm font-bold text-white">حذف نهائي</button>
              <button type="button" onClick={() => setPendingDelete(null)}
                className="rounded-full border border-sl-line px-4 py-2 text-sm font-bold">إلغاء</button>
            </div>
          </section>
        ) : null}
        <section className="rounded-2xl border border-sl-line p-4">
          <h2 className="text-sm font-extrabold text-sl-ink">بوت جديد</h2>
          <p className="mt-1 text-xs leading-5 text-sl-dim">
            البوت يعمل داخل نطاقك فقط: يحادثك أنت، ولا يراسل مستخدمين آخرين ولا ينفق ولا يمسّ بيانات غيرك —
            ومشاركة البوتات مع آخرين غير متاحة بعد (تحتاج طابور موافقة).
          </p>
          <p className="mt-1 text-xs leading-5 text-sl-dim">
            ملحوظة: بوتات الصفحة دي بوتات دردشة داخل سيلينا (اسم + شخصية + شكل) — مش البوتات الكاملة
            المستقلة (باسمها وذاكرتها وأدواتها). أداة إنشاء البوتات الكاملة موجودة ومفعّلة، لكن نجاح
            تشغيلها في التطبيق نفسه غير مثبت مباشرة، وبوتاتها مشتركة على الجهاز مش لكل مستخدم —
            فإنشاء بوت كامل من هنا مش متاح بانتظار إتاحة منفصلة لكل مستخدم.
          </p>
          <div className="mt-3 flex flex-col gap-2">
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="اسم البوت (مثال: مساعد المذاكرة)"
              className="rounded-xl border border-sl-line bg-black/20 px-3 py-2 text-sm text-sl-ink outline-none" />
            <label className="text-xs font-bold text-sl-ink">شخصية البوت — مطلوب <span className="font-normal text-sl-dim">(زر «إنشاء البوت» يبقى معطلًا حتى تُدخل الشخصية — الاسم وحده لا يكفي)</span></label>
            <textarea value={persona} onChange={(e) => setPersona(e.target.value)} placeholder="شخصية البوت وتعليماته (مطلوب — مثال: اشرح ببساطة وباللهجة المصرية، واسألني سؤالًا بعد كل شرح)"
              rows={3} className="rounded-xl border border-sl-line bg-black/20 px-3 py-2 text-sm text-sl-ink outline-none" />
            <div className="flex items-center gap-2">
              <span className="text-xs text-sl-dim">الشكل:</span>
              {AVATARS.map((a) => (
                <button key={a} type="button" onClick={() => setAvatar(a)}
                  className={`flex h-9 w-9 items-center justify-center rounded-full border text-lg ${avatar === a ? "border-violet-400 bg-violet-400/20" : "border-sl-line"}`}>{a}</button>
              ))}
              <button type="button" onClick={create} disabled={creating || !name.trim() || !persona.trim()}
                className="mr-auto rounded-full bg-violet-500 px-4 py-2 text-sm font-bold text-white disabled:opacity-40">إنشاء البوت</button>
            </div>
          </div>
        </section>
        {bots && bots.length === 0 ? <EmptyState text="لسه ماعندكش بوتات — أنشئ أول بوت من النموذج فوق." icon="🤖" /> : null}
        <div className="grid gap-2">
          {(bots ?? []).map((b) => (
            <div key={b.id} className={`rounded-2xl border p-3 ${selected?.id === b.id ? "border-violet-400/60 bg-violet-400/5" : "border-sl-line"}`}>
              <div className="flex items-center gap-2">
                <span className="text-xl">{b.avatar}</span>
                <button type="button" className="flex-1 text-right text-sm font-extrabold text-sl-ink"
                  onClick={() => { setSelected(b); void loadHistory(b.id); }}>{b.name}</button>
                <button type="button" onClick={() => remove(b)} className="rounded-full border border-red-400/40 px-3 py-1 text-xs font-bold text-red-300">حذف</button>
              </div>
              <p className="mt-1 line-clamp-2 text-xs leading-5 text-sl-dim">{b.persona}</p>
            </div>
          ))}
        </div>
        {selected ? (
          <section className="rounded-2xl border border-sl-line p-4">
            <h2 className="text-sm font-extrabold text-sl-ink">محادثة مع {selected.avatar} {selected.name}</h2>
            <div className="mt-3 flex max-h-96 flex-col gap-2 overflow-y-auto">
              {history.length === 0 ? <p className="text-xs text-sl-dim">لا رسائل بعد — ابعت أول رسالة.</p> : null}
              {history.map((m) => (
                <div key={m.id} className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm leading-6 ${m.role === "user" ? "self-start bg-violet-500/20 text-sl-ink" : "self-end bg-white/5 text-sl-ink"}`}>
                  {m.content || (m.status === "streaming" ? "…" : "")}
                </div>
              ))}
            </div>
            <div className="mt-3 flex gap-2">
              <input value={input} onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") void send(); }}
                placeholder="اكتب رسالتك للبوت…" className="flex-1 rounded-xl border border-sl-line bg-black/20 px-3 py-2 text-sm text-sl-ink outline-none" />
              <button type="button" onClick={send} disabled={busy || !input.trim()}
                className="rounded-full bg-violet-500 px-4 py-2 text-sm font-bold text-white disabled:opacity-40">{busy ? "البوت بيفكّر…" : "إرسال"}</button>
            </div>
            <p className="mt-2 text-[11px] leading-4 text-sl-dim">شخصية البوت تُرسل مع أول دور في جلسته؛ الأدوار التالية تعتمد على تاريخ الجلسة نفسها.</p>
          </section>
        ) : null}
      </div>
    </PageFrame>
  );
}
