package com.autobacs.rvcalls

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.Person
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat

/**
 * Keeps a call alive with the screen off or another app open: the microphone
 * stays allowed, the processor stays awake, the app's timers keep running
 * (RvCallsModule.keepTimers), and a "call in progress" notification returns to
 * the call or ends it.
 *
 * It ends with the call. If the app stops saying the call is on (beat) for a
 * minute, it ends by itself; if the process dies, Android takes the service, the
 * microphone and the notification away with it, and does not restart them.
 */
class CallService : Service() {
  private var wake: PowerManager.WakeLock? = null
  private val watchdog = object : Runnable {
    override fun run() {
      if (SystemClock.elapsedRealtime() - lastBeat > SILENT_MS) {
        Log.w(Ringer.TAG, "call went silent, letting go")
        RvCallsModule.send("hangup")
        end()
      } else {
        hold()
        CallState.checkUnlocked(this@CallService) // in case a phone never sends its "unlocked" signal
        CallState.main.postDelayed(this, 15_000)
      }
    }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == HANG_UP) {
      RvCallsModule.send("hangup")
      // The app ends the call and stops this. If it cannot, do not stay for ever.
      CallState.main.postDelayed({ end() }, 5_000)
      return START_NOT_STICKY
    }
    val name = intent?.getStringExtra("name").orEmpty().ifBlank { "Your colleague" }
    val video = intent?.getBooleanExtra("video", false) == true
    val since = intent?.getLongExtra("since", 0L) ?: 0L
    try {
      var types = 0
      if (Build.VERSION.SDK_INT >= 30) {
        types = ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
        if (video && has(Manifest.permission.CAMERA)) types = types or ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA
      }
      ServiceCompat.startForeground(this, NOTIFICATION, notification(name, video, since), types)
    } catch (e: Exception) {
      // Without it the call still works while the app is open, as before.
      Log.w(Ringer.TAG, "call service refused", e)
      end()
      return START_NOT_STICKY
    }
    running = true
    hold()
    CallState.main.removeCallbacks(watchdog)
    CallState.main.postDelayed(watchdog, 15_000)
    return START_NOT_STICKY
  }

  /** The app was swiped away: the call ends, it does not carry on unseen. */
  override fun onTaskRemoved(rootIntent: Intent?) {
    // Our own window swap when a call is answered on the lock screen also lands here.
    if (CallState.overLock) return
    RvCallsModule.send("hangup")
    CallState.main.postDelayed({ end() }, 2_000)
  }

  override fun onDestroy() {
    running = false
    CallState.main.removeCallbacks(watchdog)
    wake?.takeIf { it.isHeld }?.release()
    wake = null
    super.onDestroy()
    CallState.leaveLock() // the call is over: never stay above the lock screen
  }

  private fun end() {
    ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
    stopSelf()
  }

  /** Released by itself shortly after the last renewal, whatever happens to the app. */
  private fun hold() {
    val w = wake ?: getSystemService(PowerManager::class.java)
      .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "rvchat:call").apply { setReferenceCounted(false) }.also { wake = it }
    w.acquire(60_000)
  }

  private fun has(p: String) = ContextCompat.checkSelfPermission(this, p) == PackageManager.PERMISSION_GRANTED

  private fun notification(name: String, video: Boolean, since: Long): Notification {
    if (Build.VERSION.SDK_INT >= 26) {
      getSystemService(NotificationManager::class.java).createNotificationChannel(
        NotificationChannel(CHANNEL, "Call in progress", NotificationManager.IMPORTANCE_DEFAULT).apply {
          description = "Shown while you are in a call"
          setSound(null, null)
          enableVibration(false)
        },
      )
    }
    val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    val back = packageManager.getLaunchIntentForPackage(packageName)?.let { PendingIntent.getActivity(this, 11, it, flags) }
    val hangUp = PendingIntent.getService(this, 12, Intent(this, CallService::class.java).setAction(HANG_UP), flags)
    val who = Person.Builder().setName(name).setImportant(true).build()
    return NotificationCompat.Builder(this, CHANNEL)
      .setSmallIcon(R.drawable.rvcall_phone)
      .setColor(ContextCompat.getColor(this, R.color.rvcall_accent))
      .setContentTitle(name)
      .setContentText(if (since > 0) (if (video) "Video call in progress" else "Voice call in progress") else "Calling…")
      .setStyle(NotificationCompat.CallStyle.forOngoingCall(who, hangUp).setIsVideo(video))
      .setCategory(NotificationCompat.CATEGORY_CALL)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setContentIntent(back)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setShowWhen(since > 0)
      .apply { if (since > 0) setWhen(since).setUsesChronometer(true) }
      .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
      .build()
  }

  companion object {
    private const val CHANNEL = "call_ongoing"
    private const val NOTIFICATION = 7002
    private const val HANG_UP = "hangup"
    private const val SILENT_MS = 60_000L

    @Volatile internal var running = false
      private set
    @Volatile private var lastBeat = 0L

    internal fun beat() {
      lastBeat = SystemClock.elapsedRealtime()
    }

    /** Starts it, or updates what it shows. Only works while the app is on screen, which it is. */
    internal fun show(ctx: Context, name: String, video: Boolean, since: Long): Boolean = try {
      beat()
      ctx.startService(
        Intent(ctx, CallService::class.java).putExtra("name", name).putExtra("video", video).putExtra("since", since),
      ) != null
    } catch (e: Exception) {
      Log.w(Ringer.TAG, "call service not started", e)
      false
    }

    internal fun stop(ctx: Context) {
      ctx.stopService(Intent(ctx, CallService::class.java))
    }
  }
}
