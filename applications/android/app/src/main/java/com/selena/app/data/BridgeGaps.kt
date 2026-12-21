package com.selena.app.data

/**
 * Typed error taxonomy (DESIGN-v3 §10.2, Hermes desktop `error_surface`).
 * 8 layers, each with an Arabic headline + hint + correct action.
 * NEVER the literal string "Temporary error, try again" (owner requirement 2026-11-08).
 */
sealed class SelenaError(
    val layer: String,
    val headlineAr: String,
    val hintAr: String,
    val actionAr: String
) : RuntimeException(headlineAr) {
    class Provider(cause: String? = null) : SelenaError(
        "provider", "تعذّر الوصول إلى مزوّد النموذج",
        cause ?: "المزوّد لا يرد الآن.", "إعادة المحاولة"
    )

    class Endpoint(status: Int) : SelenaError(
        "endpoint", "الصفحة المطلوبة غير متاحة",
        "الخادم ردّ بالرمز $status.", "العودة للقائمة"
    )

    class Streaming : SelenaError(
        "streaming", "انقطع البث أثناء الرد",
        "وصل جزء من الرد ثم توقف الاتصال.", "إعادة المحاولة"
    )

    class Auth : SelenaError(
        "auth", "انتهت الجلسة — سجّل دخولك من جديد",
        "تحتاج إلى جلسة جديدة للمتابعة.", "تسجيل الدخول"
    )

    class Billing : SelenaError(
        "billing", "انتهت الحصة اليومية المجانية",
        "وصلت إلى حدّ اليوم. يمكنك الاشتراك لاستكمال العمل.", "عرض الباقات"
    )

    class Gateway(detail: String? = null) : SelenaError(
        "gateway", "البوابة لا ترد",
        detail ?: "بوابة Hermes لا ترد الآن — قد تكون مشغولة أو متوقفة.", "إعادة المحاولة"
    )

    open class Runtime(cause: String? = null) : SelenaError(
        "runtime", "حدث خطأ أثناء التنفيذ",
        cause ?: "تعذّر إكمال العملية.", "إعادة المحاولة"
    )

    /**
     * 403 on an admin route — typed so no UI code substring-matches Arabic
     * display text (the 403 text is "للمشرف الأعلى", the article's alef
     * elides after ل, so contains("المشرف الأعلى") is false — that dead
     * branch was review C1, 2026-11-14). A Runtime still, so every
     * `is Runtime` check keeps passing.
     */
    class AdminDenied : Runtime("هذه الصفحة للمشرف الأعلى فقط — حسابك لا يملك هذه الصلاحية.")

    class Disk : SelenaError(
        "disk", "لا توجد مساحة كافية على الجهاز",
        "احذف بعض الملفات ثم أعد المحاولة.", "فتح الملفات"
    )

    class NoResponse : SelenaError(
        "no_response", "لم يصل ردّ",
        "انتهت المحاولة دون أي ردّ من الخادم.", "إعادة المحاولة"
    )

    /** No HTTP API exists for this route — a Phase B bridge gap, never fake data. */
    class BridgeGap(val ref: String, val whatAr: String) : SelenaError(
        "bridge_gap", "هذه الصفحة بلا واجهة برمجية بعد",
        "$whatAr — تُعرض الحالة الصادقة فقط، بلا بيانات مخترعة.", "فهمت"
    )

    class Offline : SelenaError(
        "offline", "غير متصل",
        "تعرض نسخة محفوظة. سيُرسل ما كتبته عند عودة الاتصال.", "إعادة المحاولة"
    )
}

/**
 * Bridge gaps — every inventory route whose HTTP API does not exist (Phase B).
 * The app NEVER drops the route, NEVER fakes data, NEVER invents a backend.
 * Each gap renders its honest gated/loading/empty state in place.
 *
 * Verified against the live tree 2026-11-14 (read-only SSH):
 */
