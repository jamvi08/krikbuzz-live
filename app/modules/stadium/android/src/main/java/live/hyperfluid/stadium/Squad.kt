package live.hyperfluid.stadium

import android.graphics.LinearGradient
import android.graphics.RectF
import android.graphics.Shader
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.tan

/**
 * The view from a seat in the stands, over the whole screen, carried over from web/src/squad.ts: fans
 * in the row in front, and the cheer squad behind them. One can look through all of it. As in
 * Stadium.kt, every picture is worked out from the time alone.
 */

/** How long the stadium covers the scoreboard, in seconds: shorter than the wait for the next ball. */
internal const val BAND = 2.45f

/** One count of the dance, which is one beat of the drums (140 a minute). */
private const val COUNT = 60f / 140
private const val COUNTS = 8

/** How long the view stays, in seconds. */
internal fun showLasts(scene: Scene) = scene.kind.hit + if (scene.happy) COUNTS * COUNT + 0.35f else 2.6f

/** The night and the beams let this much less of themselves be seen, so that the page shines through. */
private const val SEEN = 0.9f

/**
 * A figure: [out, bend] for the left arm, the right arm, the left leg and the right leg. Angles are in
 * turns of a half circle: 0 hangs down, 0.5 points to the side, 1 points up. The second joint adds to the first.
 */
private class Pose(val limbs: FloatArray = FloatArray(8), var lean: Float = 0f, var air: Float = 0f) {
  var tilt = lean * -0.6f

  /** 1 smiles, 0 does not. */
  var smile = 1f

  fun between(a: Pose, b: Pose, k: Float) {
    for (i in limbs.indices) limbs[i] = mix(a.limbs[i], b.limbs[i], k)
    air = max(0f, mix(a.air, b.air, k))
    lean = mix(a.lean, b.lean, k)
    tilt = mix(a.tilt, b.tilt, k)
    smile = 1f
  }

  fun turn() {
    for (i in intArrayOf(0, 1, 4, 5)) limbs[i] = limbs[i + 2].also { limbs[i + 2] = limbs[i] }
    lean = -lean
    tilt = -tilt
  }
}

private val STAND = floatArrayOf(0.05f, 0f, 0.05f, 0f)
private val WIDE = floatArrayOf(0.13f, -0.05f, 0.13f, -0.05f)
private val DEEP = floatArrayOf(0.2f, -0.24f, 0.2f, -0.24f)
private val STEP = floatArrayOf(0.06f, 0f, 0.24f, -0.1f)
private val STEP_BACK = floatArrayOf(0.24f, -0.1f, 0.06f, 0f)
private val CLAP = floatArrayOf(0.16f, -0.86f, 0.16f, -0.86f)
private val READY = Pose(CLAP + DEEP)

/** Eight counts: V, clap, punch, punch, wings, clap, star jump, V. */
private val ROUTINE = arrayOf(
  Pose(floatArrayOf(0.8f, 0.02f, 0.8f, 0.02f) + WIDE),
  Pose(CLAP + DEEP),
  Pose(floatArrayOf(0.3f, -0.62f, 0.94f, 0.03f) + STEP, 0.05f),
  Pose(floatArrayOf(0.94f, 0.03f, 0.3f, -0.62f) + STEP_BACK, -0.05f),
  Pose(floatArrayOf(0.52f, 0f, 0.52f, 0f) + WIDE),
  Pose(CLAP + DEEP),
  Pose(floatArrayOf(0.78f, 0f, 0.78f, 0f, 0.27f, -0.04f, 0.27f, -0.04f), 0f, 0.17f),
  Pose(floatArrayOf(0.86f, 0.02f, 0.86f, 0.02f) + WIDE),
)

private val SKIN = intArrayOf(1, 0, 2, 1, 2, 0, 1)
private val HAIR = intArrayOf(0, 1, 2, 2, 0, 1, 0)

internal class Squad(private val pen: Pen) {
  private val pose = Pose()

  /** x, y and size of each of them, the furthest first. */
  private var places = FloatArray(0)

