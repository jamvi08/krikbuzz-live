import CoreGraphics
import Foundation

// The view from a seat in the stands, over the whole screen, carried over from web/src/squad.ts, as
// Squad.kt is for Android: fans in the row in front, and the cheer squad behind them. One can look
// through all of it. As in Stadium.swift, every picture is worked out from the time alone.

/// How long the stadium covers the scoreboard, in seconds: shorter than the wait for the next ball.
let BAND: F = 2.45

/// One count of the dance, which is one beat of the drums (140 a minute).
private let COUNT: F = 60 / 140
private let COUNTS = 8

/// How long the view stays, in seconds.
func showLasts(_ scene: Scene) -> F { scene.kind.hit + (scene.happy ? F(COUNTS) * COUNT + 0.35 : 2.6) }

/// The night and the beams let this much less of themselves be seen, so that the page shines through.
private let SEEN: F = 0.9

/// A figure: [out, bend] for the left arm, the right arm, the left leg and the right leg. Angles are in
/// turns of a half circle: 0 hangs down, 0.5 points to the side, 1 points up. The second joint adds to the first.
private struct Pose {
  var limbs: [F]
  var lean: F
  var air: F
  var tilt: F
  /// 1 smiles, 0 does not.
  var smile: F = 1

  init(_ limbs: [F] = [F](repeating: 0, count: 8), _ lean: F = 0, _ air: F = 0) {
    self.limbs = limbs
    self.lean = lean
    self.air = air
    tilt = lean * -0.6
  }

  mutating func between(_ a: Pose, _ b: Pose, _ k: F) {
    for i in limbs.indices { limbs[i] = mix(a.limbs[i], b.limbs[i], k) }
    air = max(0, mix(a.air, b.air, k))
    lean = mix(a.lean, b.lean, k)
    tilt = mix(a.tilt, b.tilt, k)
    smile = 1
  }

  mutating func turn() {
    for i in [0, 1, 4, 5] { limbs.swapAt(i, i + 2) }
    lean = -lean
    tilt = -tilt
  }
}

private let STAND: [F] = [0.05, 0, 0.05, 0]
private let WIDE: [F] = [0.13, -0.05, 0.13, -0.05]
private let DEEP: [F] = [0.2, -0.24, 0.2, -0.24]
private let STEP: [F] = [0.06, 0, 0.24, -0.1]
private let STEP_BACK: [F] = [0.24, -0.1, 0.06, 0]
private let CLAP: [F] = [0.16, -0.86, 0.16, -0.86]
private let READY = Pose(CLAP + DEEP)

/// Eight counts: V, clap, punch, punch, wings, clap, star jump, V.
private let ROUTINE = [
  Pose([0.8, 0.02, 0.8, 0.02] + WIDE),
  Pose(CLAP + DEEP),
  Pose([0.3, -0.62, 0.94, 0.03] + STEP, 0.05),
  Pose([0.94, 0.03, 0.3, -0.62] + STEP_BACK, -0.05),
  Pose([0.52, 0, 0.52, 0] + WIDE),
  Pose(CLAP + DEEP),
  Pose([0.78, 0, 0.78, 0, 0.27, -0.04, 0.27, -0.04], 0, 0.17),
  Pose([0.86, 0.02, 0.86, 0.02] + WIDE),
]

private let SKIN = [1, 0, 2, 1, 2, 0, 1]
private let HAIR = [0, 1, 2, 2, 0, 1, 0]
private let PAPERS = [Look.accent, Look.accentDeep, Look.paper, Look.accent, Look.pale, Look.accentDeep, Look.accent, Look.ink]
private let SIDES: [F] = [-1, 1]

final class Squad {
  private let pen: Pen
  private var pose = Pose()

  init(_ pen: Pen) { self.pen = pen }

  /// Night falls over the page, and light from the masts sweeps over it. The scoreboard (`board` is what
  /// one sees of it) has its own lights. All of it is soft, so it can be drawn coarsely: see MomentView.
  func night(_ W: F, _ H: F, _ t: F, _ scene: Scene, board: CGRect) {
    let happy = scene.happy
    pen.alpha = 1
    pen.save()
    pen.leave(board)
    pen.gradient = .along(x1: 0, y1: 0, x2: 0, y2: H, from: thin(Look.ink, SEEN * (happy ? 0.74 : 0.78)), to: thin(Look.ink, SEEN * (happy ? 0.94 : 0.95)))
    pen.rect(0, 0, W, H)
    pen.gradient = nil
    if happy { beams(W, H, t) }
    pen.restore()
  }

