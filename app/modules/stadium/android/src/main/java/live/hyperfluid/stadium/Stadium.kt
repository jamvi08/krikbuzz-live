package live.hyperfluid.stadium

import android.graphics.LinearGradient
import android.graphics.RadialGradient
import android.graphics.Shader
import android.graphics.Typeface
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin

/**
 * The night match behind a four, a six or a wicket, carried over from web/src/stadium.ts. Every
 * picture is worked out from the time alone, so nothing has to be remembered between two of them.
 * Lengths are parts of the width W and the height H; `u` is one dp on a phone of the usual size.
 * Times are in seconds.
 */
internal enum class Kind(val word: String, val sign: String, val hit: Float) {
  SIX("SIX", "6", 0.5f),
  FOUR("FOUR", "4", 0.95f),
  WICKET("OUT", "W", 0.42f),
}

internal class Scene(val kind: Kind, val happy: Boolean)

/** The picture to show when nothing may move. */
internal const val STILL = 1.45f

/** `W` and `H` never change while one stadium is up. */
internal class Stadium(private val pen: Pen, private val face: Typeface) {
  private val lights = FloatArray(2)

  fun draw(W: Float, H: Float, t: Float, scene: Scene) {
    val u = min(W / 390, H / 260)
    val happy = scene.happy
    val kind = scene.kind
    val since = t - kind.hit

    pen.save()
    pen.fill = Look.INK
    pen.rect(0f, 0f, W, H)
    // The blow shakes the camera.
    val force = if (since > 0) (if (happy) 9 else 5) * u * exp(-7 * since) else 0f
    pen.translate(sin(t * 90) * force, cos(t * 73) * force)

    floodlights(t, scene)
    sky(W, H, happy)
    if (happy) rays(W, H, t, since)
    if (kind == Kind.SIX) flight(W, H, u, t, happy)
    word(W, H, u, t, scene)
    crowd(W, H, u, t, scene)
    boards(W, H, u, t, scene)
    turf(W, H, happy)
    if (kind == Kind.FOUR) race(W, H, u, t, happy)
    if (kind == Kind.WICKET) stumps(W, H, u, t, happy)
    if (!happy && kind == Kind.WICKET) rain(W, H, u, t)
    if (happy && since > 0 && since < 0.14f) {
      pen.alpha = 0.75f * (1 - since / 0.14f)
      pen.fill = Look.PAPER
      pen.rect(-20 * u, -20 * u, W + 40 * u, H + 40 * u)
    }
    pen.restore()
    pen.alpha = 1f
  }

  /**
   * The same place between the big moments: the lamps are low, the crowd sits at the foot of the
   * scoreboard, and `stir` (0 to 1) is how much the last ball moves them.
   */
  fun stands(W: Float, H: Float, t: Float, stir: Float) {
    val u = min(W / 390, H / 350)
    pen.alpha = 1f
    pen.fill = Look.INK
    pen.rect(0f, 0f, W, H)
    lights[0] = 0.5f
    lights[1] = 0.5f
    sky(W, H, false, masts = false) // no lamps behind the text
    val s = 15 * u
    val gap = s * 1.32f
    for (row in 0 until 2) {
      val y = H - (36 - row * 15) * u
      var i = -1
      while (i * gap < W + gap) {
        val id = 300 + row * 100 + i
        val keen = stir * (if (chance(id + 5) > 0.45f) 1f else 0.35f)
        val jump = abs(sin(t * 9 + chance(id) * TAU)) * s * 0.4f * keen
        pen.both(lit(if (chance(id + 11) > 0.78f) Look.ACCENT else Look.SLATE, 0.55f + row * 0.35f))
        fan((i + row / 2f) * gap + (chance(id) - 0.5f) * 5 * u, y - jump, s, if (keen > 0.5f) clamp(stir * 1.6f - 0.4f) else 0f, 0f)
        i++
      }
    }
  }

