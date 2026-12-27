import CoreGraphics
import CoreText
import Foundation

// The night match behind a four, a six or a wicket, carried over from web/src/stadium.ts, as Stadium.kt
// is for Android. Every picture is worked out from the time alone, so nothing has to be remembered
// between two of them. Lengths are parts of the width W and the height H; `u` is one point on a phone
// of the usual size. Times are in seconds.

enum Kind: String, CaseIterable {
  case six, four, wicket

  var word: String { self == .six ? "SIX" : self == .four ? "FOUR" : "OUT" }
  var sign: String { self == .six ? "6" : self == .four ? "4" : "W" }

  /// When the ball is hit, reaches the rope or breaks the stumps.
  var hit: F { self == .six ? 0.5 : self == .four ? 0.95 : 0.42 }
}

struct Scene {
  let kind: Kind
  let happy: Bool
}

/// The picture to show when nothing may move.
let STILL: F = 1.45

private let SIDES: [F] = [-1, 1]
private let LEANS: [F] = [-0.16, 0.12, -0.09, 0.24]
private let TILTS: [F] = [-0.05, 0.03, 0.09]

final class Stadium {
  private let pen: Pen
  private let face: CTFont
  /// How bright the left and the right mast are.
  private var lights: [F] = [0, 0]

  init(_ pen: Pen, _ face: CTFont) {
    self.pen = pen
    self.face = face
  }

  func draw(_ W: F, _ H: F, _ t: F, _ scene: Scene) {
    let u = min(W / 390, H / 260)
    let (happy, kind) = (scene.happy, scene.kind)
    let since = t - kind.hit

    pen.save()
    pen.fill = Look.ink
    pen.rect(0, 0, W, H)
    // The blow shakes the camera.
    let force = since > 0 ? (happy ? 9 : 5) * u * exp(-7 * since) : 0
    pen.translate(sin(t * 90) * force, cos(t * 73) * force)

    floodlights(t, scene)
    sky(W, H, happy)
    if happy { rays(W, H, t, since) }
    if kind == .six { flight(W, H, u, t, happy) }
    word(W, H, u, t, scene)
    crowd(W, H, u, t, scene)
    boards(W, H, u, t, scene)
    turf(W, H, happy)
    if kind == .four { race(W, H, u, t, happy) }
    if kind == .wicket { stumps(W, H, u, t, happy) }
    if !happy && kind == .wicket { rain(W, H, u, t) }
    if happy && since > 0 && since < 0.14 {
      pen.alpha = 0.75 * (1 - since / 0.14)
      pen.fill = Look.paper
      pen.rect(-20 * u, -20 * u, W + 40 * u, H + 40 * u)
    }
    pen.restore()
    pen.alpha = 1
  }

  /// The same place between the big moments: the lamps are low, the crowd sits at the foot of the
  /// scoreboard, and `stir` (0 to 1) is how much the last ball moves them.
  func stands(_ W: F, _ H: F, _ t: F, _ stir: F) {
    let u = min(W / 390, H / 350)
    pen.alpha = 1
    pen.fill = Look.ink
    pen.rect(0, 0, W, H)
    lights = [0.5, 0.5]
    sky(W, H, false, masts: false) // no lamps behind the text
    let s = 15 * u
    let gap = s * 1.32
    for row in 0..<2 {
      let y = H - (36 - F(row) * 15) * u
      var i = -1
      while F(i) * gap < W + gap {
        let id = 300 + row * 100 + i
        let keen = stir * (chance(id + 5) > 0.45 ? 1 : 0.35)
        let jump = abs(sin(t * 9 + chance(id) * TAU)) * s * 0.4 * keen
        pen.both(lit(chance(id + 11) > 0.78 ? Look.accent : Look.slate, 0.55 + F(row) * 0.35))
        let x = (F(i) + F(row) / 2) * gap + (chance(id) - 0.5) * 5 * u
        fan(x, y - jump, s, keen > 0.5 ? clamp(stir * 1.6 - 0.4) : 0, 0)
        i += 1
      }
    }
  }

