// Selena x Sentry console - https://selena.example.com/sentry
//
// Serves the console UI. The page talks to the Hermes dashboard through
// /api/sentry/* (same origin, so the session cookie is attached automatically).
import { SENTRY_CONSOLE_HTML } from "@/lib/selena/sentry-console-html";

export const dynamic = "force-dynamic";

export function GET() {
  return new Response(SENTRY_CONSOLE_HTML, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store, no-cache, must-revalidate",
    },
  });
}