  /** How bright the left and the right mast are. When it goes wrong they give up one after the other. */
  private fun floodlights(t: Float, scene: Scene) {
    if (scene.happy) return lights.fill(part(t, 0f, 0.2f))
    if (scene.kind != Kind.WICKET) return lights.fill(0.45f)
    // One dip, back for a moment, then out. Quick flashes are dangerous for some people.
    fun fail(at: Float) = mix(0.8f, 0.15f, part(t, at, at + 0.08f)) + 0.45f * part(t, at + 0.12f, at + 0.2f) - 0.56f * part(t, at + 0.28f, at + 0.45f)
    lights[0] = fail(0.85f)
    lights[1] = fail(1.2f)
  }

  private fun sky(W: Float, H: Float, happy: Boolean, masts: Boolean = true) {
    pen.gradient = LinearGradient(0f, 0f, 0f, H * 0.75f, Look.INK, Look.SLATE, Shader.TileMode.CLAMP)
    pen.alpha = if (happy) 1f else 0.35f + 0.4f * (lights[0] + lights[1])
    pen.rect(-20f, -20f, W + 40, H + 40)
    pen.gradient = null

    for (side in 0..1) {
      val level = lights[side]
      val x = if (side == 1) W * 0.8f else W * 0.2f
      val y = H * 0.1f
      // The beam
      pen.glowing = true
      pen.gradient = LinearGradient(x, y, W / 2, H * 0.9f, Look.PAPER, Look.BLACK, Shader.TileMode.CLAMP)
      pen.alpha = 0.2f * level
      pen.begin()
      pen.move(x, y)
      pen.line(if (side == 1) W * 0.02f else W * 0.4f, H * 0.95f)
      pen.line(if (side == 1) W * 0.6f else W * 0.98f, H * 0.95f)
      pen.fill()
      pen.gradient = null
      pen.glowing = false
      if (!masts) continue
      // The mast and its lamps
      pen.alpha = 1f
      pen.fill = Look.SLATE
      pen.rect(x - W * 0.004f, y, W * 0.008f, H * 0.6f)
      pen.alpha = 0.2f + 0.8f * level
      pen.fill = if (level > 0.1f) Look.PAPER else Look.SLATE
      for (i in 0 until 8) pen.circle(x + ((i % 4) - 1.5f) * W * 0.026f, y + (if (i < 4) -1 else 1) * H * 0.018f, W * 0.0095f)
      if (level > 0) {
        pen.glowing = true
        pen.gradient = RadialGradient(x, y, W * 0.2f, Look.PAPER, Look.BLACK, Shader.TileMode.CLAMP)
        pen.alpha = 0.45f * level
        pen.rect(x - W * 0.2f, y - W * 0.2f, W * 0.4f, W * 0.4f)
        pen.gradient = null
        pen.glowing = false
      }
    }
    pen.alpha = 1f
  }

  private fun rays(W: Float, H: Float, t: Float, since: Float) {
    val grow = slowDown(part(since, 0f, 0.35f))
    if (grow == 0f) return
    pen.save()
    pen.translate(W / 2, H * 0.38f)
    pen.rotate(t * 0.35f)
    pen.fill = Look.ACCENT
    pen.alpha = 0.17f
    for (i in 0 until 12) {
      pen.rotate(TAU / 12)
      pen.begin()
      pen.move(0f, 0f)
      pen.arc(0f, 0f, W * grow, -0.13f, 0.13f)
      pen.fill()
    }
    pen.restore()
    // One ring runs out from the blow.
    val ring = part(since, 0f, 0.55f)
    if (ring < 1) {
      pen.alpha = 1 - ring
      pen.stroke = Look.ACCENT
      pen.width = mix(H * 0.07f, 1f, ring)
      pen.round = false
      pen.ovalRing(W / 2, H * 0.38f, W * 0.75f * slowDown(ring), H * 0.55f * slowDown(ring))
    }
    pen.alpha = 1f
  }

  /** Where a letter is, and how it stands. The turning point is the middle of its foot, or a nail in its corner. */
  private class Pose(var x: Float = 0f, var y: Float = 0f, var turn: Float = 0f, var size: Float = 1f, var alpha: Float = 1f, var nail: Boolean = false)

