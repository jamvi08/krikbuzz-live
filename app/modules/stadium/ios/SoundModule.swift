import ExpoModulesCore

public class SoundModule: Module {
  private lazy var speaker = Speaker { [weak self] on in self?.sendEvent("playing", ["on": on]) }

  public func definition() -> ModuleDefinition {
    Name("Sound")
    Events("playing")

    Function("start") { (byHand: Bool) in self.speaker.start(byHand) }
    Function("stop") { self.speaker.stop() }
    Function("react") { (names: [String], wait: Double) in self.speaker.react(names, wait) }
    Function("say") { (paths: [String], site: String, wait: Double, big: Bool) in self.speaker.say(paths, site, wait, big) }
    Function("audition") { (paths: [String], site: String) in self.speaker.audition(paths, site) }
    Function("keep") { (voice: String) in self.speaker.keep(voice) }

    OnAppEntersBackground { self.speaker.stop() }
    OnDestroy { self.speaker.stop() }
  }
}
