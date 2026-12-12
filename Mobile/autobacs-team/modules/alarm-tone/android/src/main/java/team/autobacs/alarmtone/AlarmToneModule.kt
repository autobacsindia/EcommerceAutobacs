package team.autobacs.alarmtone

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Notification
import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.MediaMetadataRetriever
import android.media.MediaPlayer
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.annotation.RequiresApi
import androidx.core.content.FileProvider
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

/**
 * The alarm tone a person picks from their own songs (Android only).
 *
 *   durationMs(uri)                 how long the song is
 *   preview(uri, startMs, lengthMs) play that part once (stopPreview() stops it)
 *   makeClip(uri, startMs, lengthMs) cut it to a WAV in the app's files → file:// uri
 *   setChannel(id, name, clip?, vibration, oldIds)
 *        (re)create the alarm notification channel with that sound (or the
 *        built-in alarm.wav when clip is null) and delete the old channels.
 *        A channel's sound is fixed once created, so every new tone gets a new id.
 */
class AlarmToneModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()
  private val main = Handler(Looper.getMainLooper())
  private var player: MediaPlayer? = null

  private fun stop() {
    main.removeCallbacksAndMessages(null)
    player?.let {
      try { it.stop() } catch (_: Exception) {}
      it.release()
    }
    player = null
  }

  @RequiresApi(Build.VERSION_CODES.O)
  private fun makeChannel(id: String, name: String, clip: String?, vibration: List<Double>, oldIds: List<String>) {
    val nm = context.getSystemService(NotificationManager::class.java)
    val sound: Uri = if (clip != null) {
      val file = File(Uri.parse(clip).path ?: throw IllegalArgumentException("Bad clip path"))
      if (!file.exists()) throw IllegalArgumentException("The alarm tone file is missing.")
      val u = FileProvider.getUriForFile(context, "${context.packageName}.FileSystemFileProvider", file)
      // System UI plays notification sounds: let it read the clip.
      context.grantUriPermission("com.android.systemui", u, Intent.FLAG_GRANT_READ_URI_PERMISSION)
      u
    } else {
      Uri.Builder().scheme(ContentResolver.SCHEME_ANDROID_RESOURCE).authority(context.packageName)
        .appendPath("raw").appendPath("alarm").build()
    }
    val channel = NotificationChannel(id, name, NotificationManager.IMPORTANCE_HIGH).apply {
      description = "Clock-in, clock-out, break and work-site alarms"
      setSound(
        sound,
        AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build(),
      )
      // An empty pattern = "Vibration off" in Settings.
      enableVibration(vibration.isNotEmpty())
      if (vibration.isNotEmpty()) vibrationPattern = vibration.map { it.toLong() }.toLongArray()
      setBypassDnd(true)
      lockscreenVisibility = Notification.VISIBILITY_PUBLIC
    }
    nm.createNotificationChannel(channel)
    oldIds.filter { it != id }.forEach { nm.deleteNotificationChannel(it) }
  }

  override fun definition() = ModuleDefinition {
    Name("AlarmTone")

    AsyncFunction("durationMs") { uri: String ->
      val r = MediaMetadataRetriever()
      try {
        r.setDataSource(context, Uri.parse(uri))
        r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toDoubleOrNull() ?: 0.0
      } finally {
        r.release()
      }
    }

    AsyncFunction("preview") { uri: String, startMs: Double, lengthMs: Double ->
      stop()
      val p = MediaPlayer()
      p.setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
      p.setDataSource(context, Uri.parse(uri))
      p.prepare()
      p.seekTo(startMs.toInt())
      p.start()
      player = p
      main.postDelayed({ if (player === p) stop() }, lengthMs.toLong())
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("stopPreview") {
      stop()
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("makeClip") { uri: String, startMs: Double, lengthMs: Double ->
      val dir = File(context.filesDir, "alarm-tones")
      val out = File(dir, "tone-${System.currentTimeMillis()}.wav")
      ClipMaker.make(context, Uri.parse(uri), startMs.toLong(), lengthMs.toLong(), out)
      // Keep only the new clip (the old channel goes too, in setChannel).
      dir.listFiles()?.filter { it != out }?.forEach { it.delete() }
      Uri.fromFile(out).toString()
    }

    AsyncFunction("setChannel") { id: String, name: String, clip: String?, vibration: List<Double>, oldIds: List<String> ->
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        makeChannel(id, name, clip, vibration, oldIds)
        true
      } else {
        false
      }
    }

    OnDestroy {
      main.post { stop() }
    }
  }
}