  /// When it goes wrong the masts give up one after the other.
  private func floodlights(_ t: F, _ scene: Scene) {
    if scene.happy {
      let on = part(t, 0, 0.2)
      lights = [on, on]
      return
    }
    if scene.kind != .wicket {
      lights = [0.45, 0.45]
      return
    }
    // One dip, back for a moment, then out. Quick flashes are dangerous for some people.
    func fail(_ at: F) -> F {
      let dip = mix(0.8, 0.15, part(t, at, at + 0.08))
      let back = 0.45 * part(t, at + 0.12, at + 0.2)
      let out = 0.56 * part(t, at + 0.28, at + 0.45)
      return dip + back - out
    }
    lights = [fail(0.85), fail(1.2)]
  }

  private func sky(_ W: F, _ H: F, _ happy: Bool, masts: Bool = true) {
    pen.gradient = .along(x1: 0, y1: 0, x2: 0, y2: H * 0.75, from: Look.ink, to: Look.slate)
    pen.alpha = happy ? 1 : 0.35 + 0.4 * (lights[0] + lights[1])
    pen.rect(-20, -20, W + 40, H + 40)
    pen.gradient = nil

    for side in 0...1 {
      let level = lights[side]
      let x = side == 1 ? W * 0.8 : W * 0.2
      let y = H * 0.1
      // The beam
      pen.glowing = true
      pen.gradient = .along(x1: x, y1: y, x2: W / 2, y2: H * 0.9, from: Look.paper, to: Look.black)
      pen.alpha = 0.2 * level
      pen.begin()
      pen.move(x, y)
      pen.line(side == 1 ? W * 0.02 : W * 0.4, H * 0.95)
      pen.line(side == 1 ? W * 0.6 : W * 0.98, H * 0.95)
      pen.paint()
      pen.gradient = nil
      pen.glowing = false
      if !masts { continue }
      // The mast and its lamps
      pen.alpha = 1
      pen.fill = Look.slate
      pen.rect(x - W * 0.004, y, W * 0.008, H * 0.6)
      pen.alpha = 0.2 + 0.8 * level
      pen.fill = level > 0.1 ? Look.paper : Look.slate
      for i in 0..<8 { pen.circle(x + (F(i % 4) - 1.5) * W * 0.026, y + (i < 4 ? -1 : 1) * H * 0.018, W * 0.0095) }
      if level > 0 {
        pen.glowing = true
        pen.gradient = .around(x: x, y: y, r: W * 0.2, from: Look.paper, to: Look.black)
        pen.alpha = 0.45 * level
        pen.rect(x - W * 0.2, y - W * 0.2, W * 0.4, W * 0.4)
        pen.gradient = nil
        pen.glowing = false
      }
    }
    pen.alpha = 1
  }

  private func rays(_ W: F, _ H: F, _ t: F, _ since: F) {
    let grow = slowDown(part(since, 0, 0.35))
    if grow == 0 { return }
    pen.save()
    pen.translate(W / 2, H * 0.38)
    pen.rotate(t * 0.35)
    pen.fill = Look.accent
    pen.alpha = 0.17
    for _ in 0..<12 {
      pen.rotate(TAU / 12)
      pen.begin()
      pen.move(0, 0)
      pen.arc(0, 0, W * grow, -0.13, 0.13)
      pen.paint()
    }
    pen.restore()
    // One ring runs out from the blow.
    let ring = part(since, 0, 0.55)
    if ring < 1 {
      pen.alpha = 1 - ring
      pen.stroke = Look.accent
      pen.width = mix(H * 0.07, 1, ring)
      pen.round = false
      pen.ovalRing(W / 2, H * 0.38, W * 0.75 * slowDown(ring), H * 0.55 * slowDown(ring))
    }
    pen.alpha = 1
  }

