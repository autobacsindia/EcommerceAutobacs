package com.autobacs.rvcalls

import android.util.Log
import com.google.firebase.messaging.RemoteMessage
import expo.modules.notifications.service.ExpoFirebaseMessagingService
import org.json.JSONObject

/** Picks calls out of the app's pushes; everything else goes on to expo-notifications untouched. */
class RvMessagingService : ExpoFirebaseMessagingService() {
  override fun onMessageReceived(remoteMessage: RemoteMessage) {
    val handled = try {
      val data = remoteMessage.data["body"]?.let { JSONObject(it) }
      when (data?.optString("type")) {
        "call" -> Ringer.incoming(this, data, remoteMessage.sentTime.takeIf { it > 0 } ?: System.currentTimeMillis())
        "call_over" -> {
          Ringer.stop(this, data.optString("callId"))
          true
        }
        else -> false
      }
    } catch (e: Exception) {
      Log.w(Ringer.TAG, "call push not understood", e)
      false
    }
    if (!handled) super.onMessageReceived(remoteMessage)
  }
}