  /// The scoreboard stays free. `under` is where it ends, also when it is scrolled away. While the
  /// stadium covers it, only the strip with the news and the score stays free.
  func people(_ W: F, _ H: F, _ t: F, _ scene: Scene, board: CGRect, under: F, strip: F) {
    let happy = scene.happy
    let hit = scene.kind.hit
    pen.alpha = 1
    pen.save()
    if !board.isEmpty {
      let top = mix(strip, board.minY, part(t, BAND - 0.25, BAND))
      pen.leave(CGRect(x: board.minX, y: top, width: board.width, height: board.maxY - top))
    }
    for (i, place) in formation(W, H, under).enumerated() {
      let aside = abs(place.x / W - 0.5)
      let late = 0.05 + aside * 0.25
      let n = F(i)
      let come = happy ? overshoot(part(t, hit + late - 0.12, hit + late + 0.22)) : slowDown(part(t, 0.1 + n * 0.06, 0.6 + n * 0.06))
      if happy { dance((t - hit - aside * 0.12) / COUNT, i % 2 == 1) } else { gloom(t, i) }
      cheerleader(place.x, mix(H + place.size * 0.4, place.y, come), place.size, pose, t, i)
    }
    frontRow(W, H, t, hit, happy)
    if happy { paper(W, H, max(H * 0.3, under), t - hit, showLasts(scene) - hit) } else { rain(W, H, t) }
    pen.restore()
  }

  private typealias Place = (x: F, y: F, size: F)

  /// On a phone one of them leads and fills the screen; a wide screen has a line. The furthest comes first.
  private func formation(_ W: F, _ H: F, _ under: F) -> [Place] {
    let ground = H - min(H * 0.05, 46)
    // Their faces stay under the scoreboard, and only the pom-poms fly over it. Once it is scrolled away they take all the room.
    let room = min(ground - min(under, H * 0.5), H * 0.8)
    if W < 700 {
      let size = min(room * 0.96, W * 1.14)
      return [(W * 0.16, ground - size * 0.09, size * 0.8), (W * 0.84, ground - size * 0.09, size * 0.8), (W / 2, ground, size)]
    }
    let size = min(room * 0.96, 460)
    let many = max(3, Int(W / (size * 0.62))) | 1
    return [1, 0].flatMap { row in
      stride(from: row, to: many, by: 2).map { i -> Place in
        ((F(i) + 0.5) / F(many) * W, ground - F(row) * size * 0.09, row == 0 ? size : size * 0.86)
      }
    }
  }

  private func dance(_ beat: F, _ mirrored: Bool) {
    let count = max(0, beat)
    let step = Int(count)
    // Quickly into the next figure, and then hold it: that is what makes it look sharp.
    pose.between(step == 0 ? READY : ROUTINE[(step - 1) % COUNTS], ROUTINE[step % COUNTS], overshoot(part(count - F(step), 0, 0.55)))
    pose.tilt += sin(count * PI) * 0.04
    if mirrored { pose.turn() }
  }

  /// Bad news: pom-poms down, heads down.
  private func gloom(_ t: F, _ i: Int) {
    let sag = slowDown(part(t, 0.5 + F(i) * 0.08, 1.3 + F(i) * 0.08))
    let sway = sin(t * 1.6 + F(i)) * 0.012
    let (arm, hand) = (mix(0.3, 0.09, sag), mix(-0.5, 0.02, sag))
    pose.limbs = [arm, hand, arm, hand] + STAND
    pose.air = 0
    pose.lean = sway
    pose.tilt = sag * (i % 2 == 1 ? -0.16 : 0.16) + sway
    pose.smile = 1 - sag
  }

