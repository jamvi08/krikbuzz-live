import UIKit

/// The strip under the stadium, with the news and the score.
private let STRIP: F = 52

/// The speaker button at the top right of the scoreboard stays free: that is when a fan wants to use it.
private let SPEAKER: F = 56
private let EDGE: F = 16

/// How much of its time a picture takes to come in, and to go.
private let COMING: F = 0.14
private let GOING: F = 0.9

/// A sheet that somebody else draws on.
private final class Sheet: UIView {
  let pen = Pen()
  var picture: ((Pen) -> Void)?

  init(sharp: F) {
    super.init(frame: .zero)
    isOpaque = false
    contentScaleFactor = sharp
    layer.drawsAsynchronously = true
  }

  required init?(coder: NSCoder) { nil }

  override func draw(_ rect: CGRect) {
    pen.canvas = UIGraphicsGetCurrentContext()
    picture?(pen)
  }
}

/// A four, a six or a wicket: a night match on top of the scoreboard with the news under it, and the
/// stands around it over the whole screen. One looks and taps through all of it. It follows the
/// scoreboard when the page is scrolled, and takes itself away at the end.
final class MomentView: UIView {
  private static weak var playing: MomentView?

  private let scene: Scene
  private let news: String
  private let score: String
  private let calm = UIAccessibility.isReduceMotionEnabled
  private let lasts: F
  private let textScale = min(UIFontMetrics.default.scaledValue(for: 100) / 100, 1.3)
  private var clock: CADisplayLink?
  private var start: CFTimeInterval?
  private var t: F = 0

  /// The scoreboard on the window: all of it, and what one sees of it.
  private var board = CGRect.zero
  private var seen = CGRect.zero

  // What one sees of the stadium, the stadium in it, the night over the page and the people in it.
  private let hole = UIView()
  private let match = Sheet(sharp: SHARP)
  private let night = Sheet(sharp: 1)
  private let people = Sheet(sharp: SHARP)
  private lazy var stadium = Stadium(match.pen, Faces.display)
  private lazy var squad = (night: Squad(night.pen), people: Squad(people.pen))

  /// A new moment takes the place of the one before it.
  static func play(in window: UIWindow, _ scene: Scene, _ news: String, _ score: String) {
    stop()
    let view = MomentView(scene, news, score)
    view.frame = window.bounds
    view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    playing = view
    window.addSubview(view)
    view.begin()
  }

  static func stop() { playing?.leave() }

  private init(_ scene: Scene, _ news: String, _ score: String) {
    self.scene = scene
    self.news = news
    self.score = score
    lasts = calm ? BAND : showLasts(scene)
    super.init(frame: .zero)
    isUserInteractionEnabled = false
    accessibilityElementsHidden = true
    hole.clipsToBounds = true
    hole.addSubview(match)
    addSubview(hole)
    if !calm {
      addSubview(night)
      addSubview(people)
    }
  }

  required init?(coder: NSCoder) { nil }

