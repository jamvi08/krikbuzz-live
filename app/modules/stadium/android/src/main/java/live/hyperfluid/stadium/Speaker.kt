package live.hyperfluid.stadium

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.os.Handler
import android.os.HandlerThread
import android.os.SystemClock
import java.util.concurrent.Executors
import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.max

private const val HUM = "hum"
private const val HUM_LOUD = 0.5f
private const val HUM_FROM = 0.5f
private const val HUM_LONG = 11f

/** The commentator: how loud on average, how much of the crowd is left meanwhile, and the pause between two clips. */
private const val VOICE_LOUD = 0.2f
private const val VOICE_CROWD = 0.4f
private const val VOICE_GAP = 0.06f

/** A call about an ordinary ball that is later than this, because it was still loading, is old news. */
private const val LATE = 1000L

/** How long the longest call can be. */
private const val LONGEST = 12

private val KIND: AudioAttributes = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()

/**
 * The sound of the stadium, carried over from web/src/crowd.ts: a quiet hum all the time, a roar, a
 * groan and drums at the big moments, and the commentator over all of it. One player for each sound of
 * the crowd and one for the voice, used again and again. All of it happens on a thread of its own.
 *
 * It has manners. It starts by itself only if the phone rings aloud and nothing else plays. It stops
 * for a call, for another app that plays, and when the headphones are pulled out.
 */
internal class Speaker(private val context: Context, private val tell: (Boolean) -> Unit) {
  private val handler = Handler(HandlerThread("sound").apply { start() }.looper)
  private val reader = Executors.newSingleThreadExecutor()
  private val recordings = Recordings(context)
  private val manager = context.getSystemService(AudioManager::class.java)
  private val focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
    .setAudioAttributes(KIND)
    .setOnAudioFocusChangeListener(::focused, handler)
    .build()

  /** The sound is on. During a call it is `paused`. */
  private var on = false
  private var paused = false

  /** Only the commentator, who shows his voice in the settings, without the stadium around him. */
  private var alone = false
  private var ended = 0L

  // --- What JavaScript asks for ---

  /** `byHand`: the fan tapped the button, so the music of another app stops for us. */
  fun start(byHand: Boolean) = handler.run {
    post {
      if (!on && !begin(byHand)) return@post
      if (!alone) return@post
      alone = false
      hum()
      tell(true)
    }
  }

  fun stop() = handler.run { post { end() } }

  /** The stands answer, `wait` seconds from now. */
  fun react(names: List<String>, wait: Float) = handler.run {
    post {
      calm()
      if (!on || paused) return@post
      val at = now() + (wait * 1000).toLong()
      for (name in names) with(name) { player ->
        reaction.add(player)
        postAtTime({ player.play(1f) }, REACTION, at)
      }
    }
  }

  /**
   * The commentator says these clips one after the other, `wait` seconds from now. Big news interrupts
   * him. An ordinary ball does not: he leaves it out if he is still talking.
   */
  fun say(paths: List<String>, site: String, wait: Float, big: Boolean) = handler.run {
    post {
      if (on && !paused && (big || now() >= talkingUntil)) call(paths, site, wait, big)
    }
  }

  /** Says something at once, wherever the fan is in the app. */
  fun audition(paths: List<String>, site: String) = handler.run {
    post {
      if (on || begin(true)) call(paths, site, 0f, true)
    }
  }

  fun keep(voice: String) = reader.execute { recordings.keep(voice) }