  /// `s` is her height, (x, y) where she stands. Drawn twice: first a dark edge around all of it, then the colours.
  private func cheerleader(_ x: F, _ y: F, _ s: F, _ p: Pose, _ t: F, _ i: Int) {
    let skin = Look.skins[SKIN[i % 7]]
    let hair = Look.hairs[HAIR[i % 7]]
    // Legs first: the hips hang where the lower foot touches the ground.
    let legs = SIDES.enumerated().map { n, side -> (knee: CGPoint, foot: CGPoint) in
      let out = p.limbs[4 + n * 2]
      let bent = out + p.limbs[5 + n * 2]
      let knee = CGPoint(x: side * (0.042 + sin(out * PI) * 0.235), y: cos(out * PI) * 0.235)
      return (knee, CGPoint(x: knee.x + side * sin(bent * PI) * 0.235, y: knee.y + cos(bent * PI) * 0.235))
    }
    let hips = -max(legs[0].foot.y, legs[1].foot.y) - 0.025 - p.air

    pen.save()
    pen.translate(x, y)
    pen.scale(s, s)
    // The shadow stays on the ground and shrinks when she jumps.
    pen.fill = thin(Look.ink, 0.4)
    pen.oval(0, 0, 0.2 - p.air * 0.5, 0.022)
    pen.translate(0, hips)
    pen.round = true

    for edge in [0.016, 0] as [F] {
      for (n, side) in SIDES.enumerated() {
        let (knee, foot) = legs[n]
        limb(edge, 0.066, Look.accentDeep, side * 0.042, 0, knee.x, knee.y)
        limb(edge, 0.05, Look.accentDeep, knee.x, knee.y, foot.x, foot.y)
        limb(edge, 0.042, Look.paper, foot.x, foot.y, foot.x + side * 0.028, foot.y + 0.006)
      }

      pen.save()
      pen.rotate(p.lean * PI)
      ponytail(edge, hair, p, t, i)
      skirt(edge, p, t, i)
      top(edge)

      // Head
      pen.save()
      pen.translate(0, -0.3)
      pen.rotate(p.tilt * PI * 0.6)
      limb(edge, 0.042, skin, 0, 0.01, 0, -0.04)
      egg(edge, hair, -0.1, 0.074, 0.078)
      egg(edge, skin, -0.088, 0.058, 0.066)
      if edge == 0 { face(hair, p.smile > 0.5) }
      pen.restore()

      // Arms, and what they are here for
      for (n, side) in SIDES.enumerated() {
        let out = p.limbs[n * 2]
        let bent = out + p.limbs[n * 2 + 1]
        let elbow = CGPoint(x: side * (0.082 + sin(out * PI) * 0.15), y: -0.262 + cos(out * PI) * 0.15)
        let hand = CGPoint(x: elbow.x + side * sin(bent * PI) * 0.14, y: elbow.y + cos(bent * PI) * 0.14)
        pen.both(edge > 0 ? Look.ink : Look.paper)
        pen.width = 0.05 + edge
        pen.begin()
        pen.move(side * 0.082, -0.262)
        pen.line(elbow.x, elbow.y)
        pen.line(hand.x, hand.y)
        pen.draw()
        pompom(hand.x, hand.y, n, edge, p.smile > 0.5, t)
      }
      pen.restore()
    }
    pen.restore()
    pen.round = false
  }

  private func limb(_ edge: F, _ width: F, _ colour: Colour, _ x1: F, _ y1: F, _ x2: F, _ y2: F) {
    pen.stroke = edge > 0 ? Look.ink : colour
    pen.width = width + edge
    pen.segment(x1, y1, x2, y2)
  }

  private func egg(_ edge: F, _ colour: Colour, _ y: F, _ rx: F, _ ry: F) {
    pen.both(edge > 0 ? Look.ink : colour)
    pen.width = max(edge, 0.002)
    pen.ovalRing(0, y, rx, ry)
    pen.oval(0, y, rx, ry)
  }

  /// Paints the path that was just drawn, with its edge.
  private func shape(_ edge: F, _ colour: Colour) {
    pen.both(edge > 0 ? Look.ink : colour)
    pen.width = max(edge, 0.002)
    pen.close()
    pen.draw()
    pen.paint()
  }

  private func ponytail(_ edge: F, _ hair: Colour, _ p: Pose, _ t: F, _ i: Int) {
    let swing = sin(t * 7.3 + F(i) * 2) * 0.05 * (0.3 + p.smile)
    pen.stroke = edge > 0 ? Look.ink : hair
    pen.width = 0.046 + edge
    for side in SIDES where i % 3 == 1 || side == (i % 2 == 1 ? -1 : 1) {
      pen.begin()
      pen.move(side * 0.045, -0.43)
      pen.curve(side * 0.14 + swing, -0.42 - p.air * 0.3, side * 0.125 + swing * 1.8, -0.27 - p.air * 0.5)
      pen.draw()
    }
  }

  /// It swings after the hips, and lifts in the air.
  private func skirt(_ edge: F, _ p: Pose, _ t: F, _ i: Int) {
    let flare = 0.135 + p.air * 0.16 + abs(sin(t * 9 + F(i))) * 0.008 * p.smile
    let hem = 0.15 - p.air * 0.12
    pen.begin()
    pen.move(-0.066, -0.05)
    pen.line(0.066, -0.05)
    for n in 0...10 {
      let off = F(n) / 5 - 1
      pen.line(mix(flare, -flare, F(n) / 10), hem + (n % 2 == 1 ? 0.012 : 0) - off * off * 0.02)
    }
    shape(edge, Look.accent)
    if edge > 0 { return }
    // Pleats
    pen.fill = Look.accentDeep
    for n in stride(from: F(1), through: 9, by: 2) {
      pen.begin()
      pen.move(mix(0.06, -0.06, n / 10), -0.035)
      pen.line(mix(flare, -flare, (n - 0.35) / 10), hem - 0.004)
      pen.line(mix(flare, -flare, (n + 0.35) / 10), hem - 0.004)
      pen.paint()
    }
  }

