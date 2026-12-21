import type { Metadata, Viewport } from "next";
import "./globals.css";
// Phase 0 (selena-webapp-merge): the Webapp shell's stylesheets. Next.js
// allows global CSS only from the root layout, so they live here; their
// tokens are --theme-*/--ui-* namespaced and Selena's --sl-* tokens win.
// Verified not to restyle the default Selena view by the browser proof.
import "@/webapp/styles.css";
import "@/webapp/selena-theme.css";
import "@/webapp/selena-overrides.css";
import { Toaster } from "@/components/ui/toaster";
import { RegisterSW } from "@/components/pwa/register-sw";
import { VersionGuard } from "@/components/selena/version-guard";
// v25 — الهوية البصرية: خطوط UI مهنية self-hosted من /public/fonts
// (Inter Variable لاتيني + IBM Plex Sans Arabic عربي) — الـ@font-face
// في globals.css — صفر معالجة bundler و صفر طلبات خارجية.

export const metadata: Metadata = {
  title: "سيلينا — FYG · أوجد عظمتك",
  description:
    "سيلينا — FYG · Find Your Greatness · أوجد عظمتك: مساعدتك الذكية اللي بترد عليك بالمصري، بتفكر، بتشتغل، وبتنفذ مهامك خطوة بخطوة.",
  applicationName: "سيلينا",
  // PWA — بيثنتّ <link rel="manifest" href="/manifest.webmanifest">
  manifest: "/manifest.webmanifest",
  // iOS — بيثنتّ <link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "سيلينا",
  },
  icons: {
    icon: [
      { url: "/icons/favicon.ico", sizes: "any" },
      { url: "/icons/favicon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/icons/favicon-16.png", sizes: "16x16", type: "image/png" },
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
    ],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
};

export const viewport: Viewport = {
  // لون الثيم: عاجي دافئ (#F7F5EF) — الافتراضي فاتح (أمر المالك 2026-11-08)
  themeColor: "#F7F5EF",
  width: "device-width",
  initialScale: 1,
  // EXECUTION-R1: maximumScale: 1 removed — it blocked pinch-zoom on
  // mobile (WCAG 1.4.4). Zoom is now the user's choice; no layout change.
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ar" dir="rtl" className="light" suppressHydrationWarning>
      <head>
      </head>
      <body className="font-sans antialiased">
        {children}
        <Toaster />
        <RegisterSW />
        <VersionGuard />
      </body>
    </html>
  );
}