  /// Where a letter is, and how it stands. The turning point is the middle of its foot, or a nail in its corner.
  private struct Pose {
    var x: F = 0
    var y: F = 0
    var turn: F = 0
    var size: F = 1
    var alpha: F = 1
    var nail = false
  }

  private func word(_ W: F, _ H: F, _ u: F, _ t: F, _ scene: Scene) {
    let (kind, happy) = (scene.kind, scene.happy)
    let hit = kind.hit
    let px = min(H * 0.54, W * (kind == .four ? 0.46 : 0.5))
    pen.font(face, px)
    let letters = kind.word.map(String.init)
    let widths = letters.map { pen.measure($0) * 0.98 }
    let total = widths.reduce(0, +)
    let left = (kind == .wicket ? W * 0.36 : W / 2) - total / 2
    let base = H * 0.58

    /// Six and out come down on the picture all at once; four is kicked up letter by letter as the ball runs past.
    func glad(_ i: Int, _ middle: F) -> Pose? {
      let n = F(i)
      if kind == .four {
        let k = part(t, ballAt(middle / W), ballAt(middle / W) + 0.32)
        if k == 0 { return nil }
        let dance = t > 1.3 ? abs(sin((t - 1.3) * 7 - n * 0.7)) * 7 * u : 0
        return Pose(y: mix(px * 0.5, 0, overshoot(k)) - dance, turn: mix(-0.6, 0, k), size: mix(0.2, 1, overshoot(k)))
      }
      let k = part(t, hit - 0.16 + n * 0.05, hit + 0.02 + n * 0.05)
      if k == 0 { return nil }
      let beat = t > hit + 0.3 ? 1 + 0.035 * sin((t - hit) * 13 - n * 0.8) : 1
      // From in front of the camera into its place, around the middle of the word.
      let size = mix(3.4, 1, speedUp(k)) * beat
      return Pose(x: (middle - (left + total / 2)) * (size - 1), turn: mix(0.35, 0, k), size: size, alpha: k)
    }

    func sorry(_ i: Int, _ middle: F) -> Pose? {
      let n = F(i)
      if kind == .four {
        let there = part(t, 0.16 + n * 0.05, 0.34 + n * 0.05)
        if there == 0 { return nil }
        let past = part(t, ballAt(middle / W), ballAt(middle / W) + 0.5)
        return Pose(y: sin(past * PI) * -16 * u + past * 9 * u, turn: LEANS[i] * slowDown(past), alpha: there)
      }
      let from = hit + 0.12 + n * 0.13
      let k = part(t, from, from + 0.3)
      if k == 0 { return nil }
      let drop = mix(-H * 0.75, 0, speedUp(k))
      let landed = t - from - 0.3
      let bump = landed > 0 ? -abs(sin(landed * 14)) * 9 * u * exp(-6 * landed) : 0
      if kind == .wicket && i == 2 {
        // The last letter comes loose and swings from one nail.
        let loose = max(0, landed - 0.15)
        return Pose(y: drop + bump, turn: -0.62 * (1 - exp(-2.6 * loose) * cos(8.5 * loose)), nail: true)
      }
      return Pose(y: drop + bump, turn: landed > 0 ? TILTS[i] * slowDown(part(landed, 0, 0.5)) : 0)
    }

    var x = left
    for (i, letter) in letters.enumerated() {
      let w = widths[i]
      defer { x += w }
      guard let pose = happy ? glad(i, x + w / 2) : sorry(i, x + w / 2) else { continue }
      let cx = pose.nail ? x + w * 0.88 : x + w / 2
      let cy = pose.nail ? base - px * 0.68 : base
      pen.save()
      pen.alpha = pose.alpha
      pen.translate(cx + pose.x, cy + pose.y)
      pen.rotate(pose.turn)
      pen.scale(pose.size, pose.size)
      let (dx, dy) = (x - cx, base - cy)
      // A thick edge gives the letters weight.
      pen.stroke = Look.ink
      pen.width = 9 * u
      pen.text(letter, dx, dy + 3 * u, lined: true)
      pen.fill = happy ? Look.accentDeep : Look.slate
      for d in [6, 4.5, 3, 1.5] as [F] { pen.text(letter, dx, dy + d * u) }
      pen.fill = happy ? Look.accent : Look.pale
      pen.text(letter, dx, dy)
      pen.restore()
    }
    pen.alpha = 1
  }

