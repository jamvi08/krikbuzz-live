import AVFoundation

private let HUM = "hum"
private let HUM_LOUD: Float = 0.5
private let HUM_FROM = 0.5
private let HUM_LONG = 11.0

/// The commentator: how loud on average, how much of the crowd is left meanwhile, and the pause between two clips.
private let VOICE_LOUD: Float = 0.2
private let VOICE_CROWD: Float = 0.4
private let VOICE_GAP = 0.06

/// A call about an ordinary ball that is later than this, because it was still loading, is old news. In seconds.
private let LATE = 1.0

private let STEP = 0.016

/// The sound of the stadium, carried over from web/src/crowd.ts, as Speaker.kt is for Android: a quiet
/// hum all the time, a roar, a groan and drums at the big moments, and the commentator over all of it.
/// All of it happens on `queue`.
///
/// It has manners. It starts by itself only if nothing else plays, and then the phone's silent switch
/// silences it. It stops for a call, for another app that plays, and when the headphones are pulled out.
final class Speaker {
  private let queue = DispatchQueue(label: "live.hyperfluid.sound", qos: .userInitiated)
  private let reader = DispatchQueue(label: "live.hyperfluid.sound.files", qos: .userInitiated)
  private let recordings = Recordings()
  private let engine = AVAudioEngine()
  private let stands = AVAudioMixerNode()
  private let voice = AVAudioPlayerNode()
  private let tell: (Bool) -> Void

  /// The sound is on. During a call it is `paused`.
  private var on = false
  private var paused = false

  /// Only the commentator, who shows his voice in the settings, without the stadium around him.
  private var alone = false

  init(_ tell: @escaping (Bool) -> Void) {
    self.tell = tell
    engine.attach(stands)
    engine.attach(voice)
    engine.connect(stands, to: engine.mainMixerNode, format: nil)
    listen()
  }

  // --- What JavaScript asks for ---

  /// `byHand`: the fan tapped the button, so the music of another app stops for us.
  func start(_ byHand: Bool) {
    queue.async { [self] in
      if !on && !begin(byHand) { return }
      if !alone { return }
      alone = false
      hum()
      tell(true)
    }
  }

  func stop() { queue.async { self.end() } }

  /// The stands answer, `wait` seconds from now.
  func react(_ names: [String], _ wait: Double) {
    queue.async { [self] in
      calm()
      if !on || paused { return }
      let mine = reactions
      let at = now() + wait
      for name in names {
        with(name) { player in
          self.reaction.append(player)
          self.after(at - now()) { if mine == self.reactions { player.play(1) } }
        }
      }
    }
  }

  /// The commentator says these clips one after the other, `wait` seconds from now. Big news interrupts
  /// him. An ordinary ball does not: he leaves it out if he is still talking.
  func say(_ paths: [String], _ site: String, _ wait: Double, _ big: Bool) {
    queue.async { [self] in
      if on && !paused && (big || now() >= talkingUntil) { call(paths, site, wait, big) }
    }
  }

  /// Says something at once, wherever the fan is in the app.
  func audition(_ paths: [String], _ site: String) {
    queue.async { [self] in
      if on || begin(true) { call(paths, site, 0, true) }
    }
  }

  func keep(_ voice: String) { reader.async { self.recordings.keep(voice) } }

  private func begin(_ byHand: Bool) -> Bool {
    let session = AVAudioSession.sharedInstance()
    if !byHand && session.isOtherAudioPlaying { return false }
    do {
      try session.setCategory(byHand ? .playback : .ambient)
      try session.setActive(true)
      try engine.start()
    } catch {
      return false // no sound is no reason to stop anything else
    }
    on = true
    alone = true
    paused = false
    return true
  }

  private func after(_ seconds: Double, _ work: @escaping () -> Void) { queue.asyncAfter(deadline: .now() + max(0, seconds), execute: work) }

  // --- The crowd ---

  /// A volume on its way to another one, a little closer with every step.
  private struct Glide {
    private(set) var now: Float
    private var to: Float
    private var pace: Float = 0.1

    init(_ now: Float) {
      self.now = now
      to = now
    }

    mutating func go(_ to: Float, _ pace: Float) {
      self.to = to
      self.pace = pace
    }

    mutating func jump(_ to: Float) {
      now = to
      self.to = to
    }

    /// True while it moves.
    mutating func move(_ seconds: Float) -> Bool {
      if now == to { return false }
      now += (to - now) * (1 - exp(-seconds / pace))
      if abs(to - now) < 0.005 { now = to }
      return now != to
    }
  }

  private final class Player {
    let node = AVAudioPlayerNode()
    private let sound: Recording
    var volume = Glide(0) { didSet { node.volume = volume.now } }

    init(_ sound: Recording, _ engine: AVAudioEngine, _ into: AVAudioNode) {
      self.sound = sound
      engine.attach(node)
      engine.connect(node, to: into, format: AVAudioFormat(standardFormatWithSampleRate: sound.rate, channels: 1))
      node.volume = 0
    }

    func play(_ loud: Float) {
      guard node.engine?.isRunning == true, let buffer = sound.buffer() else { return }
      node.stop()
      volume.jump(loud)
      node.scheduleBuffer(buffer)
      node.play()
    }

    func loop(_ from: Double, _ long: Double) {
      guard node.engine?.isRunning == true, let buffer = sound.buffer(from: from, long: long) else { return }
      node.stop()
      node.scheduleBuffer(buffer, at: nil, options: .loops)
      node.play()
    }
  }

  private var players: [String: Player] = [:]

  /// Everything but the commentator is this loud.
  private var crowd = Glide(1) { didSet { stands.outputVolume = crowd.now } }
  private var reaction: [Player] = []
  private var reactions = 0
  private var gliding = false

