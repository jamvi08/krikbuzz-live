package live.hyperfluid.stadium

import android.content.Context
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import java.io.ByteArrayOutputStream
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

/** One channel of sound, ready to be played. */
internal class Recording(val samples: ShortArray, val rate: Int)

/** Finds the recordings: the crowd is in the app, the voices are fetched once and then stay on this phone. */
internal class Recordings(private val context: Context) {
  private val voices = File(context.filesDir, "voice")

  /** `name` is a file of web/public/crowd, without the ending. */
  fun crowd(name: String): Recording = context.assets.openFd("$name.mp3").use { file ->
    decode { it.setDataSource(file.fileDescriptor, file.startOffset, file.length) }
  }

  /** `path` is a voice, a language and a clip, such as liam/en/six-1. */
  fun voice(path: String, site: String): Recording {
    val file = File(voices, "$path.mp3")
    if (!file.exists()) fetch("$site/voice/$path.mp3", file)
    return decode { it.setDataSource(file.path) }
  }

  /** Only this voice stays, such as liam/en. An empty one takes them all away. */
  fun keep(voice: String) {
    val wanted = if (voice.isEmpty()) null else File(voices, voice)
    voices.listFiles()?.forEach { person ->
      person.listFiles()?.forEach { if (it != wanted) it.deleteRecursively() }
      if (person.list().isNullOrEmpty()) person.delete()
    }
  }

  /** Written under another name first, so that half a file never counts as one. */
  private fun fetch(from: String, into: File) {
    val connection = URL(from).openConnection() as HttpURLConnection
    connection.connectTimeout = 8000
    connection.readTimeout = 8000
    try {
      check(connection.responseCode == 200) { "$from: ${connection.responseCode}" }
      into.parentFile!!.mkdirs()
      val half = File(into.path + ".part")
      connection.inputStream.use { bytes -> half.outputStream().use(bytes::copyTo) }
      check(half.renameTo(into))
    } finally {
      connection.disconnect()
    }
  }
}

/** Turns an mp3 into samples. Several channels are mixed into one. */
private fun decode(open: (MediaExtractor) -> Unit): Recording {
  val source = MediaExtractor()
  var codec: MediaCodec? = null
  try {
    open(source)
    source.selectTrack(0)
    val format = source.getTrackFormat(0)
    codec = MediaCodec.createDecoderByType(format.getString(MediaFormat.KEY_MIME)!!)
    codec.configure(format, null, null, 0)
    codec.start()
    var rate = format.getInteger(MediaFormat.KEY_SAMPLE_RATE)
    var channels = format.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
    val bytes = ByteArrayOutputStream(1 shl 18)
    val info = MediaCodec.BufferInfo()
    var fed = false
    while (true) {
      if (!fed) {
        val slot = codec.dequeueInputBuffer(WAIT)
        if (slot >= 0) {
          val size = source.readSampleData(codec.getInputBuffer(slot)!!, 0)
          fed = size < 0
          codec.queueInputBuffer(slot, 0, max(size, 0), max(source.sampleTime, 0), if (fed) MediaCodec.BUFFER_FLAG_END_OF_STREAM else 0)
          source.advance()
        }
      }
      val slot = codec.dequeueOutputBuffer(info, WAIT)
      if (slot == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
        rate = codec.outputFormat.getInteger(MediaFormat.KEY_SAMPLE_RATE)
        channels = codec.outputFormat.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
      } else if (slot >= 0) {
        val piece = ByteArray(info.size)
        codec.getOutputBuffer(slot)!!.apply { position(info.offset) }.get(piece)
        bytes.write(piece)
        codec.releaseOutputBuffer(slot, false)
        if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) break
      }
    }
    val all = ByteBuffer.wrap(bytes.toByteArray()).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer()
    val samples = ShortArray(all.remaining() / channels) { i ->
      var sum = 0
      for (c in 0 until channels) sum += all.get(i * channels + c)
      (sum / channels).toShort()
    }
    return Recording(samples, rate)
  } finally {
    codec?.release()
    source.release()
  }
}

private const val WAIT = 10_000L // microseconds

/** Only the words themselves, and every voice equally loud: `loud` on average. */
internal fun trimmed(from: Recording, loud: Float): Recording {
  val quiet = 0.01f * Short.MAX_VALUE
  val first = from.samples.indexOfFirst { abs(it.toInt()) >= quiet }
  if (first < 0) return Recording(ShortArray(0), from.rate)
  val last = from.samples.indexOfLast { abs(it.toInt()) >= quiet }
  var peak = 0
  var sum = 0.0
  for (i in first..last) {
    val size = abs(from.samples[i].toInt())
    if (size < quiet) continue
    peak = max(peak, size)
    sum += size.toDouble() * size
  }
  val average = sqrt(sum / (last - first + 1)).toFloat()
  val much = min(loud * Short.MAX_VALUE / average, 0.95f * Short.MAX_VALUE / peak)
  return Recording(ShortArray(last - first + 1) { (from.samples[first + it] * much).toInt().toShort() }, from.rate)
}