  /**
   * `board` is what one sees of the scoreboard and stays free. `under` is where it ends, also when it is
   * scrolled away. While the stadium covers it, only the strip with the news and the score stays free.
   */
  fun draw(W: Float, H: Float, t: Float, scene: Scene, board: RectF, under: Float, strip: Float) {
    val happy = scene.happy
    val hit = scene.kind.hit
    pen.alpha = 1f

    // Night falls over the page. The scoreboard has its own lights.
    pen.canvas.save()
    pen.leave(board.left, board.top, board.right, board.bottom)
    pen.gradient = LinearGradient(0f, 0f, 0f, H, thin(Look.INK, SEEN * if (happy) 0.74f else 0.78f), thin(Look.INK, SEEN * if (happy) 0.94f else 0.95f), Shader.TileMode.CLAMP)
    pen.rect(0f, 0f, W, H)
    pen.gradient = null
    if (happy) beams(W, H, t)
    pen.canvas.restore()

    pen.canvas.save()
    pen.leave(board.left, mix(strip, board.top, part(t, BAND - 0.25f, BAND)), board.right, board.bottom)
    formation(W, H, under)
    for (i in 0 until places.size / 3) {
      val (x, y, size) = Triple(places[i * 3], places[i * 3 + 1], places[i * 3 + 2])
      val aside = abs(x / W - 0.5f)
      val late = 0.05f + aside * 0.25f
      val come = if (happy) overshoot(part(t, hit + late - 0.12f, hit + late + 0.22f)) else slowDown(part(t, 0.1f + i * 0.06f, 0.6f + i * 0.06f))
      if (happy) dance((t - hit - aside * 0.12f) / COUNT, i % 2 == 1) else gloom(t, i)
      cheerleader(x, mix(H + size * 0.4f, y, come), size, pose, t, i)
    }
    frontRow(W, H, t, hit, happy)
    if (happy) paper(W, H, max(H * 0.3f, under), t - hit, showLasts(scene) - hit) else rain(W, H, t)
    pen.canvas.restore()
  }

  /** On a phone one of them leads and fills the screen; a wide screen has a line. */
  private fun formation(W: Float, H: Float, under: Float) {
    val ground = H - min(H * 0.05f, 46f)
    // Their faces stay under the scoreboard, and only the pom-poms fly over it. Once it is scrolled away they take all the room.
    val room = min(ground - min(under, H * 0.5f), H * 0.8f)
    if (W < 700) {
      val size = min(room * 0.96f, W * 1.14f)
      if (places.size != 9) places = FloatArray(9)
      put(0, W * 0.16f, ground - size * 0.09f, size * 0.8f)
      put(1, W * 0.84f, ground - size * 0.09f, size * 0.8f)
      put(2, W / 2, ground, size)
      return
    }
    val size = min(room * 0.96f, 460f)
    val many = max(3, floor(W / (size * 0.62f)).toInt()) or 1
    if (places.size != many * 3) places = FloatArray(many * 3)
    var next = 0
    for (row in 1 downTo 0) for (i in row until many step 2) {
      put(next++, (i + 0.5f) / many * W, ground - row * size * 0.09f, if (row == 0) size else size * 0.86f)
    }
  }

  private fun put(i: Int, x: Float, y: Float, size: Float) {
    places[i * 3] = x
    places[i * 3 + 1] = y
    places[i * 3 + 2] = size
  }

  private fun dance(beat: Float, mirrored: Boolean) {
    val count = max(0f, beat)
    val step = floor(count).toInt()
    // Quickly into the next figure, and then hold it: that is what makes it look sharp.
    pose.between(if (step == 0) READY else ROUTINE[(step - 1) % COUNTS], ROUTINE[step % COUNTS], overshoot(part(count - step, 0f, 0.55f)))
    pose.tilt += sin(count * PI) * 0.04f
    if (mirrored) pose.turn()
  }