  private fun word(W: Float, H: Float, u: Float, t: Float, scene: Scene) {
    val kind = scene.kind
    val happy = scene.happy
    val text = kind.word
    val hit = kind.hit
    val px = min(H * 0.54f, W * (if (kind == Kind.FOUR) 0.46f else 0.5f))
    pen.font(face, px)
    val letters = text.map(Char::toString)
    val widths = letters.map { pen.measure(it) * 0.98f }
    val total = widths.sum()
    val left = (if (kind == Kind.WICKET) W * 0.36f else W / 2) - total / 2
    val base = H * 0.58f

    /** Six and out come down on the picture all at once; four is kicked up letter by letter as the ball runs past. */
    fun glad(i: Int, middle: Float): Pose? {
      if (kind == Kind.FOUR) {
        val k = part(t, ballAt(middle / W), ballAt(middle / W) + 0.32f)
        if (k == 0f) return null
        val dance = if (t > 1.3f) abs(sin((t - 1.3f) * 7 - i * 0.7f)) * 7 * u else 0f
        return Pose(y = mix(px * 0.5f, 0f, overshoot(k)) - dance, size = mix(0.2f, 1f, overshoot(k)), turn = mix(-0.6f, 0f, k))
      }
      val k = part(t, hit - 0.16f + i * 0.05f, hit + 0.02f + i * 0.05f)
      if (k == 0f) return null
      val beat = if (t > hit + 0.3f) 1 + 0.035f * sin((t - hit) * 13 - i * 0.8f) else 1f
      // From in front of the camera into its place, around the middle of the word.
      val size = mix(3.4f, 1f, speedUp(k)) * beat
      return Pose(size = size, x = (middle - (left + total / 2)) * (size - 1), alpha = k, turn = mix(0.35f, 0f, k))
    }

    fun sorry(i: Int, middle: Float): Pose? {
      if (kind == Kind.FOUR) {
        val there = part(t, 0.16f + i * 0.05f, 0.34f + i * 0.05f)
        if (there == 0f) return null
        val past = part(t, ballAt(middle / W), ballAt(middle / W) + 0.5f)
        return Pose(alpha = there, y = sin(past * PI) * -16 * u + past * 9 * u, turn = LEANS[i] * slowDown(past))
      }
      val from = hit + 0.12f + i * 0.13f
      val k = part(t, from, from + 0.3f)
      if (k == 0f) return null
      val drop = mix(-H * 0.75f, 0f, speedUp(k))
      val landed = t - from - 0.3f
      val bump = if (landed > 0) -abs(sin(landed * 14)) * 9 * u * exp(-6 * landed) else 0f
      if (kind == Kind.WICKET && i == 2) {
        // The last letter comes loose and swings from one nail.
        val loose = (landed - 0.15f).coerceAtLeast(0f)
        return Pose(y = drop + bump, nail = true, turn = -0.62f * (1 - exp(-2.6f * loose) * cos(8.5f * loose)))
      }
      return Pose(y = drop + bump, turn = if (landed > 0) TILTS[i] * slowDown(part(landed, 0f, 0.5f)) else 0f)
    }

    var x = left
    letters.forEachIndexed { i, letter ->
      val w = widths[i]
      val pose = if (happy) glad(i, x + w / 2) else sorry(i, x + w / 2)
      if (pose != null) {
        val cx = if (pose.nail) x + w * 0.88f else x + w / 2
        val cy = if (pose.nail) base - px * 0.68f else base
        pen.save()
        pen.alpha = pose.alpha
        pen.translate(cx + pose.x, cy + pose.y)
        pen.rotate(pose.turn)
        pen.scale(pose.size, pose.size)
        val dx = x - cx
        val dy = base - cy
        // A thick edge gives the letters weight.
        pen.stroke = Look.INK
        pen.width = 9 * u
        pen.text(letter, dx, dy + 3 * u, lined = true)
        pen.fill = if (happy) Look.ACCENT_DEEP else Look.SLATE
        var d = 6f
        while (d > 0) {
          pen.text(letter, dx, dy + d * u)
          d -= 1.5f
        }
        pen.fill = if (happy) Look.ACCENT else Look.PALE
        pen.text(letter, dx, dy)
        pen.restore()
      }
      x += w
    }
    pen.alpha = 1f
  }