object BridgeGaps {
    data class Gap(val ref: String, val routeAr: String, val detail: String, val state: String)

    val ALL: List<Gap> = listOf(
        Gap(
            "BG-AUTH-01", "تسجيل الدخول من التطبيق",
            "No native username/password login endpoint exists in the web tree — no " +
                "/api/auth/login route anywhere under src/ (auth routes live under " +
                "src/app/selena/api/auth/; src/app/api/auth/ does not exist). Session " +
                "identity is verified " +
                "via GET /api/auth/me (exists) and the WS ticket via POST " +
                "/api/webapp/socket-ticket (exists). Native login is a Phase B question: " +
                "either the dashboard login endpoint is exposed for native clients or the " +
                "app keeps a signed-in session minted on the web.",
            "gated: sign-in attempt reports its typed result; app stays navigable signed-out"
        ),
        Gap(
            "R-20", "المكالمات",
            "No page, no API, no data source anywhere (routes.ts:126-128). Building Calls " +
                "needs a product decision + a new backend, not a bridge.",
            "reserved: honest not-built state + «أعلمني عند توفرها» action"
        ),
        Gap(
            "R-22 / K-01 / K-02", "لوحة المهام (كانبان)",
            "Only the TS client side is verified (src/webapp/plugins/kanban/api.ts via " +
                "ctx.rest -> /api/plugins/kanban/*). The claimed router " +
                "plugins/kanban/dashboard/plugin_api.py was NOT found in the live tree " +
                "(inventory L7). Hidden for all users until per-user kanban is built + re-proven.",
            "hidden: no board data shown; gated card only"
        ),
        Gap(
            "R-21 / G-01..G-05", "المجموعات (للمستخدم العادي)",
            "guard_rpc denies groups.list for normal users (verified live 2026-10-31: " +
                "POST /selena/api/rpc groups.list as user -> HTTP 400 method not allowed). " +
                "Admins get the real group RPCs via the gateway.",
            "gated: honest «المجموعات مش متاحة لحسابك» card for normal users"
        ),
        Gap(
            "S-52 / S-53 / S-54", "البوابة — الاتصال / الأجهزة / التحديثات المدارة",
            "nativeHostOnly in the webapp (other-subpages.ts:8): no webapp backend method. " +
                "On Android their meaning is a Phase B question, not a missing endpoint.",
            "gated: honest state + the action that actually exists"
        ),
        Gap(
            "S-71", "المزودون — النماذج المحلية",
            "Owner decision owed (disposition e). Gated on the desktop --local flag; on " +
                "Android it collides with the on-device-AI question (DESIGN-v3 §8.4). " +
                "No content invented.",
            "gated: «بانتظار قرار» state"
        ),
        Gap(
            "C-09", "تدفق الانضمام الأول (Onboarding)",
            "Owner decision owed (disposition e). No invented content.",
            "gated: «بانتظار قرار» state"
        ),
        Gap(
            "CAP-* / Agents / Projects / Starmap", "مسارات REST الدقيقة لبعض التبويبات",
            "Client function names are verified (hermes client imports); the exact wire " +
                "paths behind several calls were not enumerated (inventory L1/L2). The app " +
                "calls the gateway WS RPC methods (verified multiplexed channel) and " +
                "falls back to the honest loading/empty state per tab when a method is " +
                "not yet traced — it never renders invented rows.",
            "loading/empty per tab until the Phase B trace lands"
        ),
        Gap(
            "C-02", "الشاشة — ربط الجلسة بالملف الشخصي",
            "Screen shows the user's own idle desktop until session→profile binding " +
                "lands (display-stream SPEC §5, L2 limit). No auto-open; display controls " +
                "denied for everyone including superadmin.",
            "live needs connection; cached thumbnail + honest label offline"
        )
    )

    fun forRef(ref: String): Gap? = ALL.firstOrNull { it.ref.contains(ref) }
}
