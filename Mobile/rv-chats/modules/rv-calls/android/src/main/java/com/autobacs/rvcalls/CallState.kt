package com.autobacs.rvcalls

import android.app.Activity
import android.app.KeyguardManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.View
import android.view.WindowManager
import androidx.core.content.ContextCompat
import java.lang.ref.WeakReference

/**
 * What the native call pieces share while the app's process lives.
 *
 * "Over the lock" = a call was answered on a locked phone. The app's window may
 * then show above the lock screen, and the JavaScript draws the call and nothing
 * else (CallProvider does not even mount the chats). That permission is given only
 * to a window created for this call, and is taken back the moment the call ends,
 * the phone is unlocked, or the call does not appear in time.
 */
internal object CallState {
  private const val PREFS = "rv-calls"
  private const val SHOW_WITHIN_MS = 30_000L
  const val ANSWER_GOOD_FOR_MS = 45_000L

  val main = Handler(Looper.getMainLooper())

  @Volatile var appOnScreen = false
  private var window = WeakReference<Activity>(null)
  private var whenGone: (() -> Unit)? = null

  // ── settings from the app ──

  /** Set while someone is signed in; null = calls ring the ordinary way. */
  fun apiUrl(ctx: Context): String? = prefs(ctx).getString("apiUrl", null)

  fun setApiUrl(ctx: Context, url: String?) = prefs(ctx).edit().putString("apiUrl", url).apply()

  private fun prefs(ctx: Context) = ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  // ── "Answer" pressed, waiting for the app to act on it ──

  private var answered: Pair<String, Long>? = null

  @Synchronized
  fun parkAnswer(callId: String) {
    answered = callId to SystemClock.elapsedRealtime()
  }

  @Synchronized
  fun takeAnswer(): String? {
    val a = answered ?: return null
    answered = null
    return if (SystemClock.elapsedRealtime() - a.second <= ANSWER_GOOD_FOR_MS) a.first else null
  }

  // ── the app's window ──

  fun isLocked(ctx: Context) = ctx.getSystemService(KeyguardManager::class.java)?.isKeyguardLocked == true

  fun windowCreated(activity: Activity) {
    window = WeakReference(activity)
    if (overLock) showOverLock(activity, true)
  }

  fun windowGone(activity: Activity) {
    if (window.get() === activity) window.clear()
    whenGone?.invoke()
  }

  fun windowResumed(activity: Activity) {
    appOnScreen = true
    if (overLock) RingActivity.close()
  }

  fun openApp(ctx: Context) {
    val intent = ctx.packageManager.getLaunchIntentForPackage(ctx.packageName) ?: return
    ctx.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
  }

  // ── over the lock ──

  @Volatile var overLock = false
    private set
  private var unlocks: BroadcastReceiver? = null
  private val gaveUp = Runnable { if (!CallService.running) leaveLock() }

  /**
   * Opens the app above the lock screen for a call just answered. A window that
   * was already open (with a chat, or a photo, on it) is closed first: only a
   * fresh one, which starts with the call, is ever allowed above the lock.
   */
  fun openOverLock(ctx: Context) {
    val app = ctx.applicationContext
    overLock = true
    RvCallsModule.send("lock") // an app already running takes its screens down at once
    if (unlocks == null) {
      unlocks = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) = checkUnlocked(c)
      }.also {
        // "Exported", because SystemUI sends this one and Android withholds an app-sent
        // broadcast from a private receiver. Only the system is allowed to send it.
        ContextCompat.registerReceiver(app, it, IntentFilter(Intent.ACTION_USER_PRESENT), ContextCompat.RECEIVER_EXPORTED)
      }
    }
    main.removeCallbacks(gaveUp)
    main.postDelayed(gaveUp, SHOW_WITHIN_MS)
    val old = window.get()
    if (old == null) {
      openApp(ctx)
      return
    }
    var opened = false
    val open = {
      if (!opened) {
        opened = true
        whenGone = null
        openApp(ctx)
      }
    }
    whenGone = open
    old.finishAndRemoveTask()
    main.postDelayed(open, 1500)
  }

  /** The call is over (or never came up): back behind the lock. */
  fun leaveLock() {
    if (!overLock) return
    forget()
    val a = window.get()
    if (a != null) {
      if (isLocked(a)) {
        // Nothing of the app may be seen in the moment before the lock screen returns.
        a.window.decorView.visibility = View.INVISIBLE
        showOverLock(a, false)
        a.moveTaskToBack(true)
        // By then it is behind the lock screen anyway.
        main.postDelayed({ a.window.decorView.visibility = View.VISIBLE }, 1500)
      } else {
        showOverLock(a, false)
      }
    }
    RingActivity.close()
    RvCallsModule.send("lock")
  }

  /** The phone was unlocked: the app is an ordinary app again, its App lock included. */
  fun checkUnlocked(ctx: Context) {
    if (overLock && !isLocked(ctx)) unlocked()
  }

  private fun unlocked() {
    if (!overLock) return
    forget()
    window.get()?.let { showOverLock(it, false) }
    RvCallsModule.send("lock")
  }

  private fun forget() {
    overLock = false
    main.removeCallbacks(gaveUp)
  }

  private fun showOverLock(a: Activity, on: Boolean) {
    if (Build.VERSION.SDK_INT >= 27) {
      a.setShowWhenLocked(on)
      a.setTurnScreenOn(on)
    } else {
      @Suppress("DEPRECATION")
      val flags = WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
      if (on) a.window.addFlags(flags) else a.window.clearFlags(flags)
    }
  }
}
