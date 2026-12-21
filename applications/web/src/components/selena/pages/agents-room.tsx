// BOTS-ROOM MVP — صفحة «غرفة الوكلاء» 💬
// غرف حقيقية فقط عبر /selena/api/rooms: إنشاء من بوتاتك، مشاهدة حيّة
// (تحديث كل 5 ثوانٍ أثناء النشاط)، رسالة منك، دور بوت تلو الآخر،
// إيقاف مؤقت/استئناف/إيقاف/إلغاء. لا بيانات وهمية أبدًا.
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { PageFrame, PageSkeleton, EmptyState, ErrorBanner, RefreshBtn } from "./page-kit";

interface Bot { id: string; name: string; avatar: string }
interface RoomListItem { id: string; title: string; status: string; maxRounds: number; currentRound: number; bots: Bot[] }
interface RoomMsg { id: string; role: string; content: string; round: number; botId: string | null; botName: string | null; createdAt: string }
interface RoomDetail { id: string; title: string; status: string; maxRounds: number; currentRound: number; bots: Bot[] }
interface AutoState { running: boolean; startedAt: number | null; lastTickAt: number | null; failures: number; lastError: string | null; stoppedReason: string | null; pauseMs: number }
const AUTO_REASON_AR: Record<string, string> = { user_stopped: "أوقفه المستخدم", rounds_exhausted: "اكتملت الجولات", room_paused: "الغرفة متوقفة مؤقتًا", room_stopped: "الغرفة متوقفة", repeated_errors: "أخطاء متكررة", auth_expired: "انتهت الجلسة — أعد التشغيل", room_gone: "الغرفة غير موجودة", loop_error: "خطأ داخلي — أعد المحاولة" };
const AUTO_ERROR_AR: Record<string, string> = { room_needs_two_bots: "الغرفة تحتاج بوتين على الأقل", rounds_exhausted: "اكتملت الجولات", room_not_active: "الغرفة ليست نشطة الآن", room_paused: "الغرفة متوقفة مؤقتًا", room_stopped: "الغرفة متوقفة", room_gone: "الغرفة غير موجودة", auth_expired: "انتهت الجلسة — أعد التشغيل", billing_denied: "تعذّر الخصم — راجع رصيدك وحاول مجددًا", turn_failed: "تعذّر الدور — حاول مجددًا" };

async function api(path: string, init?: RequestInit) {
  const res = await fetch(path, { credentials: "same-origin", ...init });
  const data = await res.json().catch(() => ({}));
  // CLIENTFIX (2026-11-04) — same messageAr preference as client.ts req():
  // the tick route-gate 429 carries messageAr and no message, so without
  // this the rooms page showed a bare status number. Never surface one.
  if (!res.ok) throw new Error((data?.error?.messageAr as string) || (data?.error?.message as string) || "حصلت مشكلة — جرّب تاني");
  return data;
}

const STATUS_AR: Record<string, string> = { active: "نشطة", paused: "متوقفة مؤقتًا", stopped: "متوقفة" };