  /** Bad news: pom-poms down, heads down. */
  private fun gloom(t: Float, i: Int) {
    val sag = slowDown(part(t, 0.5f + i * 0.08f, 1.3f + i * 0.08f))
    val sway = sin(t * 1.6f + i) * 0.012f
    for (arm in 0..2 step 2) {
      pose.limbs[arm] = mix(0.3f, 0.09f, sag)
      pose.limbs[arm + 1] = mix(-0.5f, 0.02f, sag)
    }
    STAND.copyInto(pose.limbs, 4)
    pose.air = 0f
    pose.lean = sway
    pose.tilt = sag * (if (i % 2 == 1) -0.16f else 0.16f) + sway
    pose.smile = 1 - sag
  }

  // Knee and foot of the left leg, then of the right one: x, y, x, y.
  private val legs = FloatArray(8)

  /** `s` is her height, (x, y) where she stands. Drawn twice: first a dark edge around all of it, then the colours. */
  private fun cheerleader(x: Float, y: Float, s: Float, p: Pose, t: Float, i: Int) {
    val skin = Look.SKINS[SKIN[i % 7]]
    val hair = Look.HAIRS[HAIR[i % 7]]
    // Legs first: the hips hang where the lower foot touches the ground.
    for (n in 0..1) {
      val side = n * 2 - 1
      val out = p.limbs[4 + n * 2]
      val bent = out + p.limbs[5 + n * 2]
      val at = n * 4
      legs[at] = side * (0.042f + sin(out * PI) * 0.235f)
      legs[at + 1] = cos(out * PI) * 0.235f
      legs[at + 2] = legs[at] + side * sin(bent * PI) * 0.235f
      legs[at + 3] = legs[at + 1] + cos(bent * PI) * 0.235f
    }
    val hips = -max(legs[3], legs[7]) - 0.025f - p.air

    pen.save()
    pen.translate(x, y)
    pen.scale(s, s)
    // The shadow stays on the ground and shrinks when she jumps.
    pen.fill = thin(Look.INK, 0.4f)
    pen.oval(0f, 0f, 0.2f - p.air * 0.5f, 0.022f)
    pen.translate(0f, hips)
    pen.round = true

    for (pass in 0..1) {
      val edge = if (pass == 0) 0.016f else 0f
      for (n in 0..1) {
        val side = n * 2 - 1
        val at = n * 4
        limb(edge, 0.066f, Look.ACCENT_DEEP, side * 0.042f, 0f, legs[at], legs[at + 1])
        limb(edge, 0.05f, Look.ACCENT_DEEP, legs[at], legs[at + 1], legs[at + 2], legs[at + 3])
        limb(edge, 0.042f, Look.PAPER, legs[at + 2], legs[at + 3], legs[at + 2] + side * 0.028f, legs[at + 3] + 0.006f)
      }

      pen.save()
      pen.rotate(p.lean * PI)
      ponytail(edge, hair, p, t, i)
      skirt(edge, p, t, i)
      top(edge)

      // Head
      pen.save()
      pen.translate(0f, -0.3f)
      pen.rotate(p.tilt * PI * 0.6f)
      limb(edge, 0.042f, skin, 0f, 0.01f, 0f, -0.04f)
      egg(edge, hair, -0.1f, 0.074f, 0.078f)
      egg(edge, skin, -0.088f, 0.058f, 0.066f)
      if (edge == 0f) face(hair, p.smile > 0.5f)
      pen.restore()

      // Arms, and what they are here for
      for (n in 0..1) {
        val side = n * 2 - 1
        val out = p.limbs[n * 2]
        val bent = out + p.limbs[n * 2 + 1]
        val elbowX = side * (0.082f + sin(out * PI) * 0.15f)
        val elbowY = -0.262f + cos(out * PI) * 0.15f
        val handX = elbowX + side * sin(bent * PI) * 0.14f
        val handY = elbowY + cos(bent * PI) * 0.14f
        pen.both(if (edge > 0) Look.INK else Look.PAPER)
        pen.width = 0.05f + edge
        pen.begin()
        pen.move(side * 0.082f, -0.262f)
        pen.line(elbowX, elbowY)
        pen.line(handX, handY)
        pen.line()
        pompom(handX, handY, n, edge, p.smile > 0.5f, t)
      }
      pen.restore()
    }
    pen.restore()
    pen.round = false
  }

