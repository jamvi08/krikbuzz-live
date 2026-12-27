package live.hyperfluid.stadium

import kotlin.math.cbrt
import kotlin.math.floor
import kotlin.math.pow
import kotlin.math.sin

/** What the pictures share: the colours, which are those of src/theme.ts, and a little arithmetic. See web/src/drawing.ts. */
internal object Look {
  const val INK = 0xFF00082E.toInt()
  const val PAPER = 0xFFF6F9FC.toInt()
  const val ACCENT = 0xFFC8E928.toInt()
  const val ACCENT_DEEP = 0xFF678802.toInt()
  const val SLATE = 0xFF273E5C.toInt()
  const val PALE = 0xFFBBC5D1.toInt()
  const val BLACK = 0xFF000000.toInt()
  val SKINS = intArrayOf(0xFFDDB593.toInt(), 0xFFC18B64.toInt(), 0xFF946043.toInt())
  val HAIRS = intArrayOf(0xFF3D2820.toInt(), 0xFF6F3F29.toInt(), 0xFF211D27.toInt())
}

internal const val PI = Math.PI.toFloat()
internal const val TAU = PI * 2

internal fun clamp(x: Float) = if (x < 0f) 0f else if (x > 1f) 1f else x

/** How far t is from a to b, 0 to 1. */
internal fun part(t: Float, a: Float, b: Float) = clamp((t - a) / (b - a))
internal fun mix(a: Float, b: Float, k: Float) = a + (b - a) * k
internal fun cube(x: Float) = x * x * x
internal fun slowDown(k: Float) = 1 - cube(1 - k)
internal fun speedUp(k: Float) = cube(k)
internal fun overshoot(k: Float) = 1 + 2.7f * cube(k - 1) + 1.7f * (k - 1) * (k - 1)

/** Looks random, but is the same every time. */
internal fun chance(i: Int): Float = if (i in KNOWN.indices) KNOWN[i] else guess(i)

private fun guess(i: Int): Float {
  val x = sin(i * 127.1 + 311.7) * 43758.5453
  return (x - floor(x)).toFloat()
}
private val KNOWN = FloatArray(2048) { guess(it) }

/** The same colour, but one can look through it. */
internal fun thin(colour: Int, much: Float) = (colour and 0xFFFFFF) or ((clamp(much) * 255 + 0.5f).toInt() shl 24)

/** A colour that has only this much light on it: mixed with the ink the way the eye sees it (oklab), like color-mix() on the web. */
internal fun lit(colour: Int, light: Float): Int {
  val percent = (clamp(light) * 100 + 0.5f).toInt()
  val steps = shades.getOrPut(colour) { IntArray(101) }
  if (steps[percent] == 0) steps[percent] = blend(colour, Look.INK, percent / 100.0)
  return steps[percent]
}
private val shades = HashMap<Int, IntArray>()

private fun blend(a: Int, b: Int, much: Double): Int {
  val (p, q) = oklab(a) to oklab(b)
  return rgb(DoubleArray(3) { p[it] * much + q[it] * (1 - much) })
}

private fun oklab(colour: Int): DoubleArray {
  val (r, g, b) = List(3) { i ->
    val v = ((colour shr (16 - 8 * i)) and 0xFF) / 255.0
    if (v <= 0.04045) v / 12.92 else ((v + 0.055) / 1.055).pow(2.4)
  }
  val l = cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  val m = cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  val s = cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return doubleArrayOf(
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  )
}

private fun rgb(lab: DoubleArray): Int {
  val l = (lab[0] + 0.3963377774 * lab[1] + 0.2158037573 * lab[2]).pow(3)
  val m = (lab[0] - 0.1055613458 * lab[1] - 0.0638541728 * lab[2]).pow(3)
  val s = (lab[0] - 0.0894841775 * lab[1] - 1.291485548 * lab[2]).pow(3)
  fun channel(v: Double): Int {
    val c = v.coerceIn(0.0, 1.0)
    return ((if (c <= 0.0031308) 12.92 * c else 1.055 * c.pow(1 / 2.4) - 0.055) * 255 + 0.5).toInt()
  }
  val r = channel(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s)
  val g = channel(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s)
  val b = channel(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)
  return (0xFF shl 24) or (r shl 16) or (g shl 8) or b
}
