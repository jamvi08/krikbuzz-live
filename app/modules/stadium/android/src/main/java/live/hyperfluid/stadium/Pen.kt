package live.hyperfluid.stadium

import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface

/**
 * The pen of a web canvas, on Android's own canvas. The website's drawings (web/src/stadium.ts and
 * squad.ts) are written for such a pen, so they could be carried over almost line by line, and a
 * change there is easy to repeat here. Nothing is created while drawing, apart from gradients.
 */
internal class Pen {
  lateinit var canvas: Canvas

  /** How much of everything one can see, 0 to 1. */
  var alpha = 1f

  /** Colour of what is filled and of lines. */
  var fill = 0
  var stroke = 0

  /** Used instead of `fill` until it is set back to null. */
  var gradient: Shader? = null
  var width = 1f

  /** Round ends and corners. */
  var round = false

  /** Light adds up: black then adds nothing. */
  var glowing = false

  private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
  private val path = Path()
  private val box = RectF()
  private val add = PorterDuffXfermode(PorterDuff.Mode.ADD)

  private class State(var alpha: Float, var fill: Int, var stroke: Int, var width: Float, var round: Boolean)
  private val states = ArrayList<State>()
  private var depth = 0

  fun both(colour: Int) {
    fill = colour
    stroke = colour
  }

  fun save() {
    canvas.save()
    if (depth == states.size) states.add(State(alpha, fill, stroke, width, round))
    else states[depth].let { it.alpha = alpha; it.fill = fill; it.stroke = stroke; it.width = width; it.round = round }
    depth++
  }

  fun restore() {
    canvas.restore()
    states[--depth].let { alpha = it.alpha; fill = it.fill; stroke = it.stroke; width = it.width; round = it.round }
  }

  fun translate(x: Float, y: Float) = canvas.translate(x, y)
  fun scale(x: Float, y: Float) = canvas.scale(x, y)

  /** In radians, like on the web. */
  fun rotate(angle: Float) = canvas.rotate(angle * DEGREES)

  fun rect(x: Float, y: Float, w: Float, h: Float) = canvas.drawRect(x, y, x + w, y + h, filling())

  /** Nothing more is drawn in this part, until the canvas is restored. */
  fun leave(left: Float, top: Float, right: Float, bottom: Float) = canvas.clipOutRect(left, top, right, bottom)

  fun roundRect(x: Float, y: Float, w: Float, h: Float, r: Float) = canvas.drawRoundRect(x, y, x + w, y + h, r, r, filling())
  fun circle(x: Float, y: Float, r: Float) = canvas.drawCircle(x, y, r, filling())
  fun ring(x: Float, y: Float, r: Float) = canvas.drawCircle(x, y, r, lining())
  fun oval(x: Float, y: Float, rx: Float, ry: Float) = canvas.drawOval(x - rx, y - ry, x + rx, y + ry, filling())
  fun ovalRing(x: Float, y: Float, rx: Float, ry: Float) = canvas.drawOval(x - rx, y - ry, x + rx, y + ry, lining())
  fun segment(x1: Float, y1: Float, x2: Float, y2: Float) = canvas.drawLine(x1, y1, x2, y2, lining())

  fun begin() = path.rewind()
  fun move(x: Float, y: Float) = path.moveTo(x, y)
  fun line(x: Float, y: Float) = if (path.isEmpty) path.moveTo(x, y) else path.lineTo(x, y)
  fun curve(cx: Float, cy: Float, x: Float, y: Float) = path.quadTo(cx, cy, x, y)

  /** From one angle to the other, with a line to its beginning if something was drawn before. */
  fun arc(x: Float, y: Float, r: Float, from: Float, to: Float) {
    box.set(x - r, y - r, x + r, y + r)
    path.arcTo(box, from * DEGREES, (to - from) * DEGREES, false)
  }

  fun close() = path.close()
  fun fill() = canvas.drawPath(path, filling())
  fun line() = canvas.drawPath(path, lining())

  private val letters = Paint(Paint.ANTI_ALIAS_FLAG).apply { strokeJoin = Paint.Join.ROUND }
  fun font(face: Typeface, size: Float) {
    letters.typeface = face
    letters.textSize = size
  }

  fun measure(text: String) = letters.measureText(text)

  /** From the foot of the letters to the middle of a line of them. */
  fun middle() = -(letters.ascent() + letters.descent()) / 2

  fun text(text: String, x: Float, y: Float, lined: Boolean = false) {
    letters.style = if (lined) Paint.Style.STROKE else Paint.Style.FILL
    letters.strokeWidth = width
    letters.color = faded(if (lined) stroke else fill)
    canvas.drawText(text, x, y, letters)
  }

  private fun filling() = paint.apply {
    style = Paint.Style.FILL
    shader = gradient
    color = if (gradient == null) faded(fill) else faded(OPAQUE)
    xfermode = if (glowing) add else null
  }

  private fun lining() = paint.apply {
    style = Paint.Style.STROKE
    shader = null
    color = faded(stroke)
    strokeWidth = this@Pen.width
    strokeCap = if (round) Paint.Cap.ROUND else Paint.Cap.BUTT
    strokeJoin = if (round) Paint.Join.ROUND else Paint.Join.MITER
    xfermode = null
  }

  private fun faded(colour: Int): Int {
    if (alpha >= 1f) return colour
    val own = colour ushr 24
    return (colour and 0xFFFFFF) or ((own * clamp(alpha) + 0.5f).toInt() shl 24)
  }

  private companion object {
    const val DEGREES = (180 / Math.PI).toFloat()
    const val OPAQUE = -0x1000000
  }
}
