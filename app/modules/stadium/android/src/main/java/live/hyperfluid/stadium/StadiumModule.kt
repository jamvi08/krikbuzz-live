package live.hyperfluid.stadium

import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class StadiumModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("Stadium")

    Constant("hits") { Kind.entries.associate { it.name.lowercase() to it.hit.toDouble() } }

    AsyncFunction("play") { kind: String, happy: Boolean, news: String, score: String ->
      appContext.currentActivity?.let { MomentView.play(it, Scene(Kind.valueOf(kind.uppercase()), happy), news, score) }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("stop") { MomentView.stop() }.runOnQueue(Queues.MAIN)

    OnActivityEntersBackground { MomentView.stop() }

    View(StandsView::class) {
      Prop("ball") { view: StandsView, seq: Int -> view.setBall(seq) }
      Prop("runs") { view: StandsView, runs: Int -> view.setRuns(runs) }
      OnViewDidUpdateProps { view: StandsView -> view.updated() }
    }
  }
}