  /// Moves every volume that has not arrived yet, and rests when all have.
  private func glide() {
    if gliding { return }
    gliding = true
    step()
  }

  private func step() {
    var moving = crowd.move(Float(STEP))
    for player in players.values { moving = player.volume.move(Float(STEP)) || moving }
    moving = voiceVolume.move(Float(STEP)) || moving
    gliding = moving
    if moving { after(STEP, step) }
  }

  /// Hands over the player of this sound, now or as soon as it is read.
  private func with(_ name: String, _ use: @escaping (Player) -> Void) {
    if let player = players[name] { return use(player) }
    reader.async { [self] in
      guard let sound = try? recordings.crowd(name) else { return }
      queue.async { [self] in
        if !on { return }
        let player = players[name] ?? Player(sound, engine, stands)
        players[name] = player
        use(player)
      }
    }
  }

  private func hum() {
    with(HUM) { [self] player in
      if paused { return }
      player.loop(HUM_FROM, HUM_LONG)
      player.volume.go(HUM_LOUD, 0.5)
      glide()
      // Now that the hum is there, get the rest ready for the first big moment.
      for name in ["six", "four", "wicket", "drums", "groan", "lost"] { with(name) { _ in } }
    }
  }

  /// Ends the last reaction.
  private func calm() {
    reactions += 1
    for player in reaction { player.volume.go(0, 0.04) }
    reaction = []
    glide()
  }

  // --- The commentator ---

  private var voiceRate = 0.0
  private var voiceVolume = Glide(1) { didSet { voice.volume = voiceVolume.now } }
  private var talk = 0
  private var talkingUntil = 0.0

  private func call(_ paths: [String], _ site: String, _ wait: Double, _ big: Bool) {
    let asked = now()
    silence()
    let mine = talk
    talkingUntil = .infinity
    reader.async { [self] in
      let clips = (try? paths.map { try recordings.voice($0, site).trimmed(VOICE_LOUD) }) ?? []
      queue.async { [self] in
        if mine != talk { return }
        if clips.isEmpty || (!big && now() > asked + LATE) { said() } else { speak(clips, max(asked + wait, now())) }
      }
    }
  }

  private func said() {
    talkingUntil = 0
    crowd.go(1, 0.25)
    glide()
    if alone { end() }
  }

  private func speak(_ clips: [Recording], _ start: Double) {
    let rate = clips[0].rate
    let gap = [Float](repeating: 0, count: Int(VOICE_GAP * rate))
    let words = Recording(samples: Array(clips.map(\.samples).joined(separator: gap)), rate: rate)
    guard engine.isRunning, let buffer = words.buffer() else { return said() }
    let mine = talk
    let long = Double(words.samples.count) / rate
    talkingUntil = start + long
    after(start - now()) { [self] in
      if mine != talk || !engine.isRunning { return }
      voice.stop()
      if voiceRate != rate {
        voiceRate = rate
        engine.connect(voice, to: engine.mainMixerNode, format: buffer.format)
      }
      voiceVolume.jump(1)
      voice.scheduleBuffer(buffer)
      voice.play()
      crowd.go(VOICE_CROWD, 0.06)
      glide()
    }
    after(start + long - now()) { if mine == self.talk { self.said() } }
  }

  /// Stops him in the middle of a word, but softly.
  private func silence() {
    talk += 1
    let mine = talk
    if now() < talkingUntil {
      voiceVolume.go(0, 0.03)
      crowd.go(1, 0.25)
      glide()
      after(0.11) { if mine == self.talk { self.voice.stop() } }
    }
    talkingUntil = 0
  }

  // --- Manners ---

  private func listen() {
    func on(_ name: Notification.Name, _ from: Any? = nil, _ use: @escaping (Speaker, [AnyHashable: Any]) -> Void) {
      NotificationCenter.default.addObserver(forName: name, object: from, queue: nil) { [weak self] note in
        guard let self else { return }
        self.queue.async { use(self, note.userInfo ?? [:]) }
      }
    }
    on(AVAudioSession.interruptionNotification) { me, info in
      let began = info[AVAudioSessionInterruptionTypeKey] as? UInt == AVAudioSession.InterruptionType.began.rawValue
      began ? me.pause() : me.resume()
    }
    on(AVAudioSession.routeChangeNotification) { me, info in
      if info[AVAudioSessionRouteChangeReasonKey] as? UInt == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue { me.end() }
    }
    // Other headphones, another loudspeaker: the engine stops and has to be started again.
    on(.AVAudioEngineConfigurationChange, engine) { me, _ in
      if !me.on || me.paused || me.engine.isRunning { return }
      me.paused = true
      me.resume()
    }
  }

  private func pause() {
    if !on || paused { return }
    paused = true
    quiet()
  }

  private func resume() {
    if !on || !paused { return }
    do {
      try AVAudioSession.sharedInstance().setActive(true)
      try engine.start()
    } catch {
      return end()
    }
    paused = false
    if !alone { hum() }
  }

  private func quiet() {
    calm()
    silence()
    players[HUM]?.volume.go(0, 0.04)
    glide()
  }

  private var seat = 0

  private func end() {
    if !on { return }
    quiet()
    on = false
    seat += 1
    let mine = seat
    if !alone { tell(false) }
    // Nobody listens any more, so the recordings need not fill the phone's memory.
    after(1.5) { [self] in
      if on || mine != seat { return }
      engine.stop()
      players.values.forEach { engine.detach($0.node) }
      players = [:]
      try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
  }
}

private func now() -> Double { ProcessInfo.processInfo.systemUptime }
