package com.selena.app.network

import android.content.Context
import com.google.gson.Gson
import com.selena.app.BuildConfig
import com.selena.app.data.local.SettingsStore
import kotlinx.coroutines.flow.first
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okhttp3.logging.HttpLoggingInterceptor
import retrofit2.Retrofit
import retrofit2.converter.gson.GsonConverterFactory
import java.util.Timer
import java.util.TimerTask
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

/**
 * Session cookie jar — the app holds the same per-user session as the web app.
 * Cookies are persisted via SettingsStore (plain text in debug — see the
 * security note in SettingsStore.kt; release moves to EncryptedSharedPreferences).
 */
class SessionCookieJar(private val store: SettingsStore) : CookieJar {
    @Volatile private var cookieHeader: String? = null

    fun setCookieHeader(header: String?) { cookieHeader = header }
    fun currentHeader(): String? = cookieHeader

    override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) {
        val joined = cookies.joinToString("; ") { "${it.name}=${it.value}" }
        if (joined.isNotEmpty()) cookieHeader = joined
    }

    override fun loadForRequest(url: HttpUrl): List<Cookie> {
        val header = cookieHeader ?: return emptyList()
        return header.split(";").mapNotNull {
            val parts = it.trim().split("=", limit = 2)
            if (parts.size == 2) Cookie.Builder().name(parts[0]).value(parts[1]).domain(url.host).build()
            else null
        }
    }
}

object HermesClientFactory {
    fun create(baseUrl: String, cookieJar: SessionCookieJar): HermesApi {
        val logging = HttpLoggingInterceptor().apply { level = HttpLoggingInterceptor.Level.BASIC }
        val client = OkHttpClient.Builder()
            .cookieJar(cookieJar)
            .addInterceptor(logging)
            .connectTimeout(30, TimeUnit.SECONDS)
            .readTimeout(60, TimeUnit.SECONDS)
            .writeTimeout(30, TimeUnit.SECONDS)
            .build()
        return Retrofit.Builder()
            .baseUrl(baseUrl.ensureTrailingSlash())
            .client(client)
            .addConverterFactory(GsonConverterFactory.create())
            .build()
            .create(HermesApi::class.java)
    }

    fun wsClient(cookieJar: SessionCookieJar): OkHttpClient {
        val logging = HttpLoggingInterceptor().apply { level = HttpLoggingInterceptor.Level.BASIC }
        return OkHttpClient.Builder()
            .cookieJar(cookieJar)
            .addInterceptor(logging)
            .connectTimeout(30, TimeUnit.SECONDS)
            .readTimeout(0, TimeUnit.SECONDS) // long-lived WS stream
            .build()
    }

    private fun String.ensureTrailingSlash(): String = if (endsWith("/")) this else "$this/"
}

/**
 * Gateway WebSocket — one multiplexed JSON-RPC 2.0 connection per session.
 * The gateway rejects parallel connections for the same session (closes the
 * first), so this client is a singleton per session (hermes-rpc.ts).
 * Ticket: POST /api/webapp/socket-ticket?socket=gateway, then WS /api/ws.
 *
 * Phase B (DESIGN-v1.1 §2): `call()` now returns a TYPED [TurnProtocol.RpcOutcome]
 * — a JSON-RPC `error` field is a failure, never a success (the old `raw == null`
 * test is what made D-1 silent). Stream frames are parsed by
 * [TurnProtocol.parseStreamFrame] and delivered as typed [TurnProtocol.StreamEvent]s;
 * unparsable frames, `subagent.*`, and recognised-but-not-rendered types are
 * dropped here and NEVER reach the chat as text.
 */
