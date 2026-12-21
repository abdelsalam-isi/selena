import type { NextConfig } from "next";

// BUILD STAMP — حارس الإصدارات (2026-10-18): قيمة واحدة لكل نشرة،
// بتتحقن في المتصفح والسيرفر مع بعض عشان العميل يكتشف النسخة القديمة
// ويعمل reload تلقائي بدل خطأ (مشكلة مؤقتة).
const APP_BUILD = process.env.SELENA_BUILD_ID || String(Date.now());

const nextConfig: NextConfig = {
  output: "standalone",
  env: { NEXT_PUBLIC_APP_BUILD: APP_BUILD },
  typescript: {
    ignoreBuildErrors: true,
  },
  reactStrictMode: false,
};

export default nextConfig;
