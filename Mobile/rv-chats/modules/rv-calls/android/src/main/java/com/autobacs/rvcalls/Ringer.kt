package com.autobacs.rvcalls

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import androidx.core.content.ContextCompat
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import org.json.JSONObject

internal data class Ring(val callId: String, val name: String, val video: Boolean, val key: String, val until: Long) {
  val left get() = until - SystemClock.elapsedRealtime()
}

/**
 * The incoming call while the app is not on screen: a call notification that
 * rings, and that Android opens full screen (RingActivity) on a locked phone.
 *
 * It stops on whichever comes first: the server's "ring is over" push, the
 * server saying so when asked (every 3 s), or the end of the ring's 30 seconds,
 * which Android itself enforces even if this process has been killed.
 */
internal object Ringer {
  const val TAG = "RvCalls"
  /** The app's own channel (src/push/push.ts), so the person's sound choice holds. */
  const val CHANNEL = "call_ring"
  private const val NOTIFICATION = 7001
  private const val MAX_RING_MS = 60_000L
  private const val ASK_EVERY_MS = 3_000L
  private val CALL_ID = Regex("^[a-f0-9]{24}$", RegexOption.IGNORE_CASE)

  @Volatile var current: Ring? = null
    private set
  private val over = object : LinkedHashMap<String, Unit>() {
    override fun removeEldestEntry(eldest: Map.Entry<String, Unit>) = size > 30
  }
  private val worker = Executors.newSingleThreadScheduledExecutor()

  /**
   * A ring arrived (on Firebase's own thread). True = dealt with here; false =
   * let the ordinary notification show, exactly as on an older app.
   */
  fun incoming(ctx: Context, data: JSONObject, sentAt: Long): Boolean {
    val id = data.optString("callId")
    val key = data.optString("ringKey")
    val api = CallState.apiUrl(ctx) ?: return false
    if (!CALL_ID.matches(id) || key.isEmpty()) return false
    if (isOver(id) || current?.callId == id) return true

    val ringMs = data.optLong("ringMs", 30_000L).coerceIn(1_000L, MAX_RING_MS)
    // Ask first: a push that was held up must not ring for a call that has ended.
    val left = when (val answer = ask(api, id, key)) {
      null -> ringMs - (System.currentTimeMillis() - sentAt).coerceAtLeast(0) // no network: go by when it was sent
      else -> if (answer.optBoolean("ringing")) answer.optLong("ringMs", ringMs) else 0L
    }.coerceAtMost(MAX_RING_MS)
    if (left < 1_000L || isOver(id)) return true

    if (CallState.appOnScreen) {
      RvCallsModule.send("ring") // the app shows its own call screen
      return true
    }
    if (!NotificationManagerCompat.from(ctx).areNotificationsEnabled()) return true
    val ring = Ring(id, data.optString("callerName").ifBlank { "A colleague" }, data.optString("media") == "video", key, SystemClock.elapsedRealtime() + left)
    current = ring
    try {
      NotificationManagerCompat.from(ctx).notify(NOTIFICATION, notification(ctx, ring))
    } catch (e: Exception) {
      Log.w(TAG, "ring notification refused", e)
      current = null
      return false
    }
    watch(ctx.applicationContext, ring)
    return true
  }

  /** The ring stopped, for any reason. Safe to call twice, and before the ring arrives. */
  fun stop(ctx: Context, callId: String?) {
    val id = callId ?: current?.callId ?: return
    synchronized(over) { over[id] = Unit }
    if (current?.callId != id) return
    current = null
    NotificationManagerCompat.from(ctx).cancel(NOTIFICATION)
    RingActivity.closeUnlessAnswering()
  }

  private fun isOver(id: String) = synchronized(over) { over.containsKey(id) }

  private fun watch(ctx: Context, ring: Ring) {
    worker.schedule({
      if (current?.callId == ring.callId) {
        val api = CallState.apiUrl(ctx)
        val answer = if (api != null && ring.left > 0) ask(api, ring.callId, ring.key) else null
        if (ring.left <= 0 || (answer != null && !answer.optBoolean("ringing"))) stop(ctx, ring.callId) else watch(ctx, ring)
      }
    }, ASK_EVERY_MS.coerceAtMost(ring.left.coerceAtLeast(0)), TimeUnit.MILLISECONDS)
  }