class GatewaySocket(
    private val baseUrl: String,
    private val wsClient: OkHttpClient,
    private val cookieJar: SessionCookieJar
) {
    private val gson = Gson()
    private val idCounter = AtomicLong(1)
    private var socket: WebSocket? = null
    private val pending = mutableMapOf<Long, (String) -> Unit>()
    /** Typed stream events (delta / start / complete / turn-error). Never raw text. */
    var onStreamEvent: ((TurnProtocol.StreamEvent) -> Unit)? = null
    var onClosed: (() -> Unit)? = null

    fun connect(ticket: String, listener: WebSocketListener = object : WebSocketListener() {}) {
        val wsBase = baseUrl.replaceFirst("^http", "ws").trimEnd('/')
        val request = Request.Builder()
            .url("$wsBase/api/ws?ticket=$ticket")
            .apply {
                cookieJar.currentHeader()?.let { header("Cookie", it) }
            }
            .build()
        socket = wsClient.newWebSocket(request, object : WebSocketListener() {
            override fun onMessage(webSocket: WebSocket, text: String) {
                try {
                    val map = gson.fromJson(text, Map::class.java)
                    val id = (map["id"] as? Number)?.toLong()
                    if (id != null) {
                        synchronized(pending) { pending.remove(id) }?.invoke(text)
                    } else {
                        when (val event = TurnProtocol.parseStreamFrame(text)) {
                            is TurnProtocol.StreamEvent.Delta,
                            TurnProtocol.StreamEvent.Start,
                            TurnProtocol.StreamEvent.Complete,
                            is TurnProtocol.StreamEvent.TurnError -> onStreamEvent?.invoke(event)
                            TurnProtocol.StreamEvent.Ignored,
                            TurnProtocol.StreamEvent.Drop -> { /* dropped: never rendered */ }
                        }
                    }
                } catch (_: Exception) {
                    // Malformed frame: drop, never render raw text.
                }
                listener.onMessage(webSocket, text)
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                onClosed?.invoke()
                listener.onClosed(webSocket, code, reason)
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: okhttp3.Response?) {
                onClosed?.invoke()
                listener.onFailure(webSocket, t, response)
            }
        })
    }

    /**
     * One JSON-RPC round trip, typed. The callback fires exactly once: on the
     * parsed response, or on [TurnProtocol.RpcOutcome.Transport] when the
     * socket is gone, the send fails, the frame is malformed, or the
     * [timeoutMs] elapses. A timeout is a TERMINAL failure — the caller must
     * never retry on it (ambiguous fate).
     */
    fun call(
        method: String,
        params: Map<String, Any?> = emptyMap(),
        timeoutMs: Long = TurnProtocol.SUBMIT_TIMEOUT_MS,
        onResult: (TurnProtocol.RpcOutcome) -> Unit
    ) {
        val socket = socket
        if (socket == null) {
            onResult(TurnProtocol.RpcOutcome.Transport("no socket"))
            return
        }
        val id = idCounter.getAndIncrement()
        val timer = Timer(true)
        val delivered = AtomicBoolean(false)
        fun deliverOnce(outcome: TurnProtocol.RpcOutcome) {
            if (delivered.compareAndSet(false, true)) {
                timer.cancel()
                synchronized(pending) { pending.remove(id) }
                onResult(outcome)
            }
        }
        synchronized(pending) {
            pending[id] = { raw -> deliverOnce(TurnProtocol.parseRpcResponse(raw)) }
        }
        timer.schedule(
            object : TimerTask() {
                override fun run() {
                    deliverOnce(
                        TurnProtocol.RpcOutcome.Transport("timeout after ${timeoutMs}ms")
                    )
                }
            },
            timeoutMs
        )
        val payload = gson.toJson(RpcRequest(id = id, method = method, params = params))
        if (!socket.send(payload)) {
            deliverOnce(TurnProtocol.RpcOutcome.Transport("send failed"))
        }
    }

    fun sendText(text: String): Boolean = socket?.send(text) ?: false

    fun disconnect() {
        socket?.close(1000, "client close")
        socket = null
        pending.clear()
    }

    val isConnected: Boolean get() = socket != null
}

/** Resolves the effective base URL: user override in DataStore, else BuildConfig default. */
suspend fun resolveBaseUrl(context: Context, store: SettingsStore): String {
    val override = store.baseUrl.first()
    return override?.takeIf { it.isNotBlank() } ?: BuildConfig.HERMES_BASE_URL
}