  private fun limb(edge: Float, width: Float, colour: Int, x1: Float, y1: Float, x2: Float, y2: Float) {
    pen.stroke = if (edge > 0) Look.INK else colour
    pen.width = width + edge
    pen.segment(x1, y1, x2, y2)
  }

  private fun egg(edge: Float, colour: Int, y: Float, rx: Float, ry: Float) {
    pen.both(if (edge > 0) Look.INK else colour)
    pen.width = max(edge, 0.002f)
    pen.ovalRing(0f, y, rx, ry)
    pen.oval(0f, y, rx, ry)
  }

  /** Paints the path that was just drawn, with its edge. */
  private fun shape(edge: Float, colour: Int) {
    pen.both(if (edge > 0) Look.INK else colour)
    pen.width = max(edge, 0.002f)
    pen.close()
    pen.line()
    pen.fill()
  }

  private fun ponytail(edge: Float, hair: Int, p: Pose, t: Float, i: Int) {
    val swing = sin(t * 7.3f + i * 2) * 0.05f * (0.3f + p.smile)
    pen.stroke = if (edge > 0) Look.INK else hair
    pen.width = 0.046f + edge
    for (side in -1..1 step 2) {
      if (i % 3 != 1 && side != (if (i % 2 == 1) -1 else 1)) continue
      pen.begin()
      pen.move(side * 0.045f, -0.43f)
      pen.curve(side * 0.14f + swing, -0.42f - p.air * 0.3f, side * 0.125f + swing * 1.8f, -0.27f - p.air * 0.5f)
      pen.line()
    }
  }

  /** It swings after the hips, and lifts in the air. */
  private fun skirt(edge: Float, p: Pose, t: Float, i: Int) {
    val flare = 0.135f + p.air * 0.16f + abs(sin(t * 9 + i)) * 0.008f * p.smile
    val hem = 0.15f - p.air * 0.12f
    pen.begin()
    pen.move(-0.066f, -0.05f)
    pen.line(0.066f, -0.05f)
    for (n in 0..10) pen.line(mix(flare, -flare, n / 10f), hem + (if (n % 2 == 1) 0.012f else 0f) - (n / 5f - 1) * (n / 5f - 1) * 0.02f)
    shape(edge, Look.ACCENT)
    if (edge > 0) return
    // Pleats
    pen.fill = Look.ACCENT_DEEP
    for (n in 1..9 step 2) {
      pen.begin()
      pen.move(mix(0.06f, -0.06f, n / 10f), -0.035f)
      pen.line(mix(flare, -flare, (n - 0.35f) / 10), hem - 0.004f)
      pen.line(mix(flare, -flare, (n + 0.35f) / 10), hem - 0.004f)
      pen.fill()
    }
  }

  /** With long sleeves. */
  private fun top(edge: Float) {
    pen.begin()
    pen.move(-0.066f, -0.04f)
    pen.curve(-0.058f, -0.14f, -0.09f, -0.27f)
    pen.curve(-0.06f, -0.3f, 0f, -0.3f)
    pen.curve(0.06f, -0.3f, 0.09f, -0.27f)
    pen.curve(0.058f, -0.14f, 0.066f, -0.04f)
    shape(edge, Look.PAPER)
    if (edge > 0) return
    pen.stroke = Look.ACCENT
    pen.width = 0.03f
    pen.begin()
    pen.move(-0.074f, -0.225f)
    pen.line(0f, -0.155f)
    pen.line(0.074f, -0.225f)
    pen.line()
    pen.width = 0.022f
    pen.segment(-0.058f, -0.05f, 0.058f, -0.05f)
  }

