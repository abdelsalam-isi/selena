// ─── Phase 5 (Selena like Muse): التغذية / Feed + قرص الاستباقية ─────
// عرض فقط (render-only): هذا المكوّن يعرض عناصر Feed المُدوَّنة بهدوء
// (النتائج التي دوّنها الوكيل بدل مراسلتك عنها) وقرص الاستباقية
// (off / digest / notify) وقائمة المهام المجدولة — ولا يحتوي أي منطق
// خلفية. كل البيانات تأتي من Hermes عبر /v1/muse/schedule/*، وكل الأفعال
// تمر عبر المسار الرفيع app/selena/api/muse-schedule/route.ts.
// المكوّن props-only: التوصيل (store + استدعاء المسار عند فتح الصفحة +
// تحديث دوري) موصوف في FIX.md §5 ولم يُبنَ هنا — لا صفحة جديدة ولا نقل
// لأي زر: يُركَّب داخل صفحة موجودة (المهام أو الذاكرة) عند التوصيل.
// ────────────────────────────────────────────────────────────────────

export type ProactivityMode = "off" | "digest" | "notify";

export interface FeedItem {
  id: string;
  job_id: string;
  run_id: string;
  title: string;
  summary: string;
  kind: string;
  artifact_ref?: string | null;
  created_at: number;
  read_at?: number | null;
}

export interface ScheduledJobView {
  job_id: string;
  name: string;
  brief: string;
  schedule_text: string;
  cron: string;
  timezone: string;
  status: "active" | "paused" | "expired" | "cancelled";
  next_run_at?: number | null;
  total_runs: number;
  total_successes: number;
  consecutive_failures: number;
}

export interface ProactivityDial {
  mode: ProactivityMode;
  digest_hour: number;
}

const MODE_AR: Record<ProactivityMode, string> = {
  off: "إيقاف — لا رسائل أبدًا، التدوين فقط",
  digest: "ملخّص يومي — رسالة واحدة في اليوم عند وجود جديد",
  notify: "إشعار — رسالة عند كل تغيير/موعد/قرار/موافقة",
};

const KIND_AR: Record<string, string> = {
  briefing: "إحاطة",
  change: "تغيير",
  deadline: "موعد قريب",
  decision: "قرار مطلوب",
  approval: "موافقة مطلوبة",
};

const JOB_STATUS_AR: Record<ScheduledJobView["status"], string> = {
  active: "نشطة",
  paused: "متوقفة مؤقتًا",
  expired: "منتهية",
  cancelled: "ملغاة",
};

function timeStr(ts?: number | null) {
  if (!ts) return "—";
  return new Date(ts * 1000).toLocaleString("ar-EG", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function ProactivityDialCard({
  dial,
  onSet,
}: {
  dial: ProactivityDial;
  onSet: (mode: ProactivityMode, digestHour?: number) => void;
}) {
  return (
    <section aria-label="قرص الاستباقية">
      <h3>كم يكلّمك الوكيل من تلقاء نفسه؟</h3>
      <p>الافتراضي: ملخّص يومي. الوكيل لا يراسلك أبدًا عن عمل روتيني.</p>
      <div role="group" aria-label="وضع الاستباقية">
        {(["off", "digest", "notify"] as ProactivityMode[]).map((mode) => (
          <button
            key={mode}
            type="button"
            aria-pressed={dial.mode === mode}
            onClick={() => onSet(mode)}
          >
            {MODE_AR[mode]}
          </button>
        ))}
      </div>
      {dial.mode === "digest" ? (
        <label>
          ساعة الملخّص اليومي
          <input
            type="number"
            min={0}
            max={23}
            value={dial.digest_hour}
            onChange={(e) => onSet("digest", Number(e.target.value))}
          />
        </label>
      ) : null}
    </section>
  );
}

export function FeedItemCard({
  item,
  onRead,
}: {
  item: FeedItem;
  onRead: (itemId: string) => void;
}) {
  return (
    <article aria-label={item.title}>
      <h4>{item.title}</h4>
      <p>
        {KIND_AR[item.kind] ?? item.kind} — {timeStr(item.created_at)}
      </p>
      {item.summary ? <p>{item.summary}</p> : null}
      {item.artifact_ref ? <p>{item.artifact_ref}</p> : null}
      {!item.read_at ? (
        <button type="button" onClick={() => onRead(item.id)}>
          تمت القراءة
        </button>
      ) : null}
    </article>
  );
}

export function FeedList({
  items,
  jobs,
  dial,
  onRead,
  onSetDial,
  onPauseJob,
  onResumeJob,
  onCancelJob,
}: {
  items: FeedItem[];
  jobs: ScheduledJobView[];
  dial: ProactivityDial;
  onRead: (itemId: string) => void;
  onSetDial: (mode: ProactivityMode, digestHour?: number) => void;
  onPauseJob: (jobId: string) => void;
  onResumeJob: (jobId: string) => void;
  onCancelJob: (jobId: string) => void;
}) {
  return (
    <div>
      <ProactivityDialCard dial={dial} onSet={onSetDial} />
      <section aria-label="المهام المجدولة">
        <h3>المهام المجدولة</h3>
        {jobs.length === 0 ? (
          <p>لا مهام مجدولة بعد — اطلب من الوكيل مثلًا: «كل يوم خميس 7 الصبح إحاطة».</p>
        ) : (
          jobs.map((job) => (
            <article key={job.job_id} aria-label={job.name || job.job_id}>
              <h4>{job.name || job.schedule_text}</h4>
              <p>
                {job.schedule_text} — {JOB_STATUS_AR[job.status]} — التشغيل
                التالي: {timeStr(job.next_run_at)}
              </p>
              <p>
                التشغيلات: {job.total_successes}/{job.total_runs}
                {job.consecutive_failures > 0
                  ? ` — إخفاقات متتالية: ${job.consecutive_failures}`
                  : ""}
              </p>
              {job.status === "active" ? (
                <button type="button" onClick={() => onPauseJob(job.job_id)}>
                  إيقاف مؤقت
                </button>
              ) : null}
              {job.status === "paused" ? (
                <button type="button" onClick={() => onResumeJob(job.job_id)}>
                  استئناف
                </button>
              ) : null}
              {job.status === "active" || job.status === "paused" ? (
                <button type="button" onClick={() => onCancelJob(job.job_id)}>
                  إلغاء
                </button>
              ) : null}
            </article>
          ))
        )}
      </section>
      <section aria-label="التغذية">
        <h3>التغذية — ما دوّنه الوكيل بهدوء</h3>
        {items.length === 0 ? (
          <p>لا جديد بعد — عندما يجد الوكيل شيئًا جديدًا يدوّنه هنا.</p>
        ) : (
          items.map((item) => (
            <FeedItemCard key={item.id} item={item} onRead={onRead} />
          ))
        )}
      </section>
    </div>
  );
}