  private func begin() {
    match.picture = { [weak self] in self?.band($0) }
    night.picture = { [weak self] _ in self?.showNight() }
    people.picture = { [weak self] _ in self?.showPeople() }
    let clock = CADisplayLink(target: self, selector: #selector(tick))
    clock.add(to: .main, forMode: .common)
    self.clock = clock
  }

  /// The clock holds on to this view while it runs.
  private func leave() {
    clock?.invalidate()
    clock = nil
    removeFromSuperview()
  }

  @objc private func tick(_ clock: CADisplayLink) {
    let start = self.start ?? clock.timestamp
    self.start = start
    t = F(clock.timestamp - start)
    if t >= lasts { return leave() }
    look()
    hole.isHidden = t >= BAND || seen.isEmpty
    hole.frame = seen
    let place = CGRect(x: board.minX - seen.minX, y: board.minY - seen.minY, width: board.width, height: board.height)
    let moved = match.frame.size != place.size
    match.frame = place
    if calm {
      if moved { match.setNeedsDisplay() }
      return
    }
    hole.alpha = part(t, BAND, BAND * GOING)
    if !hole.isHidden { match.setNeedsDisplay() }
    for sheet in [night, people] {
      sheet.frame = bounds
      sheet.alpha = min(part(t, 0, lasts * 0.09), part(t, lasts, lasts * GOING))
      sheet.setNeedsDisplay()
    }
  }

  /// The page may be scrolled meanwhile.
  private func look() {
    board = .zero
    seen = .zero
    guard let view = StandsView.shown, view.window === window else { return }
    board = view.convert(view.bounds, to: nil)
    seen = board.intersection(bounds)
    var parent = view.superview
    while let above = parent {
      if above.clipsToBounds { seen = seen.intersection(above.convert(above.bounds, to: nil)) }
      parent = above.superview
    }
    if seen.isNull { seen = .zero }
  }

  private func showNight() { squad.night.night(bounds.width, bounds.height, t, scene, board: seen) }

  private func showPeople() {
    squad.people.people(bounds.width, bounds.height, t, scene, board: seen, under: board.maxY, strip: seen.isEmpty ? 0 : max(seen.minY, seen.maxY - STRIP))
  }

  private func band(_ pen: Pen) {
    let (W, H) = (match.bounds.width, match.bounds.height)
    pen.save()
    pen.leave(CGRect(x: W - SPEAKER, y: 0, width: SPEAKER, height: SPEAKER))
    let k = calm ? 1 : ease(part(t, 0, BAND * COMING))
    if k < 1 { enter(pen.canvas, W, H, k) }
    pen.save()
    pen.canvas.clip(to: CGRect(x: 0, y: 0, width: W, height: H - STRIP))
    stadium.draw(W, H - STRIP, calm ? STILL : t, scene)
    pen.restore()
    strip(pen, W, H)
    pen.restore()
  }

  /// Good news sweeps in from the side, bad news comes down like a shutter.
  private func enter(_ canvas: CGContext, _ W: F, _ H: F, _ k: F) {
    if !scene.happy { return canvas.clip(to: CGRect(x: 0, y: 0, width: W, height: H * k)) }
    canvas.beginPath()
    canvas.addLines(between: [
      CGPoint(x: -0.3 * W, y: 0), CGPoint(x: mix(-0.3, 1.3, k) * W, y: 0), CGPoint(x: mix(-0.6, 1, k) * W, y: H), CGPoint(x: -0.6 * W, y: H),
    ])
    canvas.closePath()
    canvas.clip()
  }

  private func strip(_ pen: Pen, _ W: F, _ H: F) {
    pen.fill = scene.happy ? Look.accent : Look.slate
    pen.rect(0, H - STRIP, W, STRIP)
    pen.fill = scene.happy ? Look.ink : Look.paper
    pen.font(Faces.figure, 24 * textScale)
    let figures = pen.measure(score)
    pen.text(score, W - EDGE - figures, H - STRIP / 2 + pen.middle())
    // What it brought their five goes under the news.
    let lines = news.components(separatedBy: "\n")
    let size = lines.count > 1 ? 16 * min(textScale, 1.1) : 18 * textScale
    for (i, line) in lines.enumerated() {
      pen.font(Faces.body, size)
      // A long name makes the words a little smaller.
      let fits = (W - 3 * EDGE - figures) / pen.measure(line)
      if fits < 1 { pen.font(Faces.body, size * fits) }
      pen.text(line, EDGE, H - STRIP / 2 + pen.middle() + (F(i) - F(lines.count - 1) / 2) * size * 1.3)
    }
  }
}

/// Fast at first and then slower and slower: cubic-bezier(0.16, 1, 0.3, 1), as the website has it.
private func ease(_ x: F) -> F {
  if x <= 0 || x >= 1 { return x }
  func along(_ p1: F, _ p2: F, _ s: F) -> F { 3 * p1 * s * (1 - s) * (1 - s) + 3 * p2 * s * s * (1 - s) + s * s * s }
  var (low, high): (F, F) = (0, 1)
  for _ in 0..<20 {
    let s = (low + high) / 2
    if along(0.16, 0.3, s) < x { low = s } else { high = s }
  }
  return along(1, 1, low)
}