export default function AgentsRoomPage() {
  const [rooms, setRooms] = useState<RoomListItem[] | null>(null);
  const [bots, setBots] = useState<Bot[]>([]);
  const [error, setError] = useState("");
  const [title, setTitle] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [maxRounds, setMaxRounds] = useState(10);
  const [creating, setCreating] = useState(false);
  const [room, setRoom] = useState<RoomDetail | null>(null);
  const [pendingDeleteRoom, setPendingDeleteRoom] = useState<RoomDetail | null>(null);
  const [messages, setMessages] = useState<RoomMsg[]>([]);
  const [auto, setAuto] = useState<AutoState | null>(null);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const roomRef = useRef<RoomDetail | null>(null);
  roomRef.current = room;

  const loadRooms = useCallback(async () => {
    try {
      setError("");
      const [r, b] = await Promise.all([api("/selena/api/rooms"), api("/selena/api/bots")]);
      setRooms(r.rooms ?? []);
      setBots((b.bots ?? []).map((x: Bot & { persona: string }) => ({ id: x.id, name: x.name, avatar: x.avatar })));
    } catch (e) { setError(String((e as Error).message ?? e)); }
  }, []);

  const loadDetail = useCallback(async (roomId: string) => {
    try {
      const data = await api(`/selena/api/rooms/${roomId}`);
      setRoom(data.room);
      setMessages(data.messages ?? []);
    } catch (e) { setError(String((e as Error).message ?? e)); }
  }, []);

  // TEAMROOMS-2 — حالة التشغيل التلقائي (ذاكرة الخادم فقط: بعد إعادة
  // تشغيل الخادم تعود الغرف التلقائية متوقفة — آمن، ويعيد المستخدم
  // التشغيل يدويًا).
  const loadAuto = useCallback(async (roomId: string) => {
    try {
      const data = await api(`/selena/api/rooms/${roomId}/auto`);
      setAuto(data.auto ?? null);
    } catch { setAuto(null); }
  }, []);

  const setAutoRunning = async (on: boolean) => {
    if (!room || busy) return;
    setBusy(true);
    try {
      if (on) {
        await api(`/selena/api/rooms/${room.id}/auto`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ pauseMs: 3000 }),
        });
      } else {
        await api(`/selena/api/rooms/${room.id}/auto/stop`, { method: "POST" });
      }
      await loadAuto(room.id);
      await loadDetail(room.id);
    } catch (e) { setError(String((e as Error).message ?? e)); }
    finally { setBusy(false); }
  };

  useEffect(() => { void loadRooms(); }, [loadRooms]);

  useEffect(() => {
    if (!room || room.status !== "active") return;
    const t = setInterval(() => { const r = roomRef.current; if (r) { void loadDetail(r.id); void loadAuto(r.id); } }, 5000);
    return () => clearInterval(t);
  }, [room?.id, room?.status, loadDetail, loadAuto]);

  const create = async () => {
    if (picked.length < 2) return;
    setCreating(true);
    try {
      const data = await api("/selena/api/rooms", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: title.trim() || "غرفة وكلاء", botIds: picked, maxRounds }),
      });
      setTitle(""); setPicked([]);
      await loadRooms();
      await loadDetail(data.room.id);
    } catch (e) { setError(String((e as Error).message ?? e)); }
    finally { setCreating(false); }
  };

  const act = async (action: string, body?: unknown) => {
    if (!room || busy) return;
    setBusy(true);
    try {
      await api(`/selena/api/rooms/${room.id}/${action}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      });
      await loadDetail(room.id);
      await loadRooms();
      await loadAuto(room.id);
    } catch (e) { setError(String((e as Error).message ?? e)); }
    finally { setBusy(false); }
  };

  // Room delete: in-app confirmation card (same reason as bots.tsx —
  // no window.confirm, so the action can only resolve by a real click).
  const removeRoom = (r: RoomDetail) => { setPendingDeleteRoom(r); };

  const confirmRemoveRoom = async () => {
    const r = pendingDeleteRoom;
    if (!r) return;
    setPendingDeleteRoom(null);
    try {
      await api(`/selena/api/rooms/${r.id}`, { method: "DELETE" });
      // تحديث ذاتي بعد الحذف: إزالة متفائلة من القائمة فور نجاح الحذف
      // ثم إعادة جلب — لا حاجة لزر التحديث ولا لإعادة تحميل الصفحة.
      setRooms((prev) => (prev ?? []).filter((x) => x.id !== r.id));
      if (room?.id === r.id) { setRoom(null); setMessages([]); setAuto(null); }
      await loadRooms();
    } catch (e) { setError(String((e as Error).message ?? e)); }
  };

  const send = async () => {
    if (!input.trim()) return;
    const text = input;
    setInput("");
    await act("message", { message: text });
  };

  if (rooms === null && !error) return <PageFrame title="غرفة الوكلاء" icon="💬" subtitle="بوتاتك تتحاور مع بعضها وأنت تشاهد وتشارك"><PageSkeleton rows={5} /></PageFrame>;

  return (
    <PageFrame
      title="غرفة الوكلاء"
      icon="💬"
      subtitle="غرفة يديرها سيلينا (بدون الاعتماد على غرف هيرمس المقفلة للمستخدم العادي) — أدوار متناوبة بحد أقصى للجولات"
      actions={<RefreshBtn onClick={() => { void loadRooms(); if (room) void loadDetail(room.id); }} loading={false} />}
    >
      <div className="flex flex-col gap-4">
        {error ? <ErrorBanner error={error} onRetry={loadRooms} /> : null}
        <section className="rounded-2xl border border-sl-line p-4">
          <h2 className="text-sm font-extrabold text-sl-ink">غرفة جديدة</h2>
          <div className="mt-3 flex flex-col gap-2">
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="عنوان الغرفة"
              className="rounded-xl border border-sl-line bg-black/20 px-3 py-2 text-sm text-sl-ink outline-none" />
            <p className="text-xs font-bold text-sl-ink">اختر بوتين على الأقل — مطلوب <span className="font-normal text-sl-dim">(زر «إنشاء الغرفة» يبقى معطلًا حتى تختار بوتين أو أكثر)</span></p>
            <div className="flex flex-wrap gap-2">
              {bots.map((b) => (
                <button key={b.id} type="button"
                  onClick={() => setPicked((p) => p.includes(b.id) ? p.filter((x) => x !== b.id) : [...p, b.id])}
                  className={`rounded-full border px-3 py-1.5 text-xs font-bold ${picked.includes(b.id) ? "border-violet-400 bg-violet-400/20 text-sl-ink" : "border-sl-line text-sl-dim"}`}>
                  {b.avatar} {b.name}
                </button>
              ))}
              {bots.length === 0 ? <p className="text-xs text-sl-dim">أنشئ بوتين على الأقل من صفحة «بوتاتي» أولًا.</p> : null}
            </div>
            <div className="flex items-center gap-2">
              <label className="text-xs text-sl-dim">أقصى جولات:</label>
              <input type="number" min={1} max={20} value={maxRounds} onChange={(e) => setMaxRounds(Number(e.target.value) || 10)}
                className="w-20 rounded-xl border border-sl-line bg-black/20 px-3 py-2 text-sm text-sl-ink outline-none" />
              <button type="button" onClick={create} disabled={creating || picked.length < 2}
                className="mr-auto rounded-full bg-violet-500 px-4 py-2 text-sm font-bold text-white disabled:opacity-40">إنشاء الغرفة</button>
            </div>
          </div>
        </section>
        <div className="grid gap-2">
          {(rooms ?? []).map((r) => (
            <button key={r.id} type="button" onClick={() => { void loadDetail(r.id); void loadAuto(r.id); }}
              className={`rounded-2xl border p-3 text-right ${room?.id === r.id ? "border-violet-400/60 bg-violet-400/5" : "border-sl-line"}`}>
              <span className="text-sm font-extrabold text-sl-ink">{r.title}</span>
              <span className="mr-2 text-xs text-sl-dim">({STATUS_AR[r.status] ?? r.status} · جولة {r.currentRound}/{r.maxRounds})</span>
              <span className="block text-xs text-sl-dim">{r.bots.map((b) => `${b.avatar} ${b.name}`).join(" · ")}</span>
            </button>
          ))}
          {rooms && rooms.length === 0 ? <EmptyState text="لا غرف بعد — أنشئ غرفة من بوتاتك فوق." icon="💬" /> : null}
        </div>
        {room ? (
          <section className="rounded-2xl border border-sl-line p-4">
            <h2 className="text-sm font-extrabold text-sl-ink">{room.title} — {STATUS_AR[room.status] ?? room.status} (جولة {room.currentRound}/{room.maxRounds})</h2>
            {auto?.running ? (
              <p className="mt-1 text-xs font-bold text-emerald-300">🔄 التشغيل التلقائي شغّال — البوتات تتحاور وحدها بلا ضغطات (فاصل 3 ثوانٍ بين الأدوار، وبحد أقصى {room.maxRounds} جولات).</p>
            ) : auto?.stoppedReason && auto.stoppedReason !== "user_stopped" ? (
              <p className="mt-1 text-xs text-amber-200">توقف التشغيل التلقائي: {AUTO_REASON_AR[auto.stoppedReason] ?? auto.stoppedReason}{auto.lastError ? " — " + (AUTO_ERROR_AR[auto.lastError] ?? "حدث خطأ — راجع الغرفة وحاول مجددًا") : ""}</p>
            ) : null}
            {pendingDeleteRoom && pendingDeleteRoom.id === room.id ? (
              <section className="mt-3 rounded-2xl border border-red-400/40 p-4">
                <p className="text-sm font-extrabold text-sl-ink">حذف الغرفة «{room.title}» نهائيًا؟</p>
                <p className="mt-1 text-xs leading-5 text-sl-dim">سيُحذف سجل الغرفة ومشاركاتها، ولا يمكن التراجع. البوتات نفسها لن تُحذف.</p>
                <div className="mt-3 flex gap-2">
                  <button type="button" onClick={() => void confirmRemoveRoom()}
                    className="rounded-full bg-red-500 px-4 py-2 text-sm font-bold text-white">حذف نهائي</button>
                  <button type="button" onClick={() => setPendingDeleteRoom(null)}
                    className="rounded-full border border-sl-line px-4 py-2 text-sm font-bold">إلغاء</button>
                </div>
              </section>
            ) : null}
            <div className="mt-3 flex max-h-[28rem] flex-col gap-2 overflow-y-auto">
              {messages.length === 0 ? <p className="text-xs text-sl-dim">الغرفة فارغة — اضغط «دور البوت التالي» ليبدأ الحوار.</p> : null}
              {messages.map((m) => (
                <div key={m.id} className={`max-w-[90%] rounded-2xl px-3 py-2 text-sm leading-6 ${m.role === "user" ? "self-start bg-violet-500/20" : m.role === "system" ? "self-center bg-amber-400/10 text-amber-200 text-xs" : "self-end bg-white/5"}`}>
                  {m.role === "bot" ? <span className="mb-0.5 block text-[11px] font-bold text-violet-300">{m.botName ?? "بوت"}</span> : null}
                  {m.content}
                </div>
              ))}
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" onClick={() => void act("tick")} disabled={busy || room.status !== "active" || auto?.running}
                className="rounded-full bg-violet-500 px-4 py-2 text-sm font-bold text-white disabled:opacity-40">{busy ? "جارٍ…" : "دور البوت التالي"}</button>
              {auto?.running ? (
                <button type="button" onClick={() => void setAutoRunning(false)} disabled={busy}
                  className="rounded-full bg-emerald-500 px-4 py-2 text-sm font-bold text-white disabled:opacity-40">إيقاف التلقائي</button>
              ) : (
                <button type="button" onClick={() => void setAutoRunning(true)} disabled={busy || room.status !== "active"}
                  className="rounded-full border border-emerald-400/40 px-4 py-2 text-sm font-bold text-emerald-300 disabled:opacity-40">تشغيل تلقائي</button>
              )}
              {room.status === "active"
                ? <button type="button" onClick={() => void act("pause")} disabled={busy} className="rounded-full border border-sl-line px-4 py-2 text-sm font-bold">إيقاف مؤقت</button>
                : room.status === "paused"
                  ? <button type="button" onClick={() => void act("resume")} disabled={busy} className="rounded-full border border-sl-line px-4 py-2 text-sm font-bold">استئناف</button>
                  : null}
              <button type="button" onClick={() => void act("cancel")} disabled={busy} className="rounded-full border border-sl-line px-4 py-2 text-sm font-bold">إلغاء الدور الحالي</button>
              <button type="button" onClick={() => void act("stop")} disabled={busy || room.status === "stopped"} className="rounded-full border border-red-400/40 px-4 py-2 text-sm font-bold text-red-300">إيقاف الغرفة</button>
              <button type="button" onClick={() => removeRoom(room)} disabled={busy} className="rounded-full border border-red-400/40 px-4 py-2 text-sm font-bold text-red-300">حذف الغرفة</button>
            </div>
            <div className="mt-3 flex gap-2">
              <input value={input} onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") void send(); }}
                placeholder="اكتب رسالتك إلى الغرفة…" className="flex-1 rounded-xl border border-sl-line bg-black/20 px-3 py-2 text-sm text-sl-ink outline-none" />
              <button type="button" onClick={send} disabled={busy || !input.trim() || room.status === "stopped"}
                className="rounded-full bg-violet-500 px-4 py-2 text-sm font-bold text-white disabled:opacity-40">إرسال للغرفة</button>
            </div>
          </section>
        ) : null}
      </div>
    </PageFrame>
  );
}
