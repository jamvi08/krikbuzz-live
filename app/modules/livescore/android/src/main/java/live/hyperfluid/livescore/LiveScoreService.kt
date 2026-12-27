package live.hyperfluid.livescore

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.graphics.drawable.Icon
import android.os.Build
import android.os.Handler
import android.os.Looper
import org.json.JSONObject

private const val CHANNEL = "score"
private const val CARD = 1
private const val STOP = "stop"
private const val URL = "url"
private const val SNAPSHOT = "snapshot"
private const val LIME = 0xFF678802.toInt()
private const val INK = 0xFF00082E.toInt()

/** How long the result stays, in milliseconds. */
private const val AFTERWARDS = 60 * 60_000L

/**
 * The score on the lock screen: one card that changes with every ball, without a sound and without
 * popping up. The fan starts it in the settings, and stops it there or on the card. On Android 16 and
 * newer it is a Live Update, which the system shows at the top. It ends by itself after the match.
 *
 * It has to be a foreground service, or Android would stop it soon after the app is left.
 */
class LiveScoreService : Service() {
  private val handler = Handler(Looper.getMainLooper())
  private val manager by lazy { getSystemService(NotificationManager::class.java) }
  private var line: Line? = null
  private var score: Score? = null

  /** Why nothing is happening, such as rain. */
  private var pause: String? = null
  private var lost = false

  /** The match was still on when this card saw it. Between two matches it waits for the next one. */
  private var played = false

  override fun onBind(intent: Intent?) = null

  override fun onCreate() {
    super.onCreate()
    running = this
    // Quiet, but not `LOW`: the lock screen may hide what is less important than this.
    manager.createNotificationChannel(NotificationChannel(CHANNEL, "Live score", NotificationManager.IMPORTANCE_DEFAULT).apply {
      description = "One card with the score, on the lock screen too"
      setSound(null, null)
      enableVibration(false)
      setShowBadge(false)
      lockscreenVisibility = Notification.VISIBILITY_PUBLIC
    })
    registerReceiver(screenOn, IntentFilter(Intent.ACTION_SCREEN_ON))
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent == null || intent.action == STOP) {
      end()
      return START_NOT_STICKY
    }
    line?.close()
    line = Line(intent.getStringExtra(URL)!!, handler, ::hear) {
      lost = true
      show()
    }
    score = Score(JSONObject(intent.getStringExtra(SNAPSHOT)!!))
    val type = if (Build.VERSION.SDK_INT >= 34) ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE else 0
    if (Build.VERSION.SDK_INT >= 34) startForeground(CARD, card(), type) else startForeground(CARD, card())
    show()
    if (!inFront) line?.open()
    tell(true)
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    line?.close()
    handler.removeCallbacksAndMessages(null)
    unregisterReceiver(screenOn)
    running = null
    tell(false)
    super.onDestroy()
  }

  /** What the app knows, while it is open. */
  internal fun feed(snapshot: JSONObject) {
    score = Score(snapshot)
    pause = null
    lost = false
    show()
  }

  internal fun moved(toFront: Boolean) {
    if (toFront) line?.close() else line?.open()
  }

  /** Messages of the server: see ServerMessage in web/src/types.ts. */
  private fun hear(message: JSONObject) {
    lost = false
    when (message.getString("type")) {
      "snapshot" -> score = Score(message)
      // The first ball of an innings, or one that is missing: only a new snapshot helps.
      "ball" -> if (score?.add(message) != true) return line?.open() ?: Unit
      "status" -> {
        val phase = message.getString("phase")
        if (phase == "off") return end()
        pause = if (phase == "paused") "Play has stopped. ${message.optString("note")}".trim() else null
      }
      else -> return
    }
    show()
  }

  private fun show() {
    val over = score?.result != null
    if (!over) played = true
    if (over && played) return finish()
    manager.notify(CARD, card())
  }

  /** The match is over: the card becomes an ordinary notification with the result. */
  private fun finish() {
    val result = card(last = true)
    stopForeground(STOP_FOREGROUND_REMOVE)
    manager.notify(CARD + 1, result)
    stopSelf()
  }

  private fun end() {
    stopForeground(STOP_FOREGROUND_REMOVE)
    stopSelf()
  }

  private fun card(last: Boolean = false): Notification {
    val score = score!!
    val words = listOfNotNull(pause ?: score.situation, score.lately.ifEmpty { null }).joinToString("\n")
    val open = packageManager.getLaunchIntentForPackage(packageName)
    val builder = Notification.Builder(this, CHANNEL)
      .setSmallIcon(R.drawable.livescore_ball)
      .setColor(LIME)
      .setContentTitle(score.title)
      .setContentText(words)
      .setSubText(if (lost) "No connection" else score.teams)
      .setShowWhen(false)
      .setOnlyAlertOnce(true)
      .setVisibility(Notification.VISIBILITY_PUBLIC)
      .setCategory(if (Build.VERSION.SDK_INT >= 36) Notification.CATEGORY_PROGRESS else Notification.CATEGORY_STATUS)
      .setContentIntent(PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE))
    if (last) return builder.setStyle(Notification.BigTextStyle().bigText(words)).setAutoCancel(true).setTimeoutAfter(AFTERWARDS).build()

    // Swiping the card away means the same as its button.
    val stop = PendingIntent.getService(this, 0, Intent(this, LiveScoreService::class.java).setAction(STOP), PendingIntent.FLAG_IMMUTABLE)
    builder.setOngoing(true).setDeleteIntent(stop).addAction(Notification.Action.Builder(null as Icon?, "Stop", stop).build())
    if (Build.VERSION.SDK_INT >= 31) builder.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
    if (Build.VERSION.SDK_INT >= 36) {
      builder.setStyle(progress(score)).setShortCriticalText(score.short)
      builder.extras.putBoolean("android.requestPromotedOngoing", true) // Notification.EXTRA_REQUEST_PROMOTED_ONGOING, new in 36.1
    } else {
      builder.setStyle(Notification.BigTextStyle().bigText(words)).setProgress(score.all, score.balls, false)
    }
    return builder.build()
  }

  /** The innings as a line that the ball runs along, with a mark where the last wickets fell. */
  @androidx.annotation.RequiresApi(36)
  private fun progress(score: Score) = Notification.ProgressStyle()
    .setProgressTrackerIcon(Icon.createWithResource(this, R.drawable.livescore_tracker))
    .setProgressSegments(listOf(Notification.ProgressStyle.Segment(score.all).setColor(LIME)))
    .setProgressPoints(score.fallen.filter { it in 1 until score.all }.distinct().takeLast(4).map { Notification.ProgressStyle.Point(it).setColor(INK) })
    .setProgress(score.balls)

  private val screenOn = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      if (!inFront) line?.wake()
    }
  }

  internal companion object {
    var running: LiveScoreService? = null
      private set

    /** The app is open, so it feeds the card itself. */
    var inFront = true
      set(value) {
        if (field == value) return
        field = value
        running?.moved(value)
      }

    var tell: (Boolean) -> Unit = {}

    fun start(context: Context, url: String, snapshot: String) {
      context.startForegroundService(Intent(context, LiveScoreService::class.java).putExtra(URL, url).putExtra(SNAPSHOT, snapshot))
    }

    fun stop() {
      running?.end()
    }
  }
}