  private fun begin(byHand: Boolean): Boolean {
    val ours = now() - ended < 3000 // what still plays may be ourselves
    if (!byHand && (manager.ringerMode != AudioManager.RINGER_MODE_NORMAL || (manager.isMusicActive && !ours))) return false
    if (manager.requestAudioFocus(focus) != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) return false
    on = true
    alone = true
    paused = false
    handler.removeCallbacks(tidy)
    context.registerReceiver(unplugged, IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY))
    return true
  }

  // --- The crowd ---

  /** A volume on its way to another one, a little closer with every step. */
  private inner class Glide(var now: Float) {
    private var to = now
    private var pace = 0.1f

    fun go(to: Float, pace: Float) {
      this.to = to
      this.pace = pace
      handler.removeCallbacks(step)
      handler.post(step)
    }

    fun jump(to: Float) {
      now = to
      this.to = to
    }

    /** True while it moves. */
    fun move(seconds: Float): Boolean {
      if (now == to) return false
      now += (to - now) * (1 - exp(-seconds / pace))
      if (abs(to - now) < 0.005f) now = to
      return now != to
    }
  }

  private inner class Player(sound: Recording) {
    private val rate = sound.rate
    private val track = AudioTrack.Builder()
      .setAudioAttributes(KIND)
      .setAudioFormat(formatOf(rate))
      .setTransferMode(AudioTrack.MODE_STATIC)
      .setBufferSizeInBytes(sound.samples.size * 2)
      .build()
      .apply { write(sound.samples, 0, sound.samples.size) }
    val volume = Glide(0f)

    fun play(loud: Float) {
      track.stop()
      track.reloadStaticData()
      volume.jump(loud)
      apply()
      track.play()
    }

    fun loop(from: Float, long: Float) {
      track.stop()
      track.reloadStaticData()
      track.setLoopPoints((from * rate).toInt(), ((from + long) * rate).toInt(), -1)
      apply()
      track.play()
    }

    fun apply() {
      track.setVolume(volume.now * crowd.now)
      if (volume.now == 0f && track.playState == AudioTrack.PLAYSTATE_PLAYING && !volume.move(0f)) track.pause()
    }

    fun release() = track.release()
  }

  private val players = HashMap<String, Player>()

  /** Everything but the commentator is this loud. */
  private val crowd = Glide(1f)
  private val reaction = ArrayList<Player>()

  /** Moves every volume that has not arrived yet, and rests when all have. */
  private val step: Runnable = object : Runnable {
    override fun run() {
      var moving = crowd.move(STEP / 1000f)
      for (player in players.values) {
        moving = player.volume.move(STEP / 1000f) || moving
        player.apply()
      }
      moving = voiceVolume.move(STEP / 1000f) || moving
      voice?.setVolume(voiceVolume.now)
      if (moving) handler.postDelayed(this, STEP)
    }
  }

  /** Hands over the player of this sound, now or as soon as it is read. */
  private fun with(name: String, use: (Player) -> Unit) {
    players[name]?.let { return use(it) }
    reader.execute {
      val sound = runCatching { recordings.crowd(name) }.getOrNull() ?: return@execute // no sound is no reason to stop anything else
      handler.post {
        if (on) use(players.getOrPut(name) { Player(sound) })
      }
    }
  }

  private fun hum() = with(HUM) {
    if (paused) return@with
    it.loop(HUM_FROM, HUM_LONG)
    it.volume.go(HUM_LOUD, 0.5f)
    // Now that the hum is there, get the rest ready for the first big moment.
    for (name in listOf("six", "four", "wicket", "drums", "groan", "lost")) with(name) {}
  }

  /** Ends the last reaction. */
  private fun calm() {
    handler.removeCallbacksAndMessages(REACTION)
    for (player in reaction) player.volume.go(0f, 0.04f)
    reaction.clear()
  }

  // --- The commentator ---

  private var voice: AudioTrack? = null
  private var voiceRate = 0
  private val voiceVolume = Glide(1f)
  private var talk = 0
  private var talkingUntil = 0L

  private fun call(paths: List<String>, site: String, wait: Float, big: Boolean) {
    val asked = now()
    silence()
    val mine = ++talk
    talkingUntil = Long.MAX_VALUE
    reader.execute {
      val clips = runCatching { paths.map { trimmed(recordings.voice(it, site), VOICE_LOUD) } }.getOrDefault(emptyList())
      handler.post {
        if (mine != talk) return@post
        if (clips.isEmpty() || (!big && now() > asked + LATE)) said() else speak(clips, max(asked + (wait * 1000).toLong(), now() + 1))
      }
    }
  }

  private fun said() {
    talkingUntil = 0
    crowd.go(1f, 0.25f)
    if (alone) end()
  }

  private fun speak(clips: List<Recording>, start: Long) {
    val rate = clips[0].rate
    val gap = (VOICE_GAP * rate).toInt()
    val words = ShortArray(clips.sumOf { it.samples.size + gap }.coerceAtMost(LONGEST * rate))
    var end = 0
    for (clip in clips) {
      if (end + clip.samples.size > words.size) break
      clip.samples.copyInto(words, end)
      end += clip.samples.size + gap
    }
    if (voiceRate != rate) {
      voice?.release()
      voiceRate = rate
      voice = AudioTrack.Builder()
        .setAudioAttributes(KIND)
        .setAudioFormat(formatOf(rate))
        .setTransferMode(AudioTrack.MODE_STREAM)
        .setBufferSizeInBytes(LONGEST * rate * 2)
        .build()
    }
    val long = words.size * 1000L / rate
    talkingUntil = start + long
    handler.postAtTime({
      val track = voice ?: return@postAtTime
      voiceVolume.jump(1f)
      track.setVolume(1f)
      track.play()
      track.write(words, 0, words.size, AudioTrack.WRITE_NON_BLOCKING)
      track.stop() // after the last word
      crowd.go(VOICE_CROWD, 0.06f)
    }, TALK, start)
    handler.postAtTime(::said, TALK, start + long)
  }

  /** Stops him in the middle of a word, but softly. */
  private fun silence() {
    handler.removeCallbacksAndMessages(TALK)
    talk++
    if (now() < talkingUntil) {
      voiceVolume.go(0f, 0.03f)
      handler.postAtTime({ voice?.run { pause(); flush() } }, TALK, now() + 110)
      crowd.go(1f, 0.25f)
    }
    talkingUntil = 0
  }

  // --- Manners ---

  private fun focused(change: Int) {
    when (change) {
      AudioManager.AUDIOFOCUS_LOSS -> end()
      AudioManager.AUDIOFOCUS_LOSS_TRANSIENT -> if (on) {
        paused = true
        quiet()
      }
      AudioManager.AUDIOFOCUS_GAIN -> if (on && paused) {
        paused = false
        if (!alone) hum()
      }
    }
  }

  private val unplugged = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) = stop().let {}
  }

  private fun quiet() {
    calm()
    silence()
    players[HUM]?.volume?.go(0f, 0.04f)
  }

  private fun end() {
    if (!on) return
    quiet()
    on = false
    ended = now()
    manager.abandonAudioFocusRequest(focus)
    context.unregisterReceiver(unplugged)
    handler.postDelayed(tidy, 1500)
    if (!alone) tell(false)
  }

  /** Nobody listens any more, so the recordings need not fill the phone's memory. */
  private val tidy = Runnable {
    players.values.forEach { it.release() }
    players.clear()
    voice?.release()
    voice = null
    voiceRate = 0
  }

  private fun now() = SystemClock.uptimeMillis()

  private companion object {
    const val STEP = 16L
    val REACTION = Any()
    val TALK = Any()

    fun formatOf(rate: Int): AudioFormat =
      AudioFormat.Builder().setSampleRate(rate).setEncoding(AudioFormat.ENCODING_PCM_16BIT).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build()
  }
}
