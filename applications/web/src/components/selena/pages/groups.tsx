// ═══════════════════════════════════════════════════════════════════
// صفحة «الغرف الجماعية» 👥 — ADMIN/DEVELOPER-ONLY (LAST100-FIX-1
// 2026-10-31): عقد هيرمس يرفض groups.list للمستخدم العادي
// (guard_rpc allowlist — تحقق حي: user → 400 method not allowed)،
// فالصفحة مسجلة group:"admin" في الكتالوج ولا تُعرض للمستخدم العادي
// أصلًا (سايدبار + حارس registry). الحارس هنا دفاع ثانٍ: أي وصول
// مباشر للكومبوننت بغير دور أدمن يعرض حالة العقد بصدق ولا ينادي
// الـRPC أبدًا — لا قوائم مخترعة ولا خطأ مزيّف.
// TEAMROOMS-2: الصفحة الآن وحدة تحكم كاملة للغرف المستضافة على بوابة
// هيرمس (groups.*): قائمة + إنشاء + حالة + سجل + إرسال + إيقاف +
// حل — عبر نفس نمط groups.list (تمرير WS في الإنتاج، معاينة صادقة
// خارجها). ملاحظة التسمية: لا توجد صفحة باسم «الفريق الجماعي» في
// الشجرة أصلًا (0 نتائج بحث) — هذه صفحة «الغرف الجماعية» هي سطح
// الإدارة الوحيد المطابق، فإن قصد المالك صفحة أخرى فهي غير موجودة.
// لا بيانات وهمية: التحميل/الخطأ/الفراغ/المعاينة كلها حالات صادقة.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useEffect, useState } from "react";
import { selenaApi } from "@/lib/selena/client";
import { useSelena } from "@/lib/selena/store";
import { PageFrame, PageSkeleton, EmptyState, ErrorBanner, RefreshBtn } from "./page-kit";

interface GroupRow {
  id: string;
  name: string;
  members?: number;
  memberNames?: string;
  description?: string;
}

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
}

function rowFrom(g: unknown, i: number): GroupRow {
  const r = asRecord(g);
  const members = Array.isArray(r.members)
    ? r.members.length
    : Array.isArray(r.agents)
      ? r.agents.length
      : typeof r.member_count === "number"
        ? r.member_count
        : undefined;
  const memberNames = Array.isArray(r.members)
    ? r.members
        .map((m) => {
          const mm = asRecord(m);
          return typeof mm.handle === "string" && mm.handle
            ? mm.handle
            : typeof mm.profile === "string"
              ? mm.profile
              : typeof mm.member_id === "string"
                ? mm.member_id
                : null;
        })
        .filter((x): x is string => !!x)
        .join(" · ")
    : undefined;
  return {
    // TEAMROOMS-2 P0 — عقد هيرمس الحقيقي يعيد {rooms: [...]} وكل صف
    // يحمل room_id لا id: القارئ القديم كان يتجاهل rooms تمامًا فكانت
    // الصفحة تعرض الفراغ دائمًا رغم وجود غرف حقيقية (مثبت حيًا).
    id:
      typeof r.room_id === "string"
        ? r.room_id
        : typeof r.id === "string"
          ? r.id
          : typeof r.group_id === "string"
            ? r.group_id
            : `group-${i}`,
    name:
      typeof r.name === "string" && r.name
        ? r.name
        : typeof r.title === "string" && r.title
          ? r.title
          : typeof r.labelAr === "string" && r.labelAr
            ? r.labelAr
            : `غرفة ${i + 1}`,
    members,
    memberNames: memberNames || undefined,
    description: typeof r.description === "string" ? r.description : undefined,
  };
}

