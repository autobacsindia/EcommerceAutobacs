package com.autobacs.rvcalls

import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.util.Log
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.lang.ref.WeakReference

/** The app's side of the native call pieces (src/calls/nativeCalls.ts). */
class RvCallsModule : Module() {
  private val ctx: Context get() = requireNotNull(appContext.reactContext).applicationContext
  private var timers: Int? = null

  override fun definition() = ModuleDefinition {
    Name("RvCalls")
    Events(EVENT)

    OnCreate { live = WeakReference(this@RvCallsModule) }
    OnDestroy {
      if (live.get() === this@RvCallsModule) live.clear()
      // The JavaScript is going away (an update restarting the app): so is its call.
      appContext.reactContext?.let { CallService.stop(it) }
    }

    /** Signed in: draw incoming calls natively, asking this server. null = the ordinary way. */
    Function("configure") { apiUrl: String? -> CallState.setApiUrl(ctx, apiUrl) }

    /** The call whose "Answer" was pressed, once. */
    Function("takeAnswer") { CallState.takeAnswer() }

    Function("isOverLock") { CallState.overLock }
    AsyncFunction("leaveLock") { CallState.leaveLock() }.runOnQueue(Queues.MAIN)

    /** The app is showing this call itself now (or it is over). */
    Function("stopRing") { callId: String -> Ringer.stop(ctx, callId) }

    AsyncFunction("showCall") { name: String, video: Boolean, since: Double ->
      val ok = CallService.show(ctx, name, video, since.toLong())
      if (ok) keepTimers(true)
      ok
    }.runOnQueue(Queues.MAIN)
    Function("beat") { CallService.beat() }
    AsyncFunction("endCall") {
      keepTimers(false)
      CallService.stop(ctx)
    }.runOnQueue(Queues.MAIN)

    /** May Android open a call full screen on a locked phone? A switch only on Android 14 and later. */
    Function("fullScreen") {
      when {
        Build.VERSION.SDK_INT < 34 -> "on"
        ctx.getSystemService(NotificationManager::class.java).canUseFullScreenIntent() -> "on"
        else -> "off"
      }
    }
    AsyncFunction("openFullScreenSettings") {
      if (Build.VERSION.SDK_INT >= 34) {
        ctx.startActivity(
          Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:${ctx.packageName}"))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
      }
    }.runOnQueue(Queues.MAIN)
  }

  /**
   * React Native stops every JavaScript timer when the app leaves the screen,
   * unless a "headless task" is running. A call needs its timers (the heartbeat
   * the server ends the call without), so one runs for as long as the call does.
   */
  private fun keepTimers(on: Boolean) {
    try {
      val react = appContext.reactContext as? ReactContext ?: return
      val tasks = HeadlessJsTaskContext.getInstance(react)
      val id = timers
      if (on && (id == null || !tasks.isTaskRunning(id))) {
        timers = tasks.startTask(HeadlessJsTaskConfig(TASK, Arguments.createMap(), 0, true))
      } else if (!on && id != null) {
        timers = null
        if (tasks.isTaskRunning(id)) tasks.finishTask(id)
      }
    } catch (e: Exception) {
      Log.w(Ringer.TAG, "timers", e)
    }
  }

  companion object {
    private const val EVENT = "call"
    /** Registered in src/calls/nativeCalls.ts. */
    private const val TASK = "RvCall"
    private var live = WeakReference<RvCallsModule>(null)

    /** what: ring | answer | hangup | lock. Nothing happens when the app is not running. */
    internal fun send(what: String) {
      try {
        live.get()?.sendEvent(EVENT, mapOf("what" to what))
      } catch (e: Exception) {
        Log.w(Ringer.TAG, "event $what", e)
      }
    }
  }
}