  private fun crowd(W: Float, H: Float, u: Float, t: Float, scene: Scene) {
    val happy = scene.happy
    val hit = scene.kind.hit
    for (row in 0 until 3) {
      val s = (15 + row * 4) * u
      val y = H * (0.615f + row * 0.06f)
      val gap = s * 1.32f
      // The stand they sit in
      pen.fill = Look.INK
      pen.rect(-20 * u, y + s * 0.5f, W + 40 * u, H * 0.3f)
      var i = -1
      while (i * gap < W + gap) {
        val id = row * 100 + i
        val x = (i + (row % 2) / 2f) * gap + (chance(id) - 0.5f) * 5 * u
        // A few fans of the other side sit in one corner, and have their own opinion.
        val away = !happy && x > W * 0.8f
        val glad = happy || away
        val joy = part(t, hit + (if (glad) abs(x / W - 0.5f) * 0.3f else 0.1f) + chance(id + 7) * 0.12f, hit + 0.35f)
        val jump = if (glad) abs(sin(t * (7 + chance(id + 3) * 3) + chance(id) * TAU)) * s * (if (away) 0.45f else 0.85f) * joy else 0f
        val slump = if (glad) 0f else slowDown(part(t, hit + 0.15f + chance(id) * 0.5f, hit + 0.8f + chance(id) * 0.5f))
        val light = (0.6f + row * 0.2f) * (if (happy) 1f else 0.5f + 0.6f * lights[if (x < W / 2) 0 else 1])
        val shirt = when {
          glad && chance(id + 11) > (if (away) 0.4f else 0.62f) -> if (away) Look.PAPER else Look.ACCENT
          row == 2 || chance(id + 13) > 0.7f -> Look.PALE
          else -> Look.SLATE
        }
        pen.both(lit(shirt, light))
        fan(x, y - jump + slump * s * 0.16f, s, if (glad) joy else 0f, slump)
        if (happy && row == 1 && i % 4 == 1) flag(x + s * 0.5f, y - jump - s * 0.7f, s * 1.5f, t + chance(id) * 3, joy)
        i++
      }
    }
    // Phones and cameras in the stands
    if (happy) {
      pen.fill = Look.PAPER
      for (i in 0 until 26) {
        val spark = part(t, hit + chance(i) * 1.7f, hit + chance(i) * 1.7f + 0.13f)
        if (spark == 0f || spark == 1f) continue
        pen.alpha = sin(spark * PI)
        star(chance(i + 40) * W, H * (0.6f + chance(i + 80) * 0.18f), 8 * u)
      }
    }
    pen.alpha = 1f
  }

  /** One person from the waist up. `up`: arms from the sides into the air. `head`: hands on the head instead. */
  private fun fan(x: Float, y: Float, s: Float, up: Float, head: Float) {
    pen.circle(x, y + head * s * 0.08f, s * 0.27f)
    pen.roundRect(x - s * 0.4f, y + s * 0.32f, s * 0.8f, s * 1.2f, s * 0.24f)
    pen.width = s * 0.19f
    pen.round = true
    pen.begin()
    for (side in SIDES) {
      pen.move(x + side * s * 0.32f, y + s * 0.45f)
      if (head > 0.05f) {
        pen.line(x + side * s * mix(0.5f, 0.58f, head), y + s * mix(0.8f, 0.02f, head))
        pen.line(x + side * s * mix(0.5f, 0.13f, head), y + s * mix(1.1f, -0.24f, head))
      } else {
        pen.line(x + side * s * mix(0.52f, 0.62f, up), y + s * mix(0.8f, 0f, up))
        pen.line(x + side * s * 0.5f, y + s * mix(1.1f, -0.62f, up))
      }
    }
    pen.line()
  }

