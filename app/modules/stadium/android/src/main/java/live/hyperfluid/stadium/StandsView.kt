package live.hyperfluid.stadium

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.view.View
import android.view.animation.AnimationUtils
import java.lang.ref.WeakReference
import kotlin.math.min
import kotlin.math.sin

/**
 * The stadium behind the score. It is quiet between the big moments, but every ball stirs it a
 * little. In between nothing is drawn again: the phone keeps the picture.
 */
internal class StandsView(context: Context) : View(context) {
  private val pen = Pen()
  private val stadium = Stadium(pen, faces(context).display)
  private val density = resources.displayMetrics.density

  private var ball = NONE
  private var runs = 0
  private var stirred = NONE
  private var since = 0L

  fun setBall(seq: Int) {
    ball = seq
  }

  fun setRuns(value: Int) {
    runs = value
  }

  /** The first ball is only the one that was there already. */
  fun updated() {
    if (ball == stirred) return
    val first = stirred == NONE
    stirred = ball
    if (first || !isShown || !ValueAnimator.areAnimatorsEnabled()) return
    since = AnimationUtils.currentAnimationTimeMillis()
    setLayerType(LAYER_TYPE_NONE, null)
    invalidate()
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    shown = WeakReference(this)
    setLayerType(LAYER_TYPE_HARDWARE, null)
  }

  override fun onDraw(canvas: Canvas) {
    val t = (AnimationUtils.currentAnimationTimeMillis() - since) / 1000f
    val k = if (since == 0L) 1f else min(1f, t / 1.2f)
    pen.canvas = canvas
    canvas.save()
    canvas.clipRect(0, 0, width, height)
    canvas.scale(density, density)
    stadium.stands(width / density, height / density, t, if (k < 1) (if (runs > 0) 0.9f else 0.35f) * sin(k * PI) else 0f)
    canvas.restore()
    if (k < 1) postInvalidateOnAnimation()
    else if (since != 0L) {
      since = 0L
      post { setLayerType(LAYER_TYPE_HARDWARE, null) }
    }
  }

  companion object {
    private const val NONE = Int.MIN_VALUE

    /** The one on the screen: the big moments happen on top of it. */
    var shown = WeakReference<StandsView>(null)
  }
}