  private func crowd(_ W: F, _ H: F, _ u: F, _ t: F, _ scene: Scene) {
    let happy = scene.happy
    let hit = scene.kind.hit
    for row in 0..<3 {
      let s = (15 + F(row) * 4) * u
      let y = H * (0.615 + F(row) * 0.06)
      let gap = s * 1.32
      // The stand they sit in
      pen.fill = Look.ink
      pen.rect(-20 * u, y + s * 0.5, W + 40 * u, H * 0.3)
      var i = -1
      while F(i) * gap < W + gap {
        let id = row * 100 + i
        let x = (F(i) + F(row % 2) / 2) * gap + (chance(id) - 0.5) * 5 * u
        // A few fans of the other side sit in one corner, and have their own opinion.
        let away = !happy && x > W * 0.8
        let glad = happy || away
        let late = glad ? abs(x / W - 0.5) * 0.3 : 0.1
        let joy = part(t, hit + late + chance(id + 7) * 0.12, hit + 0.35)
        let leap = abs(sin(t * (7 + chance(id + 3) * 3) + chance(id) * TAU))
        let jump = glad ? leap * s * (away ? 0.45 : 0.85) * joy : 0
        let slump = glad ? 0 : slowDown(part(t, hit + 0.15 + chance(id) * 0.5, hit + 0.8 + chance(id) * 0.5))
        let light = (0.6 + F(row) * 0.2) * (happy ? 1 : 0.5 + 0.6 * lights[x < W / 2 ? 0 : 1])
        let shirt: Colour
        if glad && chance(id + 11) > (away ? 0.4 : 0.62) {
          shirt = away ? Look.paper : Look.accent
        } else {
          shirt = row == 2 || chance(id + 13) > 0.7 ? Look.pale : Look.slate
        }
        pen.both(lit(shirt, light))
        fan(x, y - jump + slump * s * 0.16, s, glad ? joy : 0, slump)
        if happy && row == 1 && i % 4 == 1 { flag(x + s * 0.5, y - jump - s * 0.7, s * 1.5, t + chance(id) * 3, joy) }
        i += 1
      }
    }
    // Phones and cameras in the stands
    if happy {
      pen.fill = Look.paper
      for i in 0..<26 {
        let spark = part(t, hit + chance(i) * 1.7, hit + chance(i) * 1.7 + 0.13)
        if spark == 0 || spark == 1 { continue }
        pen.alpha = sin(spark * PI)
        star(chance(i + 40) * W, H * (0.6 + chance(i + 80) * 0.18), 8 * u)
      }
    }
    pen.alpha = 1
  }

  /// One person from the waist up. `up`: arms from the sides into the air. `head`: hands on the head instead.
  private func fan(_ x: F, _ y: F, _ s: F, _ up: F, _ head: F) {
    pen.circle(x, y + head * s * 0.08, s * 0.27)
    pen.roundRect(x - s * 0.4, y + s * 0.32, s * 0.8, s * 1.2, s * 0.24)
    pen.width = s * 0.19
    pen.round = true
    pen.begin()
    for side in SIDES {
      pen.move(x + side * s * 0.32, y + s * 0.45)
      if head > 0.05 {
        pen.line(x + side * s * mix(0.5, 0.58, head), y + s * mix(0.8, 0.02, head))
        pen.line(x + side * s * mix(0.5, 0.13, head), y + s * mix(1.1, -0.24, head))
      } else {
        pen.line(x + side * s * mix(0.52, 0.62, up), y + s * mix(0.8, 0, up))
        pen.line(x + side * s * 0.5, y + s * mix(1.1, -0.62, up))
      }
    }
    pen.draw()
  }