  private fun flag(x: Float, y: Float, s: Float, t: Float, up: Float) {
    if (up < 0.2f) return
    pen.save()
    pen.alpha = 1f
    pen.translate(x, y)
    pen.rotate(sin(t * 6) * 0.3f)
    pen.fill = Look.PALE
    pen.rect(-s * 0.03f, -s * 1.1f, s * 0.06f, s * 1.3f)
    pen.fill = Look.ACCENT
    pen.begin()
    pen.move(0f, -s * 1.1f)
    for (i in 0..8) pen.line(s * i / 8, -s * 1.1f + sin(i * 0.9f - t * 12) * s * 0.07f * (i / 8f))
    for (i in 8 downTo 0) pen.line(s * i / 8, -s * 0.5f + sin(i * 0.9f - t * 12) * s * 0.07f * (i / 8f))
    pen.fill()
    pen.restore()
  }

  private fun star(x: Float, y: Float, r: Float) {
    pen.begin()
    for (i in 0 until 8) {
      val far = if (i % 2 == 1) r * 0.16f else r
      pen.line(x + cos(i * TAU / 8) * far, y + sin(i * TAU / 8) * far)
    }
    pen.fill()
  }

  /** The lit advertising boards along the rope. */
  private fun boards(W: Float, H: Float, u: Float, t: Float, scene: Scene) {
    val happy = scene.happy
    val top = H * 0.795f
    val tall = H * 0.07f
    pen.fill = Look.INK
    pen.rect(-20 * u, top, W + 40 * u, tall)
    val since = t - scene.kind.hit
    pen.font(face, tall * 0.86f)
    val foot = top + tall * 0.5f + pen.middle()
    val step = 26 * u
    val slide = if (happy) (t * 70 * u) % step else 0f
    var x = -step
    while (x < W + step) {
      val at = x + slide
      // After a four the light runs along the boards from where the ball hit them.
      val wave = if (scene.kind == Kind.FOUR && happy && since > 0) clamp(1 - abs(W * 0.94f - at - since * W * 1.5f) / (W * 0.16f)) else 0f
      if (wave > 0) {
        pen.alpha = wave
        pen.fill = Look.ACCENT
        pen.rect(at - step * 0.25f, top, step, tall)
      }
      pen.alpha = if (happy) 0.95f else 0.12f + 0.5f * lights[if (x < W / 2) 0 else 1]
      pen.fill = if (wave > 0.5f) Look.INK else if (happy) Look.ACCENT else Look.PALE
      pen.text(scene.kind.sign, at, foot)
      x += step
    }
    pen.alpha = 1f
  }

  private fun turf(W: Float, H: Float, happy: Boolean) {
    val top = H * 0.865f
    pen.fill = Look.INK
    pen.rect(-20f, top, W + 40, H)
    pen.fill = Look.ACCENT_DEEP
    val light = if (happy) 1f else 0.3f + 0.35f * (lights[0] + lights[1])
    for (i in 0 until 12) {
      pen.alpha = (if (i % 2 == 1) 0.72f else 0.56f) * light
      pen.begin()
      pen.move(W * (i / 12f), top)
      pen.line(W * ((i + 1) / 12f), top)
      pen.line(W * (0.5f + ((i + 1) / 12f - 0.5f) * 1.6f), H + 20)
      pen.line(W * (0.5f + (i / 12f - 0.5f) * 1.6f), H + 20)
      pen.fill()
    }
    pen.alpha = 1f
  }

  private fun ball(x: Float, y: Float, r: Float, turn: Float) {
    pen.save()
    pen.translate(x, y)
    pen.rotate(turn)
    pen.fill = Look.PAPER
    pen.stroke = Look.INK
    pen.width = r * 0.13f
    pen.round = false
    pen.circle(0f, 0f, r)
    pen.ring(0f, 0f, r)
    // The seam, stitch by stitch
    for (side in SIDES) {
      var a = -0.58f
      while (a < 0.58f) {
        val from = if (side > 0) PI + a else a
        pen.begin()
        pen.arc(side * r * 1.75f, 0f, r * 1.6f, from, from + 0.1f)
        pen.line()
        a += 0.181f
      }
    }
    pen.restore()
  }

