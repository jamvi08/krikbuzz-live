package live.hyperfluid.livescore

import android.os.Handler
import android.os.SystemClock
import java.util.concurrent.TimeUnit
import kotlin.math.min
import kotlin.random.Random
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject

/** The server sends something every few seconds. After this long without a word the connection is dead. */
private const val SILENCE = 10_000L
private const val LONGEST_WAIT = 30_000L

/** The card's own connection to the match, for when the app is in the background. It comes back by itself. */
internal class Line(private val url: String, private val handler: Handler, private val hear: (JSONObject) -> Unit, private val lost: () -> Unit) {
  private val client by lazy { OkHttpClient.Builder().connectTimeout(8, TimeUnit.SECONDS).build() }
  private var socket: WebSocket? = null
  private var tries = 0
  private var heardAt = 0L

  /** Starts again from a new snapshot. */
  fun open() {
    close()
    heardAt = now()
    lateinit var mine: WebSocket
    fun ours(work: () -> Unit) = handler.post { if (socket === mine) work() }
    mine = client.newWebSocket(Request.Builder().url(url).build(), object : WebSocketListener() {
      override fun onMessage(webSocket: WebSocket, text: String) {
        val message = JSONObject(text)
        ours {
          heardAt = now()
          tries = 0
          hear(message)
        }
      }

      override fun onClosing(webSocket: WebSocket, code: Int, reason: String) = ours(::again).let {}
      override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = ours(::again).let {}
    })
    socket = mine
    handler.postDelayed(check, SILENCE)
  }

  fun close() {
    handler.removeCallbacks(check)
    handler.removeCallbacks(retry)
    socket?.cancel()
    socket = null
  }

  /** The fan looks at the screen. While the phone slept nobody may have noticed that the line was dead. */
  fun wake() {
    if (now() - heardAt > SILENCE / 2) open()
  }

  /** Waits longer every time, and never exactly as long as all the others. */
  private fun again() {
    close()
    lost()
    val wait = min(LONGEST_WAIT, 1000L shl min(tries++, 5))
    handler.postDelayed(retry, wait / 2 + Random.nextLong(wait / 2))
  }

  private val retry = Runnable { open() }
  private val check: Runnable = object : Runnable {
    override fun run() {
      val left = heardAt + SILENCE - now()
      if (left > 0) handler.postDelayed(this, left) else again()
    }
  }

  private fun now() = SystemClock.elapsedRealtime()
}