  /// With long sleeves.
  private func top(_ edge: F) {
    pen.begin()
    pen.move(-0.066, -0.04)
    pen.curve(-0.058, -0.14, -0.09, -0.27)
    pen.curve(-0.06, -0.3, 0, -0.3)
    pen.curve(0.06, -0.3, 0.09, -0.27)
    pen.curve(0.058, -0.14, 0.066, -0.04)
    shape(edge, Look.paper)
    if edge > 0 { return }
    pen.stroke = Look.accent
    pen.width = 0.03
    pen.begin()
    pen.move(-0.074, -0.225)
    pen.line(0, -0.155)
    pen.line(0.074, -0.225)
    pen.draw()
    pen.width = 0.022
    pen.segment(-0.058, -0.05, 0.058, -0.05)
  }

  private func face(_ hair: Colour, _ smiling: Bool) {
    // Hair over the forehead, and a bow
    pen.fill = hair
    pen.begin()
    pen.move(-0.06, -0.085)
    pen.curve(-0.05, -0.14, 0.012, -0.135)
    pen.curve(0.052, -0.13, 0.061, -0.082)
    pen.curve(0.075, -0.17, 0, -0.176)
    pen.curve(-0.075, -0.17, -0.06, -0.085)
    pen.paint()
    pen.fill = Look.accent
    for side in SIDES {
      pen.save()
      pen.translate(side * 0.026, -0.18)
      pen.rotate(side * -0.4)
      pen.oval(0, 0, 0.026, 0.014)
      pen.restore()
    }
    pen.stroke = Look.ink
    pen.width = 0.007
    for side in SIDES {
      pen.begin()
      if smiling {
        pen.arc(side * 0.023, -0.084, 0.01, PI, TAU) // eyes that laugh
      } else {
        pen.arc(side * 0.023, -0.088, 0.01, 0.2, PI - 0.2)
      }
      pen.draw()
    }
    pen.begin()
    if smiling {
      pen.arc(0, -0.063, 0.024, 0.15, PI - 0.15)
      pen.close()
      pen.fill = Look.paper
      pen.paint()
    } else {
      pen.arc(0, -0.036, 0.014, PI + 0.4, TAU - 0.4)
    }
    pen.draw()
  }

  private func pompom(_ x: F, _ y: F, _ n: Int, _ edge: F, _ lively: Bool, _ t: F) {
    let shake = lively ? Int(t * 24) * 13 : 0
    for layer in 0...(edge > 0 ? 0 : 2) {
      pen.stroke = edge > 0 ? Look.ink : layer == 0 ? Look.accentDeep : layer == 1 ? Look.accent : Look.paper
      pen.width = (layer == 2 ? 0.012 : 0.022) + edge
      let many = layer == 2 ? 9 : 18
      for k in 0..<many {
        let angle = (F(k) + F(layer) * 0.5) / F(many) * TAU + chance(k + shake + n * 50) * 0.3
        let long = 0.094 * (1 - F(layer) * 0.2) * (0.78 + 0.3 * chance(k + shake + layer * 31 + n * 77))
        let (dx, dy) = (cos(angle) * long, sin(angle) * long)
        // Strand by strand: this canvas is slow with a path that crosses itself.
        pen.begin()
        pen.move(x, y)
        // Strands hang a little.
        pen.curve(x + dx * 0.6, y + dy * 0.6 - 0.01, x + dx, y + dy + 0.012)
        pen.draw()
      }
    }
  }

  private func beams(_ W: F, _ H: F, _ t: F) {
    for i in 0..<4 {
      let x = W * (F(i) + 0.5) / 4
      let swing = sin(t * 1.7 + F(i) * 1.9) * 0.32
      let colour = i % 2 == 1 ? Look.accent : Look.paper
      pen.gradient = .along(x1: x, y1: -20, x2: x + sin(swing) * H, y2: H, from: thin(colour, 0.42 * SEEN), to: thin(colour, 0))
      pen.begin()
      pen.move(x - 6, -20)
      pen.line(x + 6, -20)
      pen.line(x + tan(swing + 0.13) * H, H)
      pen.line(x + tan(swing - 0.13) * H, H)
      pen.paint()
    }
    pen.gradient = nil
  }