function normalizeGroups(raw: unknown): { groups: GroupRow[]; preview: boolean; noteAr?: string } {
  if (raw && typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    if (obj.preview === true) {
      return { groups: [], preview: true, noteAr: typeof obj.noteAr === "string" ? obj.noteAr : undefined };
    }
    const list = Array.isArray(obj.rooms)
      ? obj.rooms
      : Array.isArray(obj.groups)
        ? obj.groups
        : Array.isArray(obj.items)
          ? obj.items
          : Array.isArray(obj.data)
            ? obj.data
            : null;
    if (list) {
      return { groups: list.map((g, i) => rowFrom(g, i)), preview: false };
    }
  }
  if (Array.isArray(raw)) {
    return { groups: raw.map((g, i) => rowFrom(g, i)), preview: false };
  }
  return { groups: [], preview: false };
}

interface LogEvent {
  seq?: number;
  kind?: string;
  actor?: unknown;
  payload?: Record<string, unknown>;
}

function eventText(ev: LogEvent): string {
  const p = ev.payload ?? {};
  if (typeof p.text === "string" && p.text) return p.text;
  if (typeof p.message === "string" && p.message) return p.message;
  // بلا نص واضح لا نعرض بنية داخلية خام — يظهر السطر باسم المرسل فقط.
  return "";
}

function activityLine(a: unknown): string | null {
  const r = asRecord(a);
  const id = typeof r.member_id === "string" && r.member_id
    ? r.member_id
    : typeof r.handle === "string" && r.handle
      ? r.handle
      : null;
  if (!id) return null;
  const st = typeof r.status === "string" ? r.status : "";
  const stAr = st === "running" ? "شغّال دلوقتي" : st === "queued" ? "في الانتظار" : st;
  const round = typeof r.round_index === "number" ? " · الجولة " + (r.round_index + 1) : "";
  return id + ": " + stAr + round;
}

function eventWho(ev: LogEvent): string {
  const a = asRecord(ev.actor);
  if (typeof a.handle === "string" && a.handle) return a.handle;
  if (typeof a.member_id === "string" && a.member_id) return a.member_id;
  if (typeof a.profile === "string" && a.profile) return a.profile;
  // أسماء المرسلين فقط — لا معرّفات داخلية ولا أنواع أحداث خام.
  if (typeof a.kind === "string" && a.kind === "user") return "مستخدم";
  return "حدث";
}

