package live.hyperfluid.stadium

import android.animation.ValueAnimator
import android.app.Activity
import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Typeface
import android.view.View
import android.view.ViewGroup
import android.view.animation.AnimationUtils
import android.view.animation.PathInterpolator
import com.facebook.react.common.assets.ReactFontManager
import java.lang.ref.WeakReference
import kotlin.math.max
import kotlin.math.min

internal class Faces(val display: Typeface, val body: Typeface, val figure: Typeface)

/** The faces of the app, as app.json names them. */
internal fun faces(context: Context): Faces {
  val fonts = ReactFontManager.getInstance()
  return Faces(
    fonts.getTypeface("Saira Condensed", 800, false, context.assets),
    fonts.getTypeface("Albert Sans", 500, false, context.assets),
    fonts.getTypeface("JetBrains Mono", 500, false, context.assets),
  )
}

/** The strip under the stadium, with the news and the score, in dp. */
private const val STRIP = 52f

/** The speaker button at the top right of the scoreboard stays free: that is when a fan wants to use it. */
private const val SPEAKER = 56f

/** How much of its time a picture takes to come in, and to go. */
private const val COMING = 0.14f
private const val GOING = 0.9f

/**
 * A four, a six or a wicket: a night match on top of the scoreboard with the news under it, and the
 * stands around it over the whole screen. One looks and taps through all of it. It follows the
 * scoreboard when the page is scrolled, and takes itself away at the end.
 */
internal class MomentView(context: Context, private val scene: Scene, private val news: String, private val score: String) : View(context) {
  private val density = resources.displayMetrics.density
  private val textScale = min(resources.configuration.fontScale, 1.3f)
  private val pen = Pen()
  private val faces = faces(context)
  private val stadium = Stadium(pen, faces.display)
  private val squad = Squad(pen)
  private val calm = !ValueAnimator.areAnimatorsEnabled()
  private val lasts = if (calm) BAND else showLasts(scene)
  private var start = 0L

  // The scoreboard in dp: all of it, and what one sees of it.
  private val board = RectF()
  private val seen = RectF()
  private val rect = Rect()
  private val place = IntArray(2)
  private val sweep = Path()
  private val ink = Paint(Paint.ANTI_ALIAS_FLAG)

  init {
    importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
  }

  override fun onDraw(canvas: Canvas) {
    val now = AnimationUtils.currentAnimationTimeMillis()
    if (start == 0L) start = now
    val t = (now - start) / 1000f
    if (t >= lasts) {
      post { leave(this) }
      return
    }
    look()
    pen.canvas = canvas
    canvas.save()
    canvas.scale(density, density)
    if (t < BAND && !seen.isEmpty) band(canvas, t)
    if (!calm) show(canvas, t)
    canvas.restore()
    if (calm) postInvalidateDelayed(100) else postInvalidateOnAnimation()
  }

  /** The page may be scrolled meanwhile. */
  private fun look() {
    val view = StandsView.shown.get()
    board.setEmpty()
    seen.setEmpty()
    if (view == null || !view.isAttachedToWindow) return
    view.getLocationInWindow(place)
    board.set(place[0] / density, place[1] / density, (place[0] + view.width) / density, (place[1] + view.height) / density)
    if (view.getGlobalVisibleRect(rect)) seen.set(rect.left / density, rect.top / density, rect.right / density, rect.bottom / density)
  }

  private fun show(canvas: Canvas, t: Float) {
    val (W, H) = Pair(width / density, height / density)
    val there = min(part(t, 0f, lasts * 0.09f), part(t, lasts, lasts * GOING))
    // Only while it comes and goes does it need a sheet of its own, which costs a phone the most.
    val sheet = if (there < 1) canvas.saveLayerAlpha(0f, 0f, W, H, (there * 255).toInt()) else canvas.save()
    if (seen.isEmpty) squad.draw(W, H, t, scene, seen, board.bottom, 0f)
    else squad.draw(W, H, t, scene, seen, board.bottom, max(seen.top, seen.bottom - STRIP))
    canvas.restoreToCount(sheet)
  }

  private fun band(canvas: Canvas, t: Float) {
    val (W, H) = Pair(board.width(), board.height())
    val going = if (calm) 1f else part(t, BAND, BAND * GOING)
    val sheet = if (going < 1) canvas.saveLayerAlpha(seen, (going * 255).toInt()) else canvas.save()
    canvas.clipRect(seen)
    canvas.clipOutRect(board.right - SPEAKER, board.top, board.right, board.top + SPEAKER)
    canvas.translate(board.left, board.top)
    val k = if (calm) 1f else EASE.getInterpolation(part(t, 0f, BAND * COMING))
    if (k < 1) enter(canvas, W, H, k)

    canvas.save()
    canvas.clipRect(0f, 0f, W, H - STRIP)
    stadium.draw(W, H - STRIP, if (calm) STILL else t, scene)
    canvas.restore()
    strip(canvas, W, H)
    canvas.restoreToCount(sheet)
  }

  /** Good news sweeps in from the side, bad news comes down like a shutter. */
  private fun enter(canvas: Canvas, W: Float, H: Float, k: Float) {
    if (!scene.happy) {
      canvas.clipRect(0f, 0f, W, H * k)
      return
    }
    sweep.rewind()
    sweep.moveTo(-0.3f * W, 0f)
    sweep.lineTo(mix(-0.3f, 1.3f, k) * W, 0f)
    sweep.lineTo(mix(-0.6f, 1f, k) * W, H)
    sweep.lineTo(-0.6f * W, H)
    canvas.clipPath(sweep)
  }

  private fun strip(canvas: Canvas, W: Float, H: Float) {
    ink.color = if (scene.happy) Look.ACCENT else Look.SLATE
    canvas.drawRect(0f, H - STRIP, W, H, ink)
    ink.color = if (scene.happy) Look.INK else Look.PAPER
    ink.typeface = faces.figure
    ink.textSize = 24 * textScale
    val figures = ink.measureText(score)
    canvas.drawText(score, W - EDGE - figures, middle(H), ink)
    ink.typeface = faces.body
    // What it brought their five goes under the news.
    val lines = news.split('\n')
    val size = if (lines.size > 1) 16 * min(textScale, 1.1f) else 18 * textScale
    for ((i, line) in lines.withIndex()) {
      ink.textSize = size
      // A long name makes the words a little smaller.
      ink.textSize *= min(1f, (W - 3 * EDGE - figures) / ink.measureText(line))
      canvas.drawText(line, EDGE, middle(H) + (i - (lines.size - 1) / 2f) * size * 1.3f, ink)
    }
  }

  private fun middle(H: Float) = H - STRIP / 2 - (ink.ascent() + ink.descent()) / 2

  companion object {
    private const val EDGE = 16f
    private val EASE = PathInterpolator(0.16f, 1f, 0.3f, 1f)
    private var playing = WeakReference<MomentView>(null)

    /** A new moment takes the place of the one before it. */
    fun play(activity: Activity, scene: Scene, news: String, score: String) {
      stop()
      val window = activity.window.decorView as ViewGroup
      val view = MomentView(activity, scene, news, score)
      playing = WeakReference(view)
      window.addView(view, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    }

    fun stop() {
      playing.get()?.let(::leave)
    }

    private fun leave(view: MomentView) {
      (view.parent as? ViewGroup)?.removeView(view)
      if (playing.get() === view) playing.clear()
    }
  }
}