  private func flag(_ x: F, _ y: F, _ s: F, _ t: F, _ up: F) {
    if up < 0.2 { return }
    pen.save()
    pen.alpha = 1
    pen.translate(x, y)
    pen.rotate(sin(t * 6) * 0.3)
    pen.fill = Look.pale
    pen.rect(-s * 0.03, -s * 1.1, s * 0.06, s * 1.3)
    pen.fill = Look.accent
    func wave(_ i: Int) -> F { sin(F(i) * 0.9 - t * 12) * s * 0.07 * (F(i) / 8) }
    pen.begin()
    pen.move(0, -s * 1.1)
    for i in 0...8 { pen.line(s * F(i) / 8, -s * 1.1 + wave(i)) }
    for i in (0...8).reversed() { pen.line(s * F(i) / 8, -s * 0.5 + wave(i)) }
    pen.paint()
    pen.restore()
  }

  private func star(_ x: F, _ y: F, _ r: F) {
    pen.begin()
    for i in 0..<8 {
      let far = i % 2 == 1 ? r * 0.16 : r
      let angle = F(i) * TAU / 8
      pen.line(x + cos(angle) * far, y + sin(angle) * far)
    }
    pen.paint()
  }

  /// The lit advertising boards along the rope.
  private func boards(_ W: F, _ H: F, _ u: F, _ t: F, _ scene: Scene) {
    let happy = scene.happy
    let top = H * 0.795
    let tall = H * 0.07
    pen.fill = Look.ink
    pen.rect(-20 * u, top, W + 40 * u, tall)
    let since = t - scene.kind.hit
    pen.font(face, tall * 0.86)
    let foot = top + tall * 0.5 + pen.middle()
    let step = 26 * u
    let slide = happy ? (t * 70 * u).truncatingRemainder(dividingBy: step) : 0
    var x = -step
    while x < W + step {
      let at = x + slide
      // After a four the light runs along the boards from where the ball hit them.
      let runs = scene.kind == .four && happy && since > 0
      let wave = runs ? clamp(1 - abs(W * 0.94 - at - since * W * 1.5) / (W * 0.16)) : 0
      if wave > 0 {
        pen.alpha = wave
        pen.fill = Look.accent
        pen.rect(at - step * 0.25, top, step, tall)
      }
      pen.alpha = happy ? 0.95 : 0.12 + 0.5 * lights[x < W / 2 ? 0 : 1]
      pen.fill = wave > 0.5 ? Look.ink : happy ? Look.accent : Look.pale
      pen.text(scene.kind.sign, at, foot)
      x += step
    }
    pen.alpha = 1
  }

  private func turf(_ W: F, _ H: F, _ happy: Bool) {
    let top = H * 0.865
    pen.fill = Look.ink
    pen.rect(-20, top, W + 40, H)
    pen.fill = Look.accentDeep
    let light = happy ? 1 : 0.3 + 0.35 * (lights[0] + lights[1])
    for i in 0..<12 {
      let (a, b) = (F(i) / 12, F(i + 1) / 12)
      pen.alpha = (i % 2 == 1 ? 0.72 : 0.56) * light
      pen.begin()
      pen.move(W * a, top)
      pen.line(W * b, top)
      pen.line(W * (0.5 + (b - 0.5) * 1.6), H + 20)
      pen.line(W * (0.5 + (a - 0.5) * 1.6), H + 20)
      pen.paint()
    }
    pen.alpha = 1
  }