  private fun face(hair: Int, smiling: Boolean) {
    // Hair over the forehead, and a bow
    pen.fill = hair
    pen.begin()
    pen.move(-0.06f, -0.085f)
    pen.curve(-0.05f, -0.14f, 0.012f, -0.135f)
    pen.curve(0.052f, -0.13f, 0.061f, -0.082f)
    pen.curve(0.075f, -0.17f, 0f, -0.176f)
    pen.curve(-0.075f, -0.17f, -0.06f, -0.085f)
    pen.fill()
    pen.fill = Look.ACCENT
    for (side in -1..1 step 2) {
      pen.save()
      pen.translate(side * 0.026f, -0.18f)
      pen.rotate(side * -0.4f)
      pen.oval(0f, 0f, 0.026f, 0.014f)
      pen.restore()
    }
    pen.stroke = Look.INK
    pen.width = 0.007f
    for (side in -1..1 step 2) {
      pen.begin()
      if (smiling) pen.arc(side * 0.023f, -0.084f, 0.01f, PI, TAU) // eyes that laugh
      else pen.arc(side * 0.023f, -0.088f, 0.01f, 0.2f, PI - 0.2f)
      pen.line()
    }
    pen.begin()
    if (smiling) {
      pen.arc(0f, -0.063f, 0.024f, 0.15f, PI - 0.15f)
      pen.close()
      pen.fill = Look.PAPER
      pen.fill()
    } else {
      pen.arc(0f, -0.036f, 0.014f, PI + 0.4f, TAU - 0.4f)
    }
    pen.line()
  }

  private fun pompom(x: Float, y: Float, n: Int, edge: Float, lively: Boolean, t: Float) {
    val shake = if (lively) floor(t * 24).toInt() * 13 else 0
    for (layer in 0..(if (edge > 0) 0 else 2)) {
      pen.stroke = if (edge > 0) Look.INK else if (layer == 0) Look.ACCENT_DEEP else if (layer == 1) Look.ACCENT else Look.PAPER
      pen.width = (if (layer == 2) 0.012f else 0.022f) + edge
      pen.begin()
      val many = if (layer == 2) 9 else 18
      for (k in 0 until many) {
        val angle = (k + layer * 0.5f) / many * TAU + chance(k + shake + n * 50) * 0.3f
        val long = 0.094f * (1 - layer * 0.2f) * (0.78f + 0.3f * chance(k + shake + layer * 31 + n * 77))
        val (dx, dy) = Pair(cos(angle) * long, sin(angle) * long)
        pen.move(x, y)
        // Strands hang a little.
        pen.curve(x + dx * 0.6f, y + dy * 0.6f - 0.01f, x + dx, y + dy + 0.012f)
      }
      pen.line()
    }
  }

  /** Light from the masts sweeps over the stands. */
  private fun beams(W: Float, H: Float, t: Float) {
    for (i in 0 until 4) {
      val x = W * (i + 0.5f) / 4
      val swing = sin(t * 1.7f + i * 1.9f) * 0.32f
      val colour = if (i % 2 == 1) Look.ACCENT else Look.PAPER
      pen.gradient = LinearGradient(x, -20f, x + sin(swing) * H, H, thin(colour, 0.42f * SEEN), thin(colour, 0f), Shader.TileMode.CLAMP)
      pen.begin()
      pen.move(x - 6, -20f)
      pen.line(x + 6, -20f)
      pen.line(x + tan(swing + 0.13f) * H, H)
      pen.line(x + tan(swing - 0.13f) * H, H)
      pen.fill()
    }
    pen.gradient = null
  }