export default function GroupsPage() {
  // حارس العقد داخل الصفحة نفسها (دفاع ثانٍ بعد حارس registry):
  // دور غير أدمن/سوبر أدمن = لا نداء RPC أصلًا، لأن هيرمس سيرفضه
  // حتمًا — والبطاقة الصادقة أدناه توضح ذلك بدل خطأ مضلّل.
  const role = useSelena((s) => s.user?.role);
  const isAdmin = role === "admin" || role === "superadmin";
  const [groups, setGroups] = useState<GroupRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [previewNote, setPreviewNote] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<Record<string, unknown> | null>(null);
  const [roomContext, setRoomContext] = useState<Record<string, unknown> | null>(null);
  const [driverStatus, setDriverStatus] = useState<Record<string, unknown> | null>(null);
  const [purposeInput, setPurposeInput] = useState("");
  const [notesInput, setNotesInput] = useState("");
  const [events, setEvents] = useState<LogEvent[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [sendInput, setSendInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [pendingDisband, setPendingDisband] = useState<string | null>(null);

  const [newRoomId, setNewRoomId] = useState("");
  const [newName, setNewName] = useState("");
  const [memberProfiles, setMemberProfiles] = useState<string[]>(["", ""]);
  const [memberHandles, setMemberHandles] = useState<string[]>(["", ""]);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    if (!isAdmin) return;
    setLoading(true);
    setError(null);
    setPreviewNote(null);
    try {
      const res = await selenaApi.rpc("groups.list", {});
      const { groups: rows, preview, noteAr } = normalizeGroups(res);
      setGroups(rows);
      if (preview) setPreviewNote(noteAr ?? "الغرف الجماعية متاحة في التطبيق الأساسي فقط.");
    } catch (err) {
      setError((err as Error).message ?? "فشل تحميل الغرف الجماعية");
    } finally {
      setLoading(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadDetail = useCallback(async (roomId: string) => {
    setDetailLoading(true);
    setDetailError(null);
    try {
      const [st, lg] = await Promise.all([
        selenaApi.rpc("groups.state", { room_id: roomId }),
        selenaApi.rpc("groups.log", { room_id: roomId, limit: 100 }),
      ]);
      if (asRecord(st).preview === true || asRecord(lg).preview === true) {
        setDetailError("الغرف المستضافة متاحة في التطبيق الأساسي فقط.");
        setDetail(null);
        setRoomContext(null);
        setDriverStatus(null);
        setEvents([]);
        return;
      }
      setDetail(asRecord(asRecord(st).room));
      const ctx = asRecord(asRecord(st).context);
      setRoomContext(ctx);
      setDriverStatus(asRecord(asRecord(st).driver_status));
      setPurposeInput(typeof ctx.purpose === "string" ? ctx.purpose : "");
      setNotesInput(typeof ctx.notes === "string" ? ctx.notes : "");
      const evs = asRecord(lg).events;
      setEvents(Array.isArray(evs) ? (evs as LogEvent[]) : []);
    } catch (err) {
      setDetailError((err as Error).message ?? "فشل تحميل تفاصيل الغرفة");
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const openRoom = (id: string) => {
    setSelectedId(id);
    setPendingDisband(null);
    void loadDetail(id);
  };

  const send = async () => {
    if (!selectedId || !sendInput.trim() || busy) return;
    const text = sendInput.trim();
    const eventId = "selena-" + Date.now() + "-" + Math.random().toString(36).slice(2, 10);
    setBusy(true);
    setDetailError(null);
    try {
      const res = await selenaApi.rpc("groups.send", { room_id: selectedId, text, event_id: eventId, thread_id: "main" });
      if (asRecord(res).preview === true) {
        setDetailError("إرسال رسائل الغرف المستضافة متاح في التطبيق الأساسي فقط.");
        return;
      }
      setSendInput("");
      await loadDetail(selectedId);
    } catch (err) {
      setDetailError((err as Error).message ?? "فشل إرسال الرسالة");
    } finally {
      setBusy(false);
    }
  };

  const stopWork = async () => {
    if (!selectedId || busy) return;
    setBusy(true);
    setDetailError(null);
    try {
      const res = await selenaApi.rpc("groups.stop", { room_id: selectedId });
      if (asRecord(res).preview === true) {
        setDetailError("إيقاف عمل الغرف المستضافة متاح في التطبيق الأساسي فقط.");
        return;
      }
      await loadDetail(selectedId);
    } catch (err) {
      setDetailError((err as Error).message ?? "فشل إيقاف عمل الغرفة");
    } finally {
      setBusy(false);
    }
  };

  const saveContext = async () => {
    if (!selectedId || busy) return;
    setBusy(true);
    setDetailError(null);
    try {
      const res = await selenaApi.rpc("groups.context", { room_id: selectedId, purpose: purposeInput, notes: notesInput });
      if (asRecord(res).preview === true) {
        setDetailError("هدف وملاحظات الغرف المستضافة متاحة في التطبيق الأساسي فقط.");
        return;
      }
      await loadDetail(selectedId);
    } catch (err) {
      setDetailError((err as Error).message ?? "فشل تثبيت هدف الغرفة");
    } finally {
      setBusy(false);
    }
  };

  const confirmDisband = async () => {
    if (!selectedId) return;
    const id = selectedId;
    setPendingDisband(null);
    setBusy(true);
    setDetailError(null);
    try {
      const res = await selenaApi.rpc("groups.disband", { room_id: id });
      if (asRecord(res).preview === true) {
        setDetailError("حل الغرف المستضافة متاح في التطبيق الأساسي فقط.");
        return;
      }
      // TEAMROOMS-2 — تحديث ذاتي بعد الحذف: إزالة متفائلة من القائمة
      // فور نجاح الحذف ثم إعادة جلب — لا حاجة لزر التحديث ولا لإعادة
      // تحميل الصفحة ليختفي العنصر المحذوف.
      setGroups((prev) => prev.filter((g) => g.id !== id));
      if (selectedId === id) {
        setSelectedId(null);
        setDetail(null);
        setEvents([]);
      }
      await load();
    } catch (err) {
      setDetailError((err as Error).message ?? "فشل حل الغرفة");
    } finally {
      setBusy(false);
    }
  };

  const create = async () => {
    const profiles = memberProfiles.map((p) => p.trim()).filter(Boolean);
    const distinct = new Set(profiles);
    if (!newRoomId.trim() || !newName.trim() || profiles.length < 2 || profiles.length > 6 || distinct.size !== profiles.length) return;
    setCreating(true);
    setError(null);
    try {
      const members = profiles.map((profile, i) => ({
        member_id: "m" + (i + 1),
        profile,
        handle: (memberHandles[i] ?? "").trim() || profile,
      }));
      const res = await selenaApi.rpc("groups.create", { room_id: newRoomId.trim(), name: newName.trim(), members });
      if (asRecord(res).preview === true) {
        setError("إنشاء الغرف المستضافة متاح في التطبيق الأساسي فقط.");
        return;
      }
      setNewRoomId("");
      setNewName("");
      setMemberProfiles(["", ""]);
      setMemberHandles(["", ""]);
      await load();
    } catch (err) {
      setError((err as Error).message ?? "فشل إنشاء الغرفة");
    } finally {
      setCreating(false);
    }
  };

  const setMember = (i: number, kind: "profile" | "handle", value: string) => {
    if (kind === "profile") {
      setMemberProfiles((prev) => prev.map((v, j) => (j === i ? value : v)));
    } else {
      setMemberHandles((prev) => prev.map((v, j) => (j === i ? value : v)));
    }
  };

  if (!isAdmin) {
    return (
      <PageFrame
        title="الغرف الجماعية"
        subtitle="غرف المحادثات متعددة الوكلاء من هيرمس — للإدارة فقط"
      >
        <EmptyState
          text="الغرف الجماعية متاحة للإدارة فقط: عقد هيرمس الحالي لا يسمح بعرض الغرف للمستخدم العادي (groups.list خارج قائمة الميثودز المسموحة لدور user)، فلا تُعرض هنا أي غرفة ولا يُنفَّذ أي طلب."
          icon="🛡️"
        />
      </PageFrame>
    );
  }

  const selected = groups.find((g) => g.id === selectedId) ?? null;
  const createValid =
    !!newRoomId.trim() &&
    !!newName.trim() &&
    memberProfiles.map((p) => p.trim()).filter(Boolean).length >= 2 &&
    memberProfiles.map((p) => p.trim()).filter(Boolean).length <= 6 &&
    new Set(memberProfiles.map((p) => p.trim()).filter(Boolean)).size === memberProfiles.map((p) => p.trim()).filter(Boolean).length;

  return (
    <PageFrame
      title="الغرف الجماعية"
      subtitle="غرف المحادثات متعددة الوكلاء الخاصة بك من هيرمس"
      actions={<RefreshBtn onClick={load} loading={loading} />}
    >
      <div className="flex flex-col gap-4">
        {error ? <ErrorBanner error={error} onRetry={load} /> : null}
        <section className="rounded-2xl border border-sl-line p-4">
          <h2 className="text-sm font-extrabold text-sl-ink">غرفة مستضافة جديدة</h2>
          <p className="mt-1 text-xs leading-5 text-sl-dim">
            تُنشأ مباشرة (من عضوين إلى 6 أعضاء، وكل عضو لازم يكون موجودًا ومختلفًا عن باقي الأعضاء).
          </p>
          <div className="mt-3 flex flex-col gap-2">
            <input value={newRoomId} onChange={(e) => setNewRoomId(e.target.value)} placeholder="معرّف الغرفة (مثال: team-alpha)"
              className="rounded-xl border border-sl-line bg-black/20 px-3 py-2 text-sm text-sl-ink outline-none" />
            <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="اسم الغرفة"
              className="rounded-xl border border-sl-line bg-black/20 px-3 py-2 text-sm text-sl-ink outline-none" />
            {memberProfiles.map((_, i) => (
              <div key={i} className="flex gap-2">
                <input value={memberProfiles[i]} onChange={(e) => setMember(i, "profile", e.target.value)}
                  placeholder={"العضو " + (i + 1) + " (مثال: default)"}
                  className="flex-1 rounded-xl border border-sl-line bg-black/20 px-3 py-2 text-sm text-sl-ink outline-none" />
                <input value={memberHandles[i]} onChange={(e) => setMember(i, "handle", e.target.value)}
                  placeholder="الاسم المعروض (اختياري)"
                  className="flex-1 rounded-xl border border-sl-line bg-black/20 px-3 py-2 text-sm text-sl-ink outline-none" />
                {memberProfiles.length > 2 ? (
                  <button type="button" onClick={() => { setMemberProfiles((p) => p.filter((__, j) => j !== i)); setMemberHandles((p) => p.filter((__, j) => j !== i)); }}
                    className="rounded-full border border-sl-line px-3 py-1 text-xs font-bold">حذف</button>
                ) : null}
              </div>
            ))}
            <div className="flex items-center gap-2">
              {memberProfiles.length < 6 ? (
                <button type="button" onClick={() => { setMemberProfiles((p) => [...p, ""]); setMemberHandles((p) => [...p, ""]); }}
                  className="rounded-full border border-sl-line px-4 py-2 text-sm font-bold">+ عضو</button>
              ) : null}
              <button type="button" onClick={create} disabled={creating || !createValid}
                className="mr-auto rounded-full bg-violet-500 px-4 py-2 text-sm font-bold text-white disabled:opacity-40">إنشاء الغرفة</button>
            </div>
          </div>
        </section>
        {loading ? (
          <PageSkeleton rows={5} />
        ) : previewNote ? (
          <EmptyState text={previewNote} icon="👥" />
        ) : groups.length === 0 ? (
          <EmptyState text="مفيش غرف جماعية ليك لسه — الغرف بتظهر هنا لما تتكون من هيرمس." icon="👥" />
        ) : (
          <div className="flex flex-col gap-3">
            {groups.map((g) => (
              <button key={g.id} type="button" onClick={() => openRoom(g.id)}
                className={"rounded-xl border p-4 text-right " + (selectedId === g.id ? "border-violet-400/60 bg-violet-400/5" : "border-sl-line")}>
                <div className="text-sm font-bold text-sl-ink">👥 {g.name}</div>
                {g.description ? <div className="mt-1 text-xs text-sl-dim">{g.description}</div> : null}
                <div className="mt-1 text-xs text-sl-dim">
                  {g.members !== undefined ? "الأعضاء: " + g.members + " · " : ""}المعرّف: {g.id}
                  {g.memberNames ? " · " + g.memberNames : ""}
                </div>
              </button>
            ))}
          </div>
        )}
        {selected ? (
          <section className="rounded-2xl border border-sl-line p-4">
            <h2 className="text-sm font-extrabold text-sl-ink">👥 {selected.name} — {selected.id}</h2>
            {detailError ? <div className="mt-2"><ErrorBanner error={detailError} onRetry={() => void loadDetail(selected.id)} /></div> : null}
            {detailLoading ? (
              <PageSkeleton rows={3} />
            ) : detail ? (
              <div className="mt-2 text-xs leading-5 text-sl-dim">
                <div>الاسم: {typeof detail.name === "string" ? detail.name : selected.name}</div>
                <div>أحداث السجل: {events.length}</div>
                {roomContext ? (
                  <div className="mt-2 rounded-2xl bg-white/5 px-3 py-2">
                    <div>هدف الغرفة: {typeof roomContext.purpose === "string" && roomContext.purpose ? roomContext.purpose : "—"}</div>
                    <div>ملاحظات مشتركة: {typeof roomContext.notes === "string" && roomContext.notes ? roomContext.notes : "—"}</div>
                  </div>
                ) : null}
                {driverStatus && Array.isArray(driverStatus.member_activity) && driverStatus.member_activity.length > 0 ? (
                  <div className="mt-2 rounded-2xl bg-white/5 px-3 py-2">
                    <div>مين شغّال دلوقتي:</div>
                    {driverStatus.member_activity.map((a, i) => {
                      const line = activityLine(a);
                      return line ? <div key={i}>{line}</div> : null;
                    })}
                  </div>
                ) : null}
              </div>
            ) : null}
            {detail ? (
              <div className="mt-3 flex flex-col gap-2">
                <input value={purposeInput} onChange={(e) => setPurposeInput(e.target.value)}
                  placeholder="هدف الغرفة…"
                  className="rounded-xl border border-sl-line bg-black/20 px-3 py-2 text-sm text-sl-ink outline-none" />
                <input value={notesInput} onChange={(e) => setNotesInput(e.target.value)}
                  placeholder="ملاحظات مشتركة…"
                  className="rounded-xl border border-sl-line bg-black/20 px-3 py-2 text-sm text-sl-ink outline-none" />
                <button type="button" onClick={() => void saveContext()} disabled={busy}
                  className="rounded-full bg-violet-500 px-4 py-2 text-sm font-bold text-white disabled:opacity-40">تثبيت الهدف والملاحظات</button>
              </div>
            ) : null}
            <div className="mt-3 flex max-h-[28rem] flex-col gap-2 overflow-y-auto">
              {events.length === 0 ? <p className="text-xs text-sl-dim">لا أحداث بعد في سجل الغرفة.</p> : null}
              {events.map((ev, i) => (
                <div key={typeof ev.seq === "number" ? ev.seq : i} className="rounded-2xl bg-white/5 px-3 py-2 text-sm leading-6">
                  <span className="mb-0.5 block text-[11px] font-bold text-violet-300">{eventWho(ev)}</span>
                  {eventText(ev)}
                </div>
              ))}
            </div>
            {pendingDisband === selected.id ? (
              <section className="mt-3 rounded-2xl border border-red-400/40 p-4">
                <p className="text-sm font-extrabold text-sl-ink">حل الغرفة «{selected.name}» نهائيًا؟</p>
                <p className="mt-1 text-xs leading-5 text-sl-dim">سيُحل معرّف الغرفة نهائيًا ولا يمكن التراجع.</p>
                <div className="mt-3 flex gap-2">
                  <button type="button" onClick={() => void confirmDisband()}
                    className="rounded-full bg-red-500 px-4 py-2 text-sm font-bold text-white">حل نهائي</button>
                  <button type="button" onClick={() => setPendingDisband(null)}
                    className="rounded-full border border-sl-line px-4 py-2 text-sm font-bold">إلغاء</button>
                </div>
              </section>
            ) : null}
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" onClick={() => void loadDetail(selected.id)} disabled={busy}
                className="rounded-full border border-sl-line px-4 py-2 text-sm font-bold">تحديث التفاصيل</button>
              <button type="button" onClick={() => void stopWork()} disabled={busy}
                className="rounded-full border border-sl-line px-4 py-2 text-sm font-bold">إيقاف العمل</button>
              <button type="button" onClick={() => setPendingDisband(selected.id)} disabled={busy}
                className="rounded-full border border-red-400/40 px-4 py-2 text-sm font-bold text-red-300">حل الغرفة</button>
            </div>
            <div className="mt-3 flex gap-2">
              <input value={sendInput} onChange={(e) => setSendInput(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") void send(); }}
                placeholder="اكتب رسالتك إلى الغرفة المستضافة…"
                className="flex-1 rounded-xl border border-sl-line bg-black/20 px-3 py-2 text-sm text-sl-ink outline-none" />
              <button type="button" onClick={() => void send()} disabled={busy || !sendInput.trim()}
                className="rounded-full bg-violet-500 px-4 py-2 text-sm font-bold text-white disabled:opacity-40">إرسال للغرفة</button>
            </div>
          </section>
        ) : null}
      </div>
    </PageFrame>
  );
}
