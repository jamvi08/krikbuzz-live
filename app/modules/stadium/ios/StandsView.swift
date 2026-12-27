import ExpoModulesCore
import UIKit

/// The faces of the app, by the names inside the font files.
enum Faces {
  static let display = named("SairaCondensed-ExtraBold")
  static let body = named("AlbertSans-Medium")
  static let figure = named("JetBrainsMono-Medium")

  private static func named(_ name: String) -> CTFont { (UIFont(name: name, size: 10) ?? .boldSystemFont(ofSize: 10)) as CTFont }
}

/// Sharp enough for drawings that move, on every phone.
let SHARP = min(2, UIScreen.main.scale)

/// The stadium behind the score. It is quiet between the big moments, but every ball stirs it a
/// little. In between nothing is drawn again: the phone keeps the picture.
final class StandsView: ExpoView {
  /// The one on the screen: the big moments happen on top of it.
  static weak var shown: StandsView?

  var ball = 0
  var runs = 0
  private var stirred: Int?
  private let pen = Pen()
  private lazy var stadium = Stadium(pen, Faces.display)
  private var clock: CADisplayLink?
  private var since: CFTimeInterval = 0
  private var t: F = 0

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    backgroundColor = UIColor(red: 0, green: 8 / 255, blue: 46 / 255, alpha: 1) // Look.ink
    isUserInteractionEnabled = false
    contentMode = .redraw
    contentScaleFactor = SHARP
    layer.drawsAsynchronously = true
  }

  /// The first ball is only the one that was there already.
  func updated() {
    if ball == stirred { return }
    let first = stirred == nil
    stirred = ball
    if first || window == nil || UIAccessibility.isReduceMotionEnabled { return }
    since = CACurrentMediaTime()
    if clock == nil {
      clock = CADisplayLink(target: self, selector: #selector(tick))
      clock?.add(to: .main, forMode: .common)
    }
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window != nil { StandsView.shown = self } else { rest() }
  }

  @objc private func tick() {
    t = F(CACurrentMediaTime() - since)
    if t >= STIR { rest() }
    setNeedsDisplay()
  }

  /// The clock holds on to this view while it runs.
  private func rest() {
    clock?.invalidate()
    clock = nil
  }

  override func draw(_ rect: CGRect) {
    pen.canvas = UIGraphicsGetCurrentContext()
    let k = clock == nil ? 1 : min(1, t / STIR)
    stadium.stands(bounds.width, bounds.height, t, k < 1 ? (runs > 0 ? 0.9 : 0.35) * sin(k * PI) : 0)
  }
}

/// How long a ball stirs the stands, in seconds.
private let STIR: F = 1.2