  /** The people in the row in front of you, from behind. */
  private fun frontRow(W: Float, H: Float, t: Float, hit: Float, happy: Boolean) {
    val s = min(W / 5.2f, 84f)
    val gap = s * 1.12f
    val up = part(t, 0f, 0.35f)
    pen.round = true
    var i = -1
    while (i * gap < W + gap) {
      val id = 500 + i
      val joy = if (happy) part(t, hit + chance(id) * 0.15f, hit + 0.2f + chance(id) * 0.2f) else 0f
      val grief = if (happy) 0f else slowDown(part(t, hit + 0.1f + chance(id) * 0.4f, hit + 0.8f + chance(id) * 0.4f))
      val x = (i + 0.35f + chance(id) * 0.3f) * gap
      val jump = abs(sin(t * (6.5f + chance(id + 2)) + chance(id) * TAU)) * s * 0.3f * joy
      val y = H - s * (0.42f + chance(id + 9) * 0.16f) + (1 - slowDown(up)) * s * 1.6f - jump + grief * s * 0.12f
      pen.both(lit(Look.SLATE, 0.1f + chance(id + 3) * 0.25f))
      pen.circle(x, y, s * 0.23f)
      pen.roundRect(x - s * 0.42f, y + s * 0.3f, s * 0.84f, s * 1.6f, s * 0.24f)
      pen.width = s * 0.17f
      val raised = chance(id + 6) > 0.25f
      for (side in -1..1 step 2) {
        val k = if (raised || side > 0) joy else 0f
        pen.begin()
        pen.move(x + side * s * 0.34f, y + s * 0.44f)
        if (grief > 0) {
          pen.line(x + side * s * mix(0.5f, 0.54f, grief), y + s * mix(0.9f, 0.06f, grief))
          pen.line(x + side * s * mix(0.5f, 0.12f, grief), y + s * mix(1.2f, -0.16f, grief))
        } else {
          pen.line(x + side * s * mix(0.5f, 0.56f, k), y + s * mix(0.9f, 0.05f, k))
          pen.line(x + side * s * mix(0.5f, 0.42f, k), y + s * mix(1.2f, -0.56f, k))
        }
        pen.line()
        // Some of them film it.
        if (side > 0 && k > 0.6f && chance(id + 8) > 0.6f) {
          pen.fill = Look.PAPER
          pen.rect(x + s * 0.32f, y - s * 0.86f, s * 0.2f, s * 0.3f)
          pen.fill = Look.ACCENT
          pen.rect(x + s * 0.345f, y - s * 0.83f, s * 0.15f, s * 0.24f)
        }
      }
      i++
    }
    pen.round = false
  }

  private fun rain(W: Float, H: Float, t: Float) {
    pen.stroke = Look.PALE
    pen.width = 1.6f
    val many = min(150f, W * H / 4200) * clamp((t - 0.5f) / 0.6f)
    var i = 0
    while (i < many) {
      val fall = (t * (1.1f + chance(i) * 0.5f) + chance(i + 30)) % 1
      val x = chance(i + 60) * W * 1.1f - fall * 40
      pen.alpha = 0.2f + chance(i + 90) * 0.35f
      pen.segment(x, fall * H, x - 6, fall * H + 26)
      i++
    }
    pen.alpha = 1f
  }

  /** Paper from two cannons at the foot of the scoreboard (`from`), falling over the whole page. */
  private fun paper(W: Float, H: Float, from: Float, t: Float, ends: Float) {
    val wide = min(W, 1100f)
    pen.alpha = part(t, ends, ends - 0.45f)
    if (pen.alpha > 0) for (i in 0 until 90) {
      val age = t - chance(i + 4) * 0.12f
      if (age <= 0) continue
      val side = if (i % 2 == 1) 1 else -1
      val drag = 2.1f + chance(i) * 1.1f
      val slowed = (1 - exp(-drag * age)) / drag
      val x = (if (side > 0) W else 0f) - side * wide * (0.25f + chance(i + 1) * 1.55f) * slowed + sin(age * 5 + i) * 9
      val y = from - (650 + chance(i + 2) * 900) * slowed + 470 / drag * (age - slowed)
      if (y > H + 10) continue
      pen.save()
      pen.translate(x, y)
      pen.rotate(age * (3 + chance(i + 6) * 6) * side)
      pen.scale(1f, cos(age * (8 + chance(i + 7) * 7))) // turning over as it falls
      pen.fill = PAPERS[i % PAPERS.size]
      pen.rect(-4 - chance(i + 8) * 3, -7f, 8 + chance(i + 8) * 5, 13f)
      pen.restore()
    }
    pen.alpha = 1f
  }

  private companion object {
    val PAPERS = intArrayOf(Look.ACCENT, Look.ACCENT_DEEP, Look.PAPER, Look.ACCENT, Look.PALE, Look.ACCENT_DEEP, Look.ACCENT, Look.INK)
  }
}