  private func ball(_ x: F, _ y: F, _ r: F, _ turn: F) {
    pen.save()
    pen.translate(x, y)
    pen.rotate(turn)
    pen.fill = Look.paper
    pen.stroke = Look.ink
    pen.width = r * 0.13
    pen.round = false
    pen.circle(0, 0, r)
    pen.ring(0, 0, r)
    // The seam, stitch by stitch
    for side in SIDES {
      var a: F = -0.58
      while a < 0.58 {
        let from = side > 0 ? PI + a : a
        pen.begin()
        pen.arc(side * r * 1.75, 0, r * 1.6, from, from + 0.1)
        pen.draw()
        a += 0.181
      }
    }
    pen.restore()
  }

  /// Six. For us it comes over our heads; for them it only gets smaller.
  private func flight(_ W: F, _ H: F, _ u: F, _ t: F, _ happy: Bool) {
    let k = part(t, 0.16, happy ? 1.05 : 1.25)
    if k == 0 || k == 1 { return }
    func x(_ k: F) -> F { W * mix(0.1, happy ? 0.95 : 0.74, k) }
    func y(_ k: F) -> F { H * (0.92 - sin(k * PI * (happy ? 0.62 : 0.56)) * (happy ? 1.02 : 0.86)) }
    func r(_ k: F) -> F { happy ? u * mix(6, 40, pow(k, 1.6)) : u * mix(12, 2.5, slowDown(k)) }
    pen.fill = happy ? Look.accent : Look.pale
    for i in (1...16).reversed() {
      let then = k - F(i) * 0.018
      if then < 0 { continue }
      pen.alpha = (1 - F(i) / 17) * (happy ? 0.5 : 0.25)
      pen.circle(x(then), y(then), r(then) * (1 - F(i) / 22))
    }
    pen.alpha = 1
    ball(x(k), y(k), r(k), t * 14)
  }

  /// Four: when the ball has run this part of the way to the rope.
  private func ballAt(_ across: F) -> F { 0.2 + 0.75 * clamp(across / 0.93) }

  private func race(_ W: F, _ H: F, _ u: F, _ t: F, _ happy: Bool) {
    let hit = Kind.four.hit
    let k = part(t, 0.2, hit)
    let since = t - hit
    let ground = H * 0.905
    func x(_ k: F) -> F { W * mix(-0.08, 0.93, k) }
    func y(_ k: F) -> F { ground - abs(sin(k * 11)) * 15 * u * (1 - k) }
    // Grass thrown up on the way
    pen.fill = Look.accentDeep
    for i in 0..<30 {
      let age = t - (0.22 + (F(i) / 30) * 0.72)
      if age < 0 || age > 0.5 { continue }
      pen.alpha = 1 - age / 0.5
      let gx = x(F(i) / 30) - (30 + chance(i) * 60) * u * age
      let gy = ground - (110 + chance(i + 9) * 130) * u * age + 420 * u * age * age
      pen.rect(gx, gy, 3.5 * u, 6 * u)
    }
    pen.alpha = 1
    if k == 0 { return }
    if k < 1 {
      pen.fill = happy ? Look.accent : Look.pale
      for i in 1..<9 {
        let then = max(0, k - F(i) * 0.022)
        pen.alpha = 0.4 * (1 - F(i) / 9)
        pen.circle(x(then), y(then), F(13 - i) * u)
      }
      pen.alpha = 1
    }
    // It bounces back a little from the boards, and lies still.
    let back = slowDown(part(since, 0, 0.7))
    let bounce = abs(sin(back * 7)) * 12 * u * (1 - back)
    ball(x(k) - back * 34 * u, y(k) - bounce, 13 * u, t < hit ? t * 22 : hit * 22 - back * 3)
  }

