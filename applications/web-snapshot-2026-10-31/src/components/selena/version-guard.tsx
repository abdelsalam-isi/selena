'use client';
// حارس الإصدارات — الحل الجذري لخطأ (Failed to find Server Action / مشكلة مؤقتة).
// لما نسخة المتصفح تكون قديمة عن السيرفر → reload تلقائي واحد (بحماية ضد الحلقة).
import { useEffect } from 'react';

const CLIENT_BUILD = process.env.NEXT_PUBLIC_APP_BUILD ?? '';
const SEEN_KEY = 'selena-build-reloaded';

export function VersionGuard() {
  useEffect(() => {
    if (!CLIENT_BUILD) return;
    let stopped = false;
    const check = async () => {
      if (stopped) return;
      try {
        const res = await fetch('/selena/api/version?t=' + Date.now(), { cache: 'no-store' });
        if (!res.ok) return;
        const j = await res.json();
        const serverBuild = j && j.build ? String(j.build) : '';
        if (!serverBuild || serverBuild === CLIENT_BUILD) return;
        // منع الحلقة: نسجّل نسخة السيرفر اللي عملنالها reload — ممنوع نكررها.
        let seen = '';
        try { seen = window.sessionStorage.getItem(SEEN_KEY) || ''; } catch (e) { seen = ''; }
        if (seen === serverBuild) return;
        try { window.sessionStorage.setItem(SEEN_KEY, serverBuild); } catch (e) { /* ignore */ }
        stopped = true;
        window.location.reload();
      } catch (e) {
        // شبكة واقعة — نعيد الفحص بعدين
      }
    };
    void check();
    const timer = window.setInterval(() => { void check(); }, 45000);
    window.addEventListener('focus', check);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', check);
    };
  }, []);
  return null;
}