  /** "Decline" without opening the app. [done] runs when the server has been told, or could not be. */
  fun decline(ctx: Context, callId: String, key: String, done: () -> Unit = {}) {
    val app = ctx.applicationContext
    stop(app, callId)
    val api = CallState.apiUrl(app)
    Thread {
      if (api != null) for (wait in longArrayOf(0, 700, 1500)) {
        Thread.sleep(wait)
        if (post(api, callId, key, "decline") != null) break
      }
      done()
    }.start()
  }

  private fun ask(api: String, id: String, key: String) = post(api, id, key, "state")

  /** The server's answer, or null when it could not be reached. A 404 means "no such ring". */
  private fun post(api: String, id: String, key: String, what: String): JSONObject? = try {
    val c = URL("$api/chat/calls/$id/ring/$what").openConnection() as HttpURLConnection
    try {
      c.requestMethod = "POST"
      c.connectTimeout = 2500
      c.readTimeout = 2500
      c.instanceFollowRedirects = false
      c.doOutput = true
      c.setRequestProperty("Authorization", "Bearer $key")
      c.setRequestProperty("Content-Type", "application/json")
      c.setRequestProperty("X-Client", "rv-chats")
      c.outputStream.use { it.write("{}".toByteArray()) }
      when (c.responseCode) {
        200 -> JSONObject(c.inputStream.bufferedReader().use { it.readText() })
        404 -> JSONObject()
        else -> null
      }
    } finally {
      c.disconnect()
    }
  } catch (e: Exception) {
    Log.i(TAG, "ring/$what not reached: ${e.javaClass.simpleName}")
    null
  }

  private fun notification(ctx: Context, ring: Ring): Notification {
    ensureChannel(ctx)
    val open = RingActivity.pending(ctx, ring, answer = false)
    val decline = PendingIntent.getBroadcast(
      ctx, 3,
      Intent(ctx, DeclineReceiver::class.java).putExtra("callId", ring.callId).putExtra("key", ring.key),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    val who = Person.Builder().setName(ring.name).setImportant(true).build()
    return NotificationCompat.Builder(ctx, CHANNEL)
      .setSmallIcon(R.drawable.rvcall_phone)
      .setColor(ContextCompat.getColor(ctx, R.color.rvcall_accent))
      .setContentTitle(ring.name)
      .setContentText(if (ring.video) "Incoming video call" else "Incoming voice call")
      .setStyle(NotificationCompat.CallStyle.forIncomingCall(who, decline, RingActivity.pending(ctx, ring, answer = true)).setIsVideo(ring.video))
      .setCategory(NotificationCompat.CATEGORY_CALL)
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setContentIntent(open)
      .setFullScreenIntent(open, true)
      .setOngoing(true)
      .setAutoCancel(false)
      .setTimeoutAfter(ring.left.coerceAtLeast(1))
      .build()
  }

  /** The app makes this channel at sign-in; this is the same one, for a phone where it is missing. */
  private fun ensureChannel(ctx: Context) {
    if (Build.VERSION.SDK_INT < 26) return
    val nm = ctx.getSystemService(NotificationManager::class.java)
    if (nm.getNotificationChannel(CHANNEL) != null) return
    val sound = Uri.parse("android.resource://${ctx.packageName}/raw/ring")
    nm.createNotificationChannel(
      NotificationChannel(CHANNEL, "Incoming calls", NotificationManager.IMPORTANCE_HIGH).apply {
        description = "Rings when a colleague calls you on RV Chat"
        setSound(sound, AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE).build())
        vibrationPattern = longArrayOf(0, 1000, 1000, 1000, 1000, 1000, 1000, 1000)
        enableVibration(true)
        lockscreenVisibility = Notification.VISIBILITY_PUBLIC
      },
    )
  }
}

/** "Decline" on the notification. The app stays closed. */
class DeclineReceiver : BroadcastReceiver() {
  override fun onReceive(ctx: Context, intent: Intent) {
    val id = intent.getStringExtra("callId") ?: return
    val key = intent.getStringExtra("key") ?: return
    val pending = goAsync()
    Ringer.decline(ctx, id, key) { pending.finish() }
  }
}
