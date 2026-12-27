import ExpoModulesCore

public class StadiumModule: Module {
  public func definition() -> ModuleDefinition {
    Name("Stadium")

    Constant("hits") { Dictionary(uniqueKeysWithValues: Kind.allCases.map { ($0.rawValue, Double($0.hit)) }) }

    AsyncFunction("play") { (kind: String, happy: Bool, news: String, score: String) in
      guard let kind = Kind(rawValue: kind), let window = self.appContext?.utilities?.currentViewController()?.view.window else { return }
      MomentView.play(in: window, Scene(kind: kind, happy: happy), news, score)
    }.runOnQueue(.main)

    AsyncFunction("stop") { MomentView.stop() }.runOnQueue(.main)

    OnAppEntersBackground { DispatchQueue.main.async { MomentView.stop() } }

    View(StandsView.self) {
      Prop("ball") { (view: StandsView, seq: Int) in view.ball = seq }
      Prop("runs") { (view: StandsView, runs: Int) in view.runs = runs }
      OnViewDidUpdateProps { (view: StandsView) in view.updated() }
    }
  }
}