  /** Six. For us it comes over our heads; for them it only gets smaller. */
  private fun flight(W: Float, H: Float, u: Float, t: Float, happy: Boolean) {
    val k = part(t, 0.16f, if (happy) 1.05f else 1.25f)
    if (k == 0f || k == 1f) return
    fun x(k: Float) = W * mix(0.1f, if (happy) 0.95f else 0.74f, k)
    fun y(k: Float) = H * (0.92f - sin(k * PI * (if (happy) 0.62f else 0.56f)) * (if (happy) 1.02f else 0.86f))
    fun r(k: Float) = if (happy) u * mix(6f, 40f, k.pow(1.6f)) else u * mix(12f, 2.5f, slowDown(k))
    pen.fill = if (happy) Look.ACCENT else Look.PALE
    for (i in 16 downTo 1) {
      val then = k - i * 0.018f
      if (then < 0) continue
      pen.alpha = (1 - i / 17f) * (if (happy) 0.5f else 0.25f)
      pen.circle(x(then), y(then), r(then) * (1 - i / 22f))
    }
    pen.alpha = 1f
    ball(x(k), y(k), r(k), t * 14)
  }

  /** Four: when the ball has run this part of the way to the rope. */
  private fun ballAt(across: Float) = 0.2f + 0.75f * clamp(across / 0.93f)

  private fun race(W: Float, H: Float, u: Float, t: Float, happy: Boolean) {
    val hit = Kind.FOUR.hit
    val k = part(t, 0.2f, hit)
    val since = t - hit
    val ground = H * 0.905f
    fun x(k: Float) = W * mix(-0.08f, 0.93f, k)
    fun y(k: Float) = ground - abs(sin(k * 11)) * 15 * u * (1 - k)
    // Grass thrown up on the way
    pen.fill = Look.ACCENT_DEEP
    for (i in 0 until 30) {
      val age = t - (0.22f + (i / 30f) * 0.72f)
      if (age < 0 || age > 0.5f) continue
      pen.alpha = 1 - age / 0.5f
      pen.rect(x(i / 30f) - (30 + chance(i) * 60) * u * age, ground - (110 + chance(i + 9) * 130) * u * age + 420 * u * age * age, 3.5f * u, 6 * u)
    }
    pen.alpha = 1f
    if (k == 0f) return
    if (k < 1) {
      pen.fill = if (happy) Look.ACCENT else Look.PALE
      for (i in 1 until 9) {
        val then = (k - i * 0.022f).coerceAtLeast(0f)
        pen.alpha = 0.4f * (1 - i / 9f)
        pen.circle(x(then), y(then), (13 - i) * u)
      }
      pen.alpha = 1f
    }
    // It bounces back a little from the boards, and lies still.
    val back = slowDown(part(since, 0f, 0.7f))
    ball(x(k) - back * 34 * u, y(k) - abs(sin(back * 7)) * 12 * u * (1 - back), 13 * u, if (t < hit) t * 22 else hit * 22 - back * 3)
  }

