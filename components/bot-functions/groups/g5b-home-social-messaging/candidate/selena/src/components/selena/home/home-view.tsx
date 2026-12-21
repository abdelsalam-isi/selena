// Selena :3100 — Home view (CANDIDATE).
//
// Smart home: pair the user's Home Assistant hub, list their devices,
// toggle granted devices, view camera snapshots. Only devices the user
// was granted appear as controllable; everything else is read-only
// greyed out. Cameras show a snapshot image fetched through the
// authenticated proxy — the image never passes through the agent.

"use client";

import { useCallback, useEffect, useState } from "react";
import { homeApi, type HomeDevice } from "@/lib/selena/home-client";

export function HomeView() {
  const [paired, setPaired] = useState<boolean | null>(null);
  const [hubUrl, setHubUrl] = useState("");
  const [hubName, setHubName] = useState("Home Assistant");
  const [token, setToken] = useState("");
  const [devices, setDevices] = useState<HomeDevice[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [snapshots, setSnapshots] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const p = await homeApi.pairing();
      setPaired(p.paired);
      setHubUrl(p.hub_url ?? "");
      if (p.paired) {
        const res = await homeApi.listDevices();
        setDevices(res.devices);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "تعذّر تحميل المنزل.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const pair = useCallback(async () => {
    if (!hubUrl.trim() || !token.trim()) return;
    setError(null);
    try {
      await homeApi.pair(hubUrl.trim(), token.trim(), hubName.trim() || undefined);
      setToken("");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "تعذّر الربط.");
    }
  }, [hubUrl, token, hubName, load]);

  const toggle = useCallback(
    async (d: HomeDevice) => {
      const service = d.state === "on" ? "turn_off" : "turn_on";
      setBusy(d.entity_id);
      try {
        const res = await homeApi.control(d.entity_id, service);
        if (!res.ok) throw new Error(res.error ?? "رفض التحكم");
        await load();
      } catch (e) {
        setError(e instanceof Error ? e.message : "تعذّر التحكم.");
      } finally {
        setBusy(null);
      }
    },
    [load],
  );

  const showSnapshot = useCallback(async (d: HomeDevice) => {
    try {
      const res = await homeApi.cameraSnapshot(d.entity_id);
      if (res.ok && res.data) {
        setSnapshots((prev) => ({
          ...prev,
          [d.entity_id]: res.data!.snapshot_url,
        }));
      } else {
        throw new Error(res.error ?? "رفضت الكاميرا");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "تعذّر عرض الكاميرا.");
    }
  }, []);

  if (paired === null || loading) {
    return <p className="text-sm opacity-70">جارٍ تحميل المنزل…</p>;
  }

  if (!paired) {
    return (
      <div className="flex flex-col gap-3 max-w-md">
        <p className="text-sm opacity-80">
          اربط جهاز Home Assistant الخاص بك. تُحفظ بيانات الربط لك وحدك،
          ولا يستطيع أي مستخدم آخر رؤية أجهزتك أو التحكم فيها.
        </p>
        <input
          placeholder="رابط الجهاز — https://home.example.com:8123"
          value={hubUrl}
          onChange={(e) => setHubUrl(e.target.value)}
          className="rounded-xl border px-3 py-2 bg-transparent"
        />
        <input
          placeholder="اسم الجهاز (اختياري)"
          value={hubName}
          onChange={(e) => setHubName(e.target.value)}
          className="rounded-xl border px-3 py-2 bg-transparent"
        />
        <input
          type="password"
          placeholder="رمز الوصول طويل الأمد (Long-lived access token)"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          className="rounded-xl border px-3 py-2 bg-transparent"
          autoComplete="off"
        />
        {error && <p className="text-sm text-red-500">{error}</p>}
        <button
          onClick={pair}
          disabled={!hubUrl.trim() || !token.trim()}
          className="rounded-xl px-4 py-2 bg-amber-500 text-black font-semibold disabled:opacity-50"
        >
          ربط الجهاز
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <span className="text-sm opacity-70">متصل: {hubUrl}</span>
        <button
          onClick={async () => {
            await homeApi.unpair();
            setDevices(null);
            await load();
          }}
          className="rounded-lg px-3 py-1 border text-sm text-red-500"
        >
          فك الربط
        </button>
        <button
          onClick={load}
          className="rounded-lg px-3 py-1 border text-sm"
        >
          تحديث
        </button>
      </div>
      {error && <p className="text-sm text-red-500">{error}</p>}
      {!devices || devices.length === 0 ? (
        <p className="text-sm opacity-70">لا توجد أجهزة بعد.</p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {devices.map((d) => (
            <li key={d.entity_id} className="rounded-2xl border p-4 flex flex-col gap-2">
              <div className="flex items-center justify-between gap-3">
                <span className="font-semibold">
                  {d.friendly_name || d.entity_id}
                </span>
                <span className="text-xs opacity-60">
                  {d.state} · {d.domain}
                </span>
              </div>
              {!d.granted && (
                <p className="text-xs opacity-60">
                  هذا الجهاز غير مصرّح لك بالتحكم فيه — اطلب التصريح من صفحة
                  الأمان (Sentinel).
                </p>
              )}
              {d.domain === "camera" && d.granted && (
                <>
                  {snapshots[d.entity_id] ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={snapshots[d.entity_id]}
                      alt={d.friendly_name || d.entity_id}
                      className="rounded-xl w-full"
                    />
                  ) : (
                    <button
                      onClick={() => showSnapshot(d)}
                      className="rounded-lg px-3 py-1 border text-sm self-start"
                    >
                      عرض لقطة الكاميرا
                    </button>
                  )}
                </>
              )}
              {(d.domain === "light" || d.domain === "switch") && (
                <button
                  onClick={() => toggle(d)}
                  disabled={!d.granted || busy === d.entity_id}
                  className="rounded-xl px-4 py-2 bg-amber-500 text-black font-semibold disabled:opacity-50 self-start"
                >
                  {busy === d.entity_id
                    ? "…"
                    : d.state === "on"
                      ? "إطفاء"
                      : "تشغيل"}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
