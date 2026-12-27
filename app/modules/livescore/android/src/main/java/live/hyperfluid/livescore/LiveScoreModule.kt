package live.hyperfluid.livescore

import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.json.JSONObject

class LiveScoreModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("LiveScore")
    Events("running")

    OnCreate { LiveScoreService.tell = { on -> sendEvent("running", mapOf("on" to on)) } }
    OnDestroy { LiveScoreService.tell = {} }
    OnActivityEntersForeground { LiveScoreService.inFront = true }
    OnActivityEntersBackground { LiveScoreService.inFront = false }

    Function("isRunning") { LiveScoreService.running != null }

    AsyncFunction("start") { url: String, snapshot: String ->
      LiveScoreService.start(appContext.reactContext!!, url, snapshot)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("feed") { snapshot: String -> LiveScoreService.running?.feed(JSONObject(snapshot)) }.runOnQueue(Queues.MAIN)
    AsyncFunction("stop") { LiveScoreService.stop() }.runOnQueue(Queues.MAIN)
  }
}