  private fun stumps(W: Float, H: Float, u: Float, t: Float, happy: Boolean) {
    val hit = Kind.WICKET.hit
    val foot = H * 0.93f
    val tall = H * 0.46f
    val thick = 11 * u
    val middle = W * 0.8f
    // Bad news happens at half speed.
    val since = (t - hit - (if (happy) 0.05f else 0f)).coerceAtLeast(0f) * (if (happy) 1f else 0.5f)
    val wood = if (happy) Look.PAPER else Look.PALE

    val coming = part(t, 0.12f, hit)
    if (coming > 0 && since < 0.5f) {
      val x = if (since > 0) middle - 60 * u * since else W * mix(-0.1f, 0.75f, coming)
      val y = if (since > 0) H * 0.68f + 700 * u * since * since else H * mix(0.5f, 0.68f, coming)
      if (since == 0f) {
        pen.fill = if (happy) Look.ACCENT else Look.PALE
        for (i in 1 until 12) {
          pen.alpha = 0.4f * (1 - i / 12f)
          pen.circle(x - i * 13 * u, y - i * 2.4f * u, 13 * u * (1 - i / 15f))
        }
      }
      pen.alpha = 1f
      ball(x, y, 14 * u, t * 18)
    }

    fun stick(x: Float, y: Float, long: Float, turn: Float) {
      pen.save()
      pen.translate(x, y)
      pen.rotate(turn)
      pen.fill = Look.INK
      pen.roundRect(-thick / 2 - 2 * u, -long - 2 * u, thick + 4 * u, long + 4 * u, 4 * u)
      pen.fill = wood
      pen.roundRect(-thick / 2, -long, thick, long, 3 * u)
      pen.restore()
    }
    for (i in -1..1) {
      val x = middle + i * 25 * u
      if (since == 0f) {
        stick(x, foot, tall, 0f)
        continue
      }
      // The foot stays in the ground and leans; the rest breaks off and flies.
      stick(x, foot, tall * 0.42f, slowDown(part(since, 0f, 0.35f)) * (0.2f + (i + 1) * 0.16f))
      val vx = (70 + (i + 1) * 75) * u
      val vy = -(330 + (1 - abs(i)) * 130) * u
      stick(x + vx * since, foot - tall * 0.44f + vy * since + 620 * u * since * since, tall * 0.55f, (3 + i * 2.4f) * since)
    }
    // The bails are lit, as in the real thing.
    pen.fill = if (happy) Look.ACCENT else Look.PALE
    for (side in SIDES) {
      val vx = side * 120 * u - 20 * u
      val vy = -430 * u
      for (echo in (if (since > 0) 6 else 0) downTo 0) {
        val then = (since - echo * 0.022f).coerceAtLeast(0f)
        pen.save()
        pen.alpha = if (echo > 0) 0.3f * (1 - echo / 7f) else 1f
        pen.translate(middle + side * 12.5f * u + vx * then, foot - tall - 5 * u + vy * then + 560 * u * then * then)
        pen.rotate(side * 11 * then)
        pen.roundRect(-12 * u, -3.5f * u, 24 * u, 7 * u, 3 * u)
        pen.restore()
      }
    }
    if (since > 0 && since < 0.7f) {
      pen.fill = wood
      pen.alpha = 1 - since / 0.7f
      for (i in 0 until 22) {
        val a = chance(i) * TAU
        val v = (120 + chance(i + 5) * 260) * u
        pen.rect(middle + cos(a) * v * since, H * 0.62f + sin(a) * v * since + 380 * u * since * since, 5 * u, 2.5f * u)
      }
    }
    pen.alpha = 1f
  }

  private fun rain(W: Float, H: Float, u: Float, t: Float) {
    val heavy = part(t, 0.7f, 1.3f)
    pen.stroke = Look.PALE
    pen.width = 1.4f * u
    pen.round = false
    for (i in 0 until (60 * heavy).toInt()) {
      val fall = (t * (1.5f + chance(i) * 0.6f) + chance(i + 30)) % 1
      val x = chance(i + 60) * W * 1.15f - fall * 26 * u
      pen.alpha = 0.15f + chance(i + 90) * 0.35f
      pen.segment(x, fall * H, x - 4 * u, fall * H + 17 * u)
      if (fall > 0.93f) pen.ovalRing(x - 5 * u, H * (0.9f + chance(i) * 0.09f), 7 * u * ((fall - 0.93f) / 0.07f), 2 * u)
    }
    pen.alpha = 1f
  }

  private companion object {
    val SIDES = intArrayOf(-1, 1)
    val LEANS = floatArrayOf(-0.16f, 0.12f, -0.09f, 0.24f)
    val TILTS = floatArrayOf(-0.05f, 0.03f, 0.09f)
  }
}
