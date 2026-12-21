package com.selena.app.data.local

import androidx.room.Dao
import androidx.room.Database
import androidx.room.Entity
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.PrimaryKey
import androidx.room.Query
import androidx.room.RoomDatabase

/**
 * Room — the single source of truth the UI reads (DESIGN-v3 §9.3).
 * Write locally first with syncStatus (PENDING / SYNCING / SYNCED / FAILED);
 * WorkManager drains the outbox when the network returns.
 */

enum class SyncStatus { PENDING, SYNCING, SYNCED, FAILED }

@Entity(tableName = "sessions")
data class SessionEntity(
    @PrimaryKey val id: String,
    val title: String,
    val updatedAt: Long,
    val syncStatus: SyncStatus = SyncStatus.SYNCED
)

@Entity(tableName = "messages")
data class MessageEntity(
    @PrimaryKey val id: String,
    val sessionId: String,
    val role: String, // user | assistant | tool | choice | status | error
    val text: String,
    val createdAt: Long,
    val syncStatus: SyncStatus = SyncStatus.SYNCED,
    /** Server-stamped owner/session — the renderer drops any item whose session_id != the open conversation (§36). */
    val ownerUserId: String? = null
)

@Entity(tableName = "usage_cache")
data class UsageCacheEntity(
    @PrimaryKey val id: Int = 1,
    val used: Long?,
    val dailyBudget: Long?,
    val bankRemaining: Long?,
    val planLabel: String?,
    /** Epoch ms of the last successful server read — the meter always shows its age, never invents quota. */
    val fetchedAt: Long
)

@Entity(tableName = "bots_cache")
data class BotEntity(
    @PrimaryKey val id: String,
    val name: String,
    val title: String?,
    val pinned: Boolean = false,
    val hidden: Boolean = false,
    val sectionId: String? = null,
    val updatedAt: Long
)

@Entity(tableName = "outbox")
data class OutboxEntity(
    @PrimaryKey val id: String,
    val kind: String, // message | cron_toggle | settings | profile
    val payloadJson: String,
    val createdAt: Long,
    val attempts: Int = 0,
    val syncStatus: SyncStatus = SyncStatus.PENDING
)

@Entity(tableName = "alarms")
data class AlarmEntity(
    @PrimaryKey(autoGenerate = true) val id: Int = 0,
    val title: String,
    val triggerAtMs: Long,
    val enabled: Boolean = true,
    val sessionId: String? = null
)

@Entity(tableName = "files_meta")
data class FileMetaEntity(
    @PrimaryKey val id: String,
    val name: String,
    val kind: String,
    val sizeBytes: Long?,
    val updatedAt: Long
)

@Dao
interface SessionDao {
    @Query("SELECT * FROM sessions ORDER BY updatedAt DESC")
    suspend fun all(): List<SessionEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(session: SessionEntity)

    @Query("SELECT * FROM sessions WHERE id = :id")
    suspend fun byId(id: String): SessionEntity?
}

@Dao
interface MessageDao {
    @Query("SELECT * FROM messages WHERE sessionId = :sessionId ORDER BY createdAt ASC")
    suspend fun forSession(sessionId: String): List<MessageEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(message: MessageEntity)

    /** Stream-accumulate: replace the in-progress assistant message's text. */
    @Query("UPDATE messages SET text = :text WHERE id = :id")
    suspend fun updateText(id: String, text: String)

    /** Turn settle: mark the queued user message SYNCED (no longer "لم تُرسل بعد"). */
    @Query("UPDATE messages SET syncStatus = :status WHERE id = :id")
    suspend fun updateSyncStatus(id: String, status: SyncStatus)

    /** Terminal failure: drop the interim (partial-stream) bubble. */
    @Query("DELETE FROM messages WHERE id = :id")
    suspend fun deleteById(id: String)
}

@Dao
interface UsageDao {
    @Query("SELECT * FROM usage_cache WHERE id = 1")
    suspend fun current(): UsageCacheEntity?

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(usage: UsageCacheEntity)
}

@Dao
interface BotDao {
    @Query("SELECT * FROM bots_cache ORDER BY pinned DESC, name ASC")
    suspend fun all(): List<BotEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertAll(bots: List<BotEntity>)

    @Query("DELETE FROM bots_cache")
    suspend fun clear()
}

@Dao
interface OutboxDao {
    @Query("SELECT * FROM outbox WHERE syncStatus IN ('PENDING','FAILED') ORDER BY createdAt ASC")
    suspend fun pending(): List<OutboxEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(item: OutboxEntity)

    @Query("DELETE FROM outbox WHERE id = :id")
    suspend fun delete(id: String)
}

@Dao
interface AlarmDao {
    @Query("SELECT * FROM alarms WHERE enabled = 1 ORDER BY triggerAtMs ASC")
    suspend fun enabled(): List<AlarmEntity>

    @Query("SELECT * FROM alarms ORDER BY triggerAtMs ASC")
    suspend fun all(): List<AlarmEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(alarm: AlarmEntity): Long

    @Query("UPDATE alarms SET enabled = :enabled WHERE id = :id")
    suspend fun setEnabled(id: Int, enabled: Boolean)

    @Query("SELECT * FROM alarms WHERE id = :id")
    suspend fun byId(id: Int): AlarmEntity?
}

@Dao
interface FileMetaDao {
    @Query("SELECT * FROM files_meta ORDER BY updatedAt DESC")
    suspend fun all(): List<FileMetaEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertAll(files: List<FileMetaEntity>)
}

@Database(
    entities = [
        SessionEntity::class, MessageEntity::class, UsageCacheEntity::class,
        BotEntity::class, OutboxEntity::class, AlarmEntity::class, FileMetaEntity::class
    ],
    version = 1,
    exportSchema = false
)
abstract class SelenaDatabase : RoomDatabase() {
    abstract fun sessionDao(): SessionDao
    abstract fun messageDao(): MessageDao
    abstract fun usageDao(): UsageDao
    abstract fun botDao(): BotDao
    abstract fun outboxDao(): OutboxDao
    abstract fun alarmDao(): AlarmDao
    abstract fun fileMetaDao(): FileMetaDao
}
