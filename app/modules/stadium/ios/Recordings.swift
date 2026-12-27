import AVFoundation

/// One channel of sound, ready to be played.
struct Recording {
  var samples: [Float]
  let rate: Double

  /// All of it, or only a part, in seconds.
  func buffer(from: Double = 0, long: Double? = nil) -> AVAudioPCMBuffer? {
    let first = min(samples.count, Int(from * rate))
    let count = min(samples.count - first, long.map { Int($0 * rate) } ?? samples.count)
    guard count > 0, let format = AVAudioFormat(standardFormatWithSampleRate: rate, channels: 1),
      let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(count))
    else { return nil }
    buffer.frameLength = AVAudioFrameCount(count)
    samples.withUnsafeBufferPointer { buffer.floatChannelData![0].update(from: $0.baseAddress! + first, count: count) }
    return buffer
  }

  /// Only the words themselves, and every voice equally loud: `loud` on average.
  func trimmed(_ loud: Float) -> Recording {
    let quiet: Float = 0.01
    guard let first = samples.firstIndex(where: { abs($0) >= quiet }), let last = samples.lastIndex(where: { abs($0) >= quiet }) else {
      return Recording(samples: [], rate: rate)
    }
    let words = samples[first...last]
    let heard = words.lazy.map(abs).filter { $0 >= quiet }
    let average = (heard.reduce(0) { $0 + $1 * $1 } / Float(words.count)).squareRoot()
    let much = min(loud / average, 0.95 / (heard.max() ?? 1))
    return Recording(samples: words.map { $0 * much }, rate: rate)
  }
}

/// Finds the recordings: the crowd is in the app, the voices are fetched once and then stay on this phone.
final class Recordings {
  private let voices = URL.applicationSupportDirectory.appending(path: "voice")

  /// `name` is a file of web/public/crowd, without the ending.
  func crowd(_ name: String) throws -> Recording {
    let bundle = Bundle(for: Recordings.self).url(forResource: "KrikbuzzCrowd", withExtension: "bundle").flatMap(Bundle.init)
    guard let file = bundle?.url(forResource: name, withExtension: "mp3") else { throw CocoaError(.fileNoSuchFile) }
    return try read(file)
  }

  /// `path` is a voice, a language and a clip, such as liam/en/six-1.
  func voice(_ path: String, _ site: String) throws -> Recording {
    let file = voices.appending(path: "\(path).mp3")
    if !FileManager.default.fileExists(atPath: file.path) { try fetch("\(site)/voice/\(path).mp3", into: file) }
    return try read(file)
  }

  /// Only this voice stays, such as liam/en. An empty one takes them all away.
  func keep(_ voice: String) {
    let files = FileManager.default
    func inside(_ folder: URL) -> [String] { (try? files.contentsOfDirectory(atPath: folder.path)) ?? [] }
    for person in inside(voices) {
      let home = voices.appending(path: person)
      for language in inside(home) where "\(person)/\(language)" != voice { try? files.removeItem(at: home.appending(path: language)) }
      if inside(home).isEmpty { try? files.removeItem(at: home) }
    }
  }

  private func fetch(_ from: String, into file: URL) throws {
    guard let url = URL(string: from) else { throw URLError(.badURL) }
    var result: Result<Data, Error> = .failure(URLError(.timedOut))
    let done = DispatchSemaphore(value: 0)
    URLSession.shared.dataTask(with: URLRequest(url: url, timeoutInterval: 8)) { data, response, error in
      if let data, (response as? HTTPURLResponse)?.statusCode == 200 { result = .success(data) } else { result = .failure(error ?? URLError(.badServerResponse)) }
      done.signal()
    }.resume()
    done.wait()
    let bytes = try result.get()
    try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
    try bytes.write(to: file, options: .atomic)
    // They can be fetched again, so they need no place in the fan's backup.
    var folder = voices
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try? folder.setResourceValues(values)
  }

  /// Several channels are mixed into one.
  private func read(_ url: URL) throws -> Recording {
    let file = try AVAudioFile(forReading: url)
    let format = file.processingFormat
    guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(file.length)) else { throw CocoaError(.fileReadCorruptFile) }
    try file.read(into: buffer)
    let channels = Int(format.channelCount)
    let data = buffer.floatChannelData!
    let samples = (0..<Int(buffer.frameLength)).map { i in (0..<channels).reduce(Float(0)) { $0 + data[$1][i] } / Float(channels) }
    return Recording(samples: samples, rate: format.sampleRate)
  }
}
