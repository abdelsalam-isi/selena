package com.selena.app.data.local

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import com.google.gson.Gson
import com.google.gson.reflect.TypeToken
import com.selena.app.data.HermesRepository.GatewayBinding
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map

private val Context.dataStore: DataStore<Preferences> by preferencesDataStore(name = "selena_settings")

/**
 * DataStore — local settings (DESIGN-v3 §9). Server settings sync through the
 * outbox when the connection returns; local read/write works offline.
 *
 * SECURITY NOTE (debug): the session cookie is stored here in plain text for
 * the debug APK. Release must move it to EncryptedSharedPreferences — see
 * BUILD-REPORT.md §8. The shared operator key NEVER ships in the app (§10).
 */
class SettingsStore(private val context: Context) {

    companion object {
        val KEY_SESSION_COOKIE = stringPreferencesKey("session_cookie")
        val KEY_BASE_URL = stringPreferencesKey("base_url")
        val KEY_SIGNED_IN = booleanPreferencesKey("signed_in")
        val KEY_USER_ID = stringPreferencesKey("user_id")
        val KEY_USER_LABEL = stringPreferencesKey("user_label")
        val KEY_IS_SUPER_ADMIN = booleanPreferencesKey("is_super_admin")
        val KEY_MODEL = stringPreferencesKey("model")
        val KEY_EFFORT = stringPreferencesKey("effort")
        val KEY_NOTIFICATIONS_ENABLED = booleanPreferencesKey("notifications_enabled")
        val KEY_ASSISTANT_SETUP_DONE = booleanPreferencesKey("assistant_setup_done")
        /** Phase B (DESIGN-v1.1 §2): local Room session id -> gateway
         * stored<->runtime binding, as one JSON object. The local id is NEVER
         * sent as `session_id`; only the binding's runtime id is. */
        val KEY_GATEWAY_BINDINGS = stringPreferencesKey("gateway_bindings")
    }

    val sessionCookie: Flow<String?> = context.dataStore.data.map { it[KEY_SESSION_COOKIE] }
    val baseUrl: Flow<String?> = context.dataStore.data.map { it[KEY_BASE_URL] }
    val signedIn: Flow<Boolean> = context.dataStore.data.map { it[KEY_SIGNED_IN] ?: false }
    val userId: Flow<String?> = context.dataStore.data.map { it[KEY_USER_ID] }
    val userLabel: Flow<String?> = context.dataStore.data.map { it[KEY_USER_LABEL] }
    val isSuperAdmin: Flow<Boolean> = context.dataStore.data.map { it[KEY_IS_SUPER_ADMIN] ?: false }
    val model: Flow<String> = context.dataStore.data.map { it[KEY_MODEL] ?: "DeepSeek V4 · Flash" }
    val effort: Flow<String> = context.dataStore.data.map { it[KEY_EFFORT] ?: "Med" }

    suspend fun saveSession(cookie: String?, userId: String?, label: String?, superAdmin: Boolean) {
        context.dataStore.edit {
            if (cookie == null) it.remove(KEY_SESSION_COOKIE) else it[KEY_SESSION_COOKIE] = cookie
            if (userId == null) it.remove(KEY_USER_ID) else it[KEY_USER_ID] = userId
            if (label == null) it.remove(KEY_USER_LABEL) else it[KEY_USER_LABEL] = label
            it[KEY_IS_SUPER_ADMIN] = superAdmin
            it[KEY_SIGNED_IN] = cookie != null
        }
    }

    suspend fun saveBaseUrl(url: String) {
        context.dataStore.edit { it[KEY_BASE_URL] = url }
    }

    suspend fun saveModel(model: String, effort: String) {
        context.dataStore.edit { it[KEY_MODEL] = model; it[KEY_EFFORT] = effort }
    }

    private val bindingsType = object : TypeToken<Map<String, GatewayBinding>>() {}.type
    private val gson = Gson()

    private suspend fun readBindings(): MutableMap<String, GatewayBinding> {
        val raw = context.dataStore.data.first()[KEY_GATEWAY_BINDINGS] ?: return mutableMapOf()
        return runCatching {
            gson.fromJson<Map<String, GatewayBinding>>(raw, bindingsType)?.toMutableMap()
        }.getOrNull() ?: mutableMapOf()
    }

    /** Stored<->runtime binding for one local Room session id, or null. */
    suspend fun gatewayBinding(localSessionId: String): GatewayBinding? =
        readBindings()[localSessionId]

    suspend fun saveGatewayBinding(localSessionId: String, binding: GatewayBinding) {
        val all = readBindings()
        all[localSessionId] = binding
        context.dataStore.edit { it[KEY_GATEWAY_BINDINGS] = gson.toJson(all) }
    }

    suspend fun clearGatewayBinding(localSessionId: String) {
        val all = readBindings()
        if (all.remove(localSessionId) != null) {
            context.dataStore.edit { it[KEY_GATEWAY_BINDINGS] = gson.toJson(all) }
        }
    }

    suspend fun clearSession() {
        context.dataStore.edit {
            it.remove(KEY_SESSION_COOKIE)
            it.remove(KEY_USER_ID)
            it.remove(KEY_USER_LABEL)
            it[KEY_IS_SUPER_ADMIN] = false
            it[KEY_SIGNED_IN] = false
        }
    }
}
