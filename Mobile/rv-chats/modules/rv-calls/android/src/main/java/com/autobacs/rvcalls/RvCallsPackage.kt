package com.autobacs.rvcalls

import android.app.Activity
import android.content.Context
import android.os.Bundle
import expo.modules.core.interfaces.Package
import expo.modules.core.interfaces.ReactActivityLifecycleListener

/** Follows the app's window: on screen or not, and allowed above the lock screen or not. */
class RvCallsPackage : Package {
  override fun createReactActivityLifecycleListeners(activityContext: Context): List<ReactActivityLifecycleListener> = listOf(
    object : ReactActivityLifecycleListener {
      override fun onCreate(activity: Activity, savedInstanceState: Bundle?) = CallState.windowCreated(activity)
      override fun onResume(activity: Activity) = CallState.windowResumed(activity)
      override fun onPause(activity: Activity) {
        CallState.appOnScreen = false
      }
      override fun onDestroy(activity: Activity) = CallState.windowGone(activity)
    },
  )
}
