import CoreGraphics
import CoreText
import Foundation

/// The pen of a web canvas, on Apple's own canvas. Pen.kt is the same for Android: the drawings of the
/// website (web/src/stadium.ts and squad.ts) are written for such a pen.
final class Pen {
  enum Gradient {
    case along(x1: F, y1: F, x2: F, y2: F, from: Colour, to: Colour)
    case around(x: F, y: F, r: F, from: Colour, to: Colour)
  }

  var canvas: CGContext!

  private struct State {
    /// How much of everything one can see, 0 to 1.
    var alpha: F = 1
    /// Colour of what is filled and of lines.
    var fill: Colour = 0
    var stroke: Colour = 0
    var width: F = 1
    /// Round ends and corners.
    var round = false
  }
  private var state = State()
  private var states: [State] = []

  var alpha: F { get { state.alpha } set { state.alpha = newValue } }
  var fill: Colour { get { state.fill } set { state.fill = newValue } }
  var stroke: Colour { get { state.stroke } set { state.stroke = newValue } }
  var width: F { get { state.width } set { state.width = newValue } }
  var round: Bool { get { state.round } set { state.round = newValue } }

  /// Used instead of `fill` until it is set back to nil.
  var gradient: Gradient?

  /// Light adds up: black then adds nothing.
  var glowing = false

  func both(_ colour: Colour) {
    state.fill = colour
    state.stroke = colour
  }

  func save() {
    canvas.saveGState()
    states.append(state)
  }

  func restore() {
    canvas.restoreGState()
    state = states.removeLast()
  }

  func translate(_ x: F, _ y: F) { canvas.translateBy(x: x, y: y) }
  func scale(_ x: F, _ y: F) { canvas.scaleBy(x: x, y: y) }
  func rotate(_ angle: F) { canvas.rotate(by: angle) }

  /// Nothing more is drawn in this part, until the canvas is restored.
  func leave(_ hole: CGRect) {
    if hole.isEmpty { return }
    canvas.beginPath()
    canvas.addRect(canvas.boundingBoxOfClipPath.union(hole))
    canvas.addRect(hole)
    canvas.clip(using: .evenOdd)
  }

  // --- Shapes ---

  func rect(_ x: F, _ y: F, _ w: F, _ h: F) {
    let box = CGRect(x: x, y: y, width: w, height: h)
    if gradient != nil { return shade { $0.clip(to: box) } }
    filling()
    canvas.fill(box)
  }
  func roundRect(_ x: F, _ y: F, _ w: F, _ h: F, _ r: F) {
    let r = min(r, w / 2, h / 2)
    filling()
    canvas.beginPath()
    canvas.addPath(CGPath(roundedRect: CGRect(x: x, y: y, width: w, height: h), cornerWidth: r, cornerHeight: r, transform: nil))
    canvas.fillPath()
  }
  func circle(_ x: F, _ y: F, _ r: F) { oval(x, y, r, r) }
  func ring(_ x: F, _ y: F, _ r: F) { ovalRing(x, y, r, r) }
  func oval(_ x: F, _ y: F, _ rx: F, _ ry: F) {
    filling()
    canvas.fillEllipse(in: CGRect(x: x - rx, y: y - ry, width: rx * 2, height: ry * 2))
  }
  func ovalRing(_ x: F, _ y: F, _ rx: F, _ ry: F) {
    lining()
    canvas.strokeEllipse(in: CGRect(x: x - rx, y: y - ry, width: rx * 2, height: ry * 2))
  }
  func segment(_ x1: F, _ y1: F, _ x2: F, _ y2: F) {
    lining()
    canvas.beginPath()
    canvas.move(to: CGPoint(x: x1, y: y1))
    canvas.addLine(to: CGPoint(x: x2, y: y2))
    canvas.strokePath()
  }

  // --- Paths ---

  private var path = CGMutablePath()

  func begin() { path = CGMutablePath() }
  func move(_ x: F, _ y: F) { path.move(to: CGPoint(x: x, y: y)) }
  func line(_ x: F, _ y: F) { path.isEmpty ? move(x, y) : path.addLine(to: CGPoint(x: x, y: y)) }
  func curve(_ cx: F, _ cy: F, _ x: F, _ y: F) { path.addQuadCurve(to: CGPoint(x: x, y: y), control: CGPoint(x: cx, y: cy)) }

