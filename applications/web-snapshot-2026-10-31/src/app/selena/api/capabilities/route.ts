import { NextRequest, NextResponse } from "next/server";
import { discover } from "@/lib/selena/rpc-registry";
import {
  searchCapabilities,
  capabilityStats,
} from "@/lib/selena/capability-registry";
import { resolveUser } from "@/lib/selena/auth";

export const dynamic = "force-dynamic";

// ═══════════════════════════════════════════════════════════════════
// GET /selena/api/capabilities — كتالوج القدرات الموحّد (V32):
//   • بدون باراميترات: الكتالوج الكامل (RPC registry + سجل القدرات)
//   • ?q=… و/أو ?category=…: بحث دلالي في سجل القدرات
//   • ?view=rpc: الكتالوج القديم بس (توافق الواجهات القائمة)
//
// FIXES-8-9 (capabilities): this route was previously public and
// returned discover() — including admin RPC method names and params
// — to any visitor. Execution in /selena/api/rpc was already gated,
// but the catalog itself should not be public. Now:
//   • unauthenticated → 401
//   • authenticated non-admin → user capability registry + stats only
//     (no rpcCatalog, so admin method names are not disclosed)
//   • admin/superadmin → the full catalog as before
// Boot (selenaApi.capabilities) runs authenticated and only reads
// methods/taskEngines from the registry, so it keeps working.
// ═══════════════════════════════════════════════════════════════════
export async function GET(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const isAdmin = user.role === "admin" || user.role === "superadmin";
  const view = req.nextUrl.searchParams.get("view");
  if (view === "rpc") {
    if (!isAdmin) {
      return NextResponse.json({ error: { code: 403, message: "غير مصرح" } }, { status: 403 });
    }
    return NextResponse.json(discover(), { headers: { "Cache-Control": "no-store" } });
  }
  const q = req.nextUrl.searchParams.get("q") ?? undefined;
  const category = req.nextUrl.searchParams.get("category") ?? undefined;
  // EXECUTION-R4: close the F4 gap — the registry itself used to return
  // rpcMethod + RPC invoke strings to every authenticated user, even
  // though rpcCatalog is admin-only above. Non-admins now get the
  // registry without callable RPC details; admins keep the full view.
  // Boot does not depend on this: selenaApi.capabilities() reads only
  // methods/taskEngines (never capabilities[].rpcMethod) — verified in
  // client.ts normalizeCapabilities and rpc-panel/sidebar consumers.
  const registry = searchCapabilities(q, category, { includeRpc: isAdmin });
  return NextResponse.json(
    {
      ...registry,
      stats: capabilityStats(),
      // Admin-only: the RPC catalog (admin method names/params).
      ...(isAdmin ? { rpcCatalog: discover() } : {}),
      noteAr:
        "سجل القدرات الموحّد (V32) — كل قدرة بحالتها الفعلية. نداءات الـAI بتحصل من جوه الشات، وميثودز RPC من /selena/api/rpc.",
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
