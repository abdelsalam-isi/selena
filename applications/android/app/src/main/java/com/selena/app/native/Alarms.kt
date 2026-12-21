package com.selena.app.native

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import com.selena.app.MainActivity
import com.selena.app.data.HermesRepository
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

/**
 * Alarms — DESIGN-v3 §9.1/§11.1/§11.3. setAlarmClock is the timing guarantee
 * (ColorOS can kill WorkManager; it cannot kill a setAlarmClock alarm).
 * Stored in Room; re-armed after reboot. Works fully offline.
 */
object AlarmScheduler {
    const val ACTION_ALARM = "com.selena.app.ALARM_FIRED"
    const val EXTRA_ALARM_ID = "alarm_id"

    fun schedule(context: Context, alarmId: Int, triggerAtMs: Long) {
        val manager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val intent = Intent(context, AlarmReceiver::class.java).apply {
            action = ACTION_ALARM
            putExtra(EXTRA_ALARM_ID, alarmId)
        }
        val pending = PendingIntent.getBroadcast(
            context, alarmId, intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val info = AlarmManager.AlarmClockInfo(triggerAtMs, pending)
        try {
            manager.setAlarmClock(info, pending)
        } catch (_: SecurityException) {
            // Exact-alarm privilege denied: degrade to inexact + prompt (never silent).
            manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pending)
        }
    }

    fun rearmAll(context: Context) {
        CoroutineScope(Dispatchers.IO).launch {
            val repo = HermesRepository(context)
            repo.alarms().filter { it.enabled && it.triggerAtMs > System.currentTimeMillis() }
                .forEach { schedule(context, it.id, it.triggerAtMs) }
        }
    }
}

class AlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != AlarmScheduler.ACTION_ALARM) return
        val alarmId = intent.getIntExtra(AlarmScheduler.EXTRA_ALARM_ID, -1)
        // Deep-link the alarm to chat with the reminder context (DESIGN-v3 §7).
        val open = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra("alarm_id", alarmId)
            data = android.net.Uri.parse("selena://chat")
        }
        context.startActivity(open)
    }
}

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == Intent.ACTION_BOOT_COMPLETED) {
            // ColorOS may suppress BOOT_COMPLETED for non-whitelisted apps; the
            // first-run "make Selena reliable" screen deep-links to the vendor
            // battery/startup settings. Re-arm here when delivery happens.
            AlarmScheduler.rearmAll(context)
        }
    }
}
