package live.hyperfluid.stadium

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class SoundModule : Module() {
  private val speaker by lazy { Speaker(appContext.reactContext!!.applicationContext) { sendEvent("playing", mapOf("on" to it)) } }

  override fun definition() = ModuleDefinition {
    Name("Sound")
    Events("playing")

    Function("start") { byHand: Boolean -> speaker.start(byHand) }
    Function("stop") { speaker.stop() }
    Function("react") { names: List<String>, wait: Float -> speaker.react(names, wait) }
    Function("say") { paths: List<String>, site: String, wait: Float, big: Boolean -> speaker.say(paths, site, wait, big) }
    Function("audition") { paths: List<String>, site: String -> speaker.audition(paths, site) }
    Function("keep") { voice: String -> speaker.keep(voice) }

    OnActivityEntersBackground { speaker.stop() }
    OnDestroy { speaker.stop() }
  }
}
