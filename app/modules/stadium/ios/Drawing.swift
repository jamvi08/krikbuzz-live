import CoreGraphics
import Foundation

// What the pictures share, as in Drawing.kt: the colours, which are those of src/theme.ts, and a
// little arithmetic. See web/src/drawing.ts.

typealias F = CGFloat

/// A colour as 0xAARRGGBB.
typealias Colour = UInt32

enum Look {
  static let ink: Colour = 0xFF00_082E
  static let paper: Colour = 0xFFF6_F9FC
  static let accent: Colour = 0xFFC8_E928
  static let accentDeep: Colour = 0xFF67_8802
  static let slate: Colour = 0xFF27_3E5C
  static let pale: Colour = 0xFFBB_C5D1
  static let black: Colour = 0xFF00_0000
  static let skins: [Colour] = [0xFFDD_B593, 0xFFC1_8B64, 0xFF94_6043]
  static let hairs: [Colour] = [0xFF3D_2820, 0xFF6F_3F29, 0xFF21_1D27]
}

let PI = F.pi
let TAU = F.pi * 2

func clamp(_ x: F) -> F { min(1, max(0, x)) }

/// How far t is from a to b, 0 to 1.
func part(_ t: F, _ a: F, _ b: F) -> F { clamp((t - a) / (b - a)) }
func mix(_ a: F, _ b: F, _ k: F) -> F { a + (b - a) * k }
func cube(_ x: F) -> F { x * x * x }
func slowDown(_ k: F) -> F { 1 - cube(1 - k) }
func speedUp(_ k: F) -> F { cube(k) }
func overshoot(_ k: F) -> F { 1 + 2.7 * cube(k - 1) + 1.7 * (k - 1) * (k - 1) }

/// Looks random, but is the same every time.
func chance(_ i: Int) -> F { i >= 0 && i < known.count ? known[i] : guess(i) }

private func guess(_ i: Int) -> F {
  let x = sin(Double(i) * 127.1 + 311.7) * 43758.5453
  return F(x - x.rounded(.down))
}
private let known = (0..<2048).map(guess)

/// The same colour, but one can look through it.
func thin(_ colour: Colour, _ much: F) -> Colour { (colour & 0xFFFFFF) | (Colour(clamp(much) * 255 + 0.5) << 24) }

/// A colour that has only this much light on it: mixed with the ink the way the eye sees it (oklab), like color-mix() on the web.
func lit(_ colour: Colour, _ light: F) -> Colour {
  let percent = Colour(clamp(light) * 100 + 0.5)
  let key = UInt64(colour) << 32 | UInt64(percent)
  if let known = shades[key] { return known }
  let shade = blend(colour, Look.ink, Double(percent) / 100)
  shades[key] = shade
  return shade
}
private var shades: [UInt64: Colour] = [:]

private func blend(_ a: Colour, _ b: Colour, _ much: Double) -> Colour {
  let (p, q) = (oklab(a), oklab(b))
  return rgb((0..<3).map { p[$0] * much + q[$0] * (1 - much) })
}

private func oklab(_ colour: Colour) -> [Double] {
  let c = [16, 8, 0].map { shift -> Double in
    let v = Double((colour >> Colour(shift)) & 0xFF) / 255
    return v <= 0.04045 ? v / 12.92 : pow((v + 0.055) / 1.055, 2.4)
  }
  func root(_ r: Double, _ g: Double, _ b: Double) -> Double { cbrt(r * c[0] + g * c[1] + b * c[2]) }
  let l = root(0.4122214708, 0.5363325363, 0.0514459929)
  let m = root(0.2119034982, 0.6806995451, 0.1073969566)
  let s = root(0.0883024619, 0.2817188376, 0.6299787005)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ]
}

private func rgb(_ lab: [Double]) -> Colour {
  let l = pow(lab[0] + 0.3963377774 * lab[1] + 0.2158037573 * lab[2], 3)
  let m = pow(lab[0] - 0.1055613458 * lab[1] - 0.0638541728 * lab[2], 3)
  let s = pow(lab[0] - 0.0894841775 * lab[1] - 1.291485548 * lab[2], 3)
  func channel(_ v: Double) -> Colour {
    let c = min(1, max(0, v))
    return Colour((c <= 0.0031308 ? 12.92 * c : 1.055 * pow(c, 1 / 2.4) - 0.055) * 255 + 0.5)
  }
  let r = channel(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s)
  let g = channel(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s)
  let b = channel(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)
  return 0xFF00_0000 | r << 16 | g << 8 | b
}
