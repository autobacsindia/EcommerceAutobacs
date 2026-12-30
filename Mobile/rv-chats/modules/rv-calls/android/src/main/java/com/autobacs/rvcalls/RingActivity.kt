package com.autobacs.rvcalls

import android.Manifest
import android.app.Activity
import android.app.KeyguardManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.text.TextUtils
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import java.lang.ref.WeakReference

/**
 * The incoming call, full screen, also above the lock screen: who is calling,
 * Decline and Answer. Plain Android views, so it appears at once, without waiting
 * for the app to start, and holds nothing but the caller's name.
 */
class RingActivity : Activity() {
  private var answering = false
  private lateinit var status: TextView
  private lateinit var buttons: View

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    open = WeakReference(this)
    @Suppress("DEPRECATION")
    window.addFlags(
      WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON or
        if (Build.VERSION.SDK_INT < 27) WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON else 0,
    )
    WindowCompat.setDecorFitsSystemWindows(window, false)
    show(intent)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    show(intent)
  }

  override fun onDestroy() {
    if (open.get() === this) open.clear()
    super.onDestroy()
  }

  @Deprecated("Deprecated in Java")
  override fun onBackPressed() {
    // The call keeps ringing (or connecting); only Decline says no.
    moveTaskToBack(true)
  }

  private fun show(intent: Intent) {
    if (answering) return
    val ring = Ringer.current
    // Opened for a call that has stopped ringing meanwhile.
    if (ring == null || ring.callId != intent.getStringExtra("callId") || ring.left <= 0) {
      finishAndRemoveTask()
      return
    }
    draw(ring)
    if (intent.getBooleanExtra("answer", false)) answer(ring)
  }

  private fun answer(ring: Ring) {
    if (answering) return
    val locked = CallState.isLocked(this)
    val allowed = has(Manifest.permission.RECORD_AUDIO) && (!ring.video || has(Manifest.permission.CAMERA))
    if (locked && !allowed && Build.VERSION.SDK_INT >= 26) {
      // Android can only ask for the microphone on an unlocked phone.
      getSystemService(KeyguardManager::class.java).requestDismissKeyguard(
        this,
        object : KeyguardManager.KeyguardDismissCallback() {
          override fun onDismissSucceeded() = begin(ring, false)
        },
      )
      return
    }
    begin(ring, locked && allowed)
  }

  private fun begin(ring: Ring, locked: Boolean) {
    if (Ringer.current?.callId != ring.callId) {
      finishAndRemoveTask()
      return
    }
    answering = true
    status.text = "Connecting…"
    buttons.visibility = View.INVISIBLE
    CallState.parkAnswer(ring.callId)
    Ringer.stop(this, ring.callId)
    if (locked) {
      CallState.openOverLock(this) // this screen stays until the call is on top (CallState.windowResumed)
      CallState.main.postDelayed({ if (!isFinishing) finishAndRemoveTask() }, 20_000)
    } else {
      CallState.openApp(this)
      RvCallsModule.send("answer")
      finishAndRemoveTask()
    }
  }

  private fun has(p: String) = ContextCompat.checkSelfPermission(this, p) == PackageManager.PERMISSION_GRANTED

  // ── drawing ──

  private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()
  private fun circle(color: Int) = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(color) }

  private fun label(text: String, size: Float, alpha: Int = 255) = TextView(this).apply {
    this.text = text
    textSize = size
    setTextColor(Color.argb(alpha, 255, 255, 255))
    gravity = Gravity.CENTER
  }

  private fun draw(ring: Ring) {
    val root = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER_HORIZONTAL
      setBackgroundColor(ContextCompat.getColor(context, R.color.rvcall_bg))
    }
    ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
      val b = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
      v.setPadding(dp(24) + b.left, dp(24) + b.top, dp(24) + b.right, dp(40) + b.bottom)
      insets
    }
    root.addView(label("RV Chat", 15f, 190))
    root.addView(View(this), LinearLayout.LayoutParams(1, 0, 1f))

    val initials = ring.name.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }.take(2).joinToString("") { it.take(1).uppercase() }
    val face = label(initials, 44f).apply {
      background = circle(ContextCompat.getColor(context, R.color.rvcall_answer))
      importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
    }
    root.addView(face, LinearLayout.LayoutParams(dp(128), dp(128)).apply { bottomMargin = dp(24) })
    root.addView(label(ring.name, 30f).apply { maxLines = 2; ellipsize = TextUtils.TruncateAt.END })
    status = label(if (ring.video) "Incoming video call" else "Incoming voice call", 17f, 210)
    root.addView(status, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply { topMargin = dp(8) })
    root.addView(View(this), LinearLayout.LayoutParams(1, 0, 2f))

    val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
    row.addView(button("Decline", R.color.rvcall_decline, 135f) {
      Ringer.decline(this, ring.callId, ring.key)
      finishAndRemoveTask()
    }, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
    row.addView(button("Answer", R.color.rvcall_answer, 0f) { answer(ring) }, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
    buttons = row
    root.addView(row, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
    setContentView(root)
    window.setBackgroundDrawableResource(R.color.rvcall_bg)
  }

  private fun button(text: String, color: Int, turn: Float, press: () -> Unit) = LinearLayout(this).apply {
    orientation = LinearLayout.VERTICAL
    gravity = Gravity.CENTER_HORIZONTAL
    val icon = ImageView(context).apply {
      setImageResource(R.drawable.rvcall_phone)
      imageTintList = ColorStateList.valueOf(Color.WHITE)
      rotation = turn
      setPadding(dp(20), dp(20), dp(20), dp(20))
    }
    val round = FrameLayout(context).apply {
      background = circle(ContextCompat.getColor(context, color))
      addView(icon, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
      contentDescription = text
      isClickable = true
      isFocusable = true
      setOnClickListener { press() }
    }
    setOnClickListener { press() } // the word under it too
    isFocusable = false // one stop per button for a keyboard, and no grey box around it
    if (Build.VERSION.SDK_INT >= 26) round.defaultFocusHighlightEnabled = false
    importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
    addView(round, LinearLayout.LayoutParams(dp(76), dp(76)))
    addView(label(text, 15f).apply { importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO }, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply { topMargin = dp(10) })
  }

  companion object {
    private var open = WeakReference<RingActivity>(null)

    internal fun pending(ctx: Context, ring: Ring, answer: Boolean): PendingIntent = PendingIntent.getActivity(
      ctx, if (answer) 2 else 1,
      Intent(ctx, RingActivity::class.java)
        .setAction(if (answer) "answer" else "ring")
        .putExtra("callId", ring.callId)
        .putExtra("answer", answer)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_USER_ACTION),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

    internal fun close() = CallState.main.post { open.get()?.finishAndRemoveTask() }

    /** The ring is over. A call being answered keeps its "Connecting…" until the app covers it. */
    internal fun closeUnlessAnswering() = CallState.main.post { open.get()?.takeIf { !it.answering }?.finishAndRemoveTask() }
  }
}