  /// The people in the row in front of you, from behind.
  private func frontRow(_ W: F, _ H: F, _ t: F, _ hit: F, _ happy: Bool) {
    let s = min(W / 5.2, 84)
    let gap = s * 1.12
    let up = part(t, 0, 0.35)
    pen.round = true
    var i = -1
    while F(i) * gap < W + gap {
      let id = 500 + i
      let joy = happy ? part(t, hit + chance(id) * 0.15, hit + 0.2 + chance(id) * 0.2) : 0
      let grief = happy ? 0 : slowDown(part(t, hit + 0.1 + chance(id) * 0.4, hit + 0.8 + chance(id) * 0.4))
      let x = (F(i) + 0.35 + chance(id) * 0.3) * gap
      let jump = abs(sin(t * (6.5 + chance(id + 2)) + chance(id) * TAU)) * s * 0.3 * joy
      let seat = H - s * (0.42 + chance(id + 9) * 0.16) + (1 - slowDown(up)) * s * 1.6
      let y = seat - jump + grief * s * 0.12
      pen.both(lit(Look.slate, 0.1 + chance(id + 3) * 0.25))
      pen.circle(x, y, s * 0.23)
      pen.roundRect(x - s * 0.42, y + s * 0.3, s * 0.84, s * 1.6, s * 0.24)
      pen.width = s * 0.17
      let raised = chance(id + 6) > 0.25
      for side in SIDES {
        let k = raised || side > 0 ? joy : 0
        pen.begin()
        pen.move(x + side * s * 0.34, y + s * 0.44)
        if grief > 0 {
          pen.line(x + side * s * mix(0.5, 0.54, grief), y + s * mix(0.9, 0.06, grief))
          pen.line(x + side * s * mix(0.5, 0.12, grief), y + s * mix(1.2, -0.16, grief))
        } else {
          pen.line(x + side * s * mix(0.5, 0.56, k), y + s * mix(0.9, 0.05, k))
          pen.line(x + side * s * mix(0.5, 0.42, k), y + s * mix(1.2, -0.56, k))
        }
        pen.draw()
        // Some of them film it.
        if side > 0 && k > 0.6 && chance(id + 8) > 0.6 {
          pen.fill = Look.paper
          pen.rect(x + s * 0.32, y - s * 0.86, s * 0.2, s * 0.3)
          pen.fill = Look.accent
          pen.rect(x + s * 0.345, y - s * 0.83, s * 0.15, s * 0.24)
        }
      }
      i += 1
    }
    pen.round = false
  }

  private func rain(_ W: F, _ H: F, _ t: F) {
    pen.stroke = Look.pale
    pen.width = 1.6
    let many = min(150, W * H / 4200) * clamp((t - 0.5) / 0.6)
    var i = 0
    while F(i) < many {
      let fall = (t * (1.1 + chance(i) * 0.5) + chance(i + 30)).truncatingRemainder(dividingBy: 1)
      let x = chance(i + 60) * W * 1.1 - fall * 40
      pen.alpha = 0.2 + chance(i + 90) * 0.35
      pen.segment(x, fall * H, x - 6, fall * H + 26)
      i += 1
    }
    pen.alpha = 1
  }

  /// Paper from two cannons at the foot of the scoreboard (`from`), falling over the whole page.
  private func paper(_ W: F, _ H: F, _ from: F, _ t: F, _ ends: F) {
    let wide = min(W, 1100)
    pen.alpha = part(t, ends, ends - 0.45)
    if pen.alpha > 0 {
      for i in 0..<90 {
        let age = t - chance(i + 4) * 0.12
        if age <= 0 { continue }
        let side: F = i % 2 == 1 ? 1 : -1
        let drag = 2.1 + chance(i) * 1.1
        let slowed = (1 - exp(-drag * age)) / drag
        let x = (side > 0 ? W : 0) - side * wide * (0.25 + chance(i + 1) * 1.55) * slowed + sin(age * 5 + F(i)) * 9
        let y = from - (650 + chance(i + 2) * 900) * slowed + 470 / drag * (age - slowed)
        if y > H + 10 { continue }
        pen.save()
        pen.translate(x, y)
        pen.rotate(age * (3 + chance(i + 6) * 6) * side)
        pen.scale(1, cos(age * (8 + chance(i + 7) * 7))) // turning over as it falls
        pen.fill = PAPERS[i % PAPERS.count]
        pen.rect(-4 - chance(i + 8) * 3, -7, 8 + chance(i + 8) * 5, 13)
        pen.restore()
      }
    }
    pen.alpha = 1
  }
}