  /// From one angle to the other, with a line to its beginning if something was drawn before.
  func arc(_ x: F, _ y: F, _ r: F, _ from: F, _ to: F) {
    path.addArc(center: CGPoint(x: x, y: y), radius: r, startAngle: from, endAngle: to, clockwise: false)
  }
  func close() { path.closeSubpath() }

  /// Fills the path.
  func paint() {
    if gradient != nil {
      return shade {
        $0.beginPath()
        $0.addPath(self.path)
        $0.clip()
      }
    }
    filling()
    canvas.beginPath()
    canvas.addPath(path)
    canvas.fillPath()
  }

  /// Draws a line along the path.
  func draw() {
    lining()
    canvas.beginPath()
    canvas.addPath(path)
    canvas.strokePath()
  }

  // --- Letters ---

  private var face: CTFont!

  func font(_ font: CTFont, _ size: F) {
    if face == nil || CTFontGetSize(face) != size || CTFontCopyPostScriptName(face) != CTFontCopyPostScriptName(font) {
      face = CTFontCreateCopyWithAttributes(font, size, nil, nil)
      lines = [:]
    }
  }

  private var lines: [String: CTLine] = [:]
  private func line(of text: String) -> CTLine {
    if let line = lines[text] { return line }
    let look = [kCTFontAttributeName: face!, kCTForegroundColorFromContextAttributeName: true] as CFDictionary
    let line = CTLineCreateWithAttributedString(CFAttributedStringCreate(nil, text as CFString, look))
    lines[text] = line
    return line
  }

  func measure(_ text: String) -> F { F(CTLineGetTypographicBounds(line(of: text), nil, nil, nil)) }

  /// From the foot of the letters to the middle of a line of them.
  func middle() -> F { (CTFontGetAscent(face) - CTFontGetDescent(face)) / 2 }

  func text(_ text: String, _ x: F, _ y: F, lined: Bool = false) {
    let line = line(of: text)
    if lined {
      lining()
      canvas.setLineJoin(.round)
    } else {
      filling()
    }
    canvas.setTextDrawingMode(lined ? .stroke : .fill)
    // Letters stand on their feet: here y grows downwards.
    canvas.textMatrix = CGAffineTransform(scaleX: 1, y: -1)
    canvas.textPosition = CGPoint(x: x, y: y)
    CTLineDraw(line, canvas)
  }

  // --- Colours ---

  private static let space = CGColorSpace(name: CGColorSpace.sRGB)!

  private func filling() {
    canvas.setBlendMode(glowing ? .plusLighter : .normal)
    canvas.setFillColor(red: channel(fill, 16), green: channel(fill, 8), blue: channel(fill, 0), alpha: channel(fill, 24) * clamp(alpha))
  }

  private func lining() {
    canvas.setBlendMode(.normal)
    canvas.setStrokeColor(red: channel(stroke, 16), green: channel(stroke, 8), blue: channel(stroke, 0), alpha: channel(stroke, 24) * clamp(alpha))
    canvas.setLineWidth(width)
    canvas.setLineCap(round ? .round : .butt)
    canvas.setLineJoin(round ? .round : .miter)
  }

  private func channel(_ colour: Colour, _ shift: Colour) -> F { F((colour >> shift) & 0xFF) / 255 }

  /// Pours the gradient into what `clip` leaves open.
  private func shade(_ clip: (CGContext) -> Void) {
    guard let gradient else { return }
    canvas.saveGState()
    clip(canvas)
    canvas.setBlendMode(glowing ? .plusLighter : .normal)
    canvas.setAlpha(clamp(alpha))
    func colours(_ from: Colour, _ to: Colour) -> CGGradient {
      let parts = [from, to].flatMap { c in [Colour(16), 8, 0, 24].map { channel(c, $0) } }
      return CGGradient(colorSpace: Pen.space, colorComponents: parts, locations: [0, 1], count: 2)!
    }
    switch gradient {
    case let .along(x1, y1, x2, y2, from, to):
      canvas.drawLinearGradient(colours(from, to), start: CGPoint(x: x1, y: y1), end: CGPoint(x: x2, y: y2), options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
    case let .around(x, y, r, from, to):
      let middle = CGPoint(x: x, y: y)
      canvas.drawRadialGradient(colours(from, to), startCenter: middle, startRadius: 0, endCenter: middle, endRadius: r, options: .drawsAfterEndLocation)
    }
    canvas.restoreGState()
  }
}