  private func stumps(_ W: F, _ H: F, _ u: F, _ t: F, _ happy: Bool) {
    let hit = Kind.wicket.hit
    let foot = H * 0.93
    let tall = H * 0.46
    let thick = 11 * u
    let middle = W * 0.8
    // Bad news happens at half speed.
    let since = max(0, t - hit - (happy ? 0.05 : 0)) * (happy ? 1 : 0.5)
    let wood = happy ? Look.paper : Look.pale

    let coming = part(t, 0.12, hit)
    if coming > 0 && since < 0.5 {
      let x = since > 0 ? middle - 60 * u * since : W * mix(-0.1, 0.75, coming)
      let y = since > 0 ? H * 0.68 + 700 * u * since * since : H * mix(0.5, 0.68, coming)
      if since == 0 {
        pen.fill = happy ? Look.accent : Look.pale
        for i in 1..<12 {
          let n = F(i)
          pen.alpha = 0.4 * (1 - n / 12)
          pen.circle(x - n * 13 * u, y - n * 2.4 * u, 13 * u * (1 - n / 15))
        }
      }
      pen.alpha = 1
      ball(x, y, 14 * u, t * 18)
    }

    func stick(_ x: F, _ y: F, _ long: F, _ turn: F) {
      pen.save()
      pen.translate(x, y)
      pen.rotate(turn)
      pen.fill = Look.ink
      pen.roundRect(-thick / 2 - 2 * u, -long - 2 * u, thick + 4 * u, long + 4 * u, 4 * u)
      pen.fill = wood
      pen.roundRect(-thick / 2, -long, thick, long, 3 * u)
      pen.restore()
    }
    for n in [-1, 0, 1] as [F] {
      let x = middle + n * 25 * u
      if since == 0 {
        stick(x, foot, tall, 0)
        continue
      }
      // The foot stays in the ground and leans; the rest breaks off and flies.
      stick(x, foot, tall * 0.42, slowDown(part(since, 0, 0.35)) * (0.2 + (n + 1) * 0.16))
      let vx = (70 + (n + 1) * 75) * u
      let vy = -(330 + (1 - abs(n)) * 130) * u
      let y = foot - tall * 0.44 + vy * since + 620 * u * since * since
      stick(x + vx * since, y, tall * 0.55, (3 + n * 2.4) * since)
    }
    // The bails are lit, as in the real thing.
    pen.fill = happy ? Look.accent : Look.pale
    for side in SIDES {
      let vx = side * 120 * u - 20 * u
      let vy = -430 * u
      for echo in (0...(since > 0 ? 6 : 0)).reversed() {
        let then = max(0, since - F(echo) * 0.022)
        pen.save()
        pen.alpha = echo > 0 ? 0.3 * (1 - F(echo) / 7) : 1
        pen.translate(middle + side * 12.5 * u + vx * then, foot - tall - 5 * u + vy * then + 560 * u * then * then)
        pen.rotate(side * 11 * then)
        pen.roundRect(-12 * u, -3.5 * u, 24 * u, 7 * u, 3 * u)
        pen.restore()
      }
    }
    if since > 0 && since < 0.7 {
      pen.fill = wood
      pen.alpha = 1 - since / 0.7
      for i in 0..<22 {
        let a = chance(i) * TAU
        let v = (120 + chance(i + 5) * 260) * u
        pen.rect(middle + cos(a) * v * since, H * 0.62 + sin(a) * v * since + 380 * u * since * since, 5 * u, 2.5 * u)
      }
    }
    pen.alpha = 1
  }

  private func rain(_ W: F, _ H: F, _ u: F, _ t: F) {
    let heavy = part(t, 0.7, 1.3)
    pen.stroke = Look.pale
    pen.width = 1.4 * u
    pen.round = false
    for i in 0..<Int(60 * heavy) {
      let fall = (t * (1.5 + chance(i) * 0.6) + chance(i + 30)).truncatingRemainder(dividingBy: 1)
      let x = chance(i + 60) * W * 1.15 - fall * 26 * u
      pen.alpha = 0.15 + chance(i + 90) * 0.35
      pen.segment(x, fall * H, x - 4 * u, fall * H + 17 * u)
      if fall > 0.93 { pen.ovalRing(x - 5 * u, H * (0.9 + chance(i) * 0.09), 7 * u * ((fall - 0.93) / 0.07), 2 * u) }
    }
    pen.alpha = 1
  }
}
