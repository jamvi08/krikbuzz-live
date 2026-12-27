package live.hyperfluid.livescore

import org.json.JSONObject

/**
 * What the card needs to know of a match. It starts with a `snapshot` of the server and takes the balls
 * after it. The words and the rules are those of web/src/scoring.ts; the messages are in web/src/types.ts.
 */
internal class Score(snapshot: JSONObject) {
  private class Side(val name: String, val short: String, val players: Int)

  private val overs: Int
  private val batting: Side
  private val bowling: Side
  private val loop: Int
  private val innings: Int
  private val target: Int?
  private var seq: Int
  private var runs: Int
  private var wickets: Int
  private var over: Int
  private val symbols = ArrayList<String>()

  /** Legal balls so far, and all there are. */
  var balls: Int
    private set
  val all: Int

  /** How many of them had been bowled when a wicket fell. */
  val fallen = ArrayList<Int>()

  /** Who won, once the match is over. */
  var result: String?
    private set

  init {
    val match = snapshot.getJSONObject("match")
    val teams = match.getJSONArray("teams")
    val sides = (0 until teams.length()).map(teams::getJSONObject).associate {
      it.getString("id") to Side(it.getString("name"), it.getString("short"), it.getJSONArray("players").length())
    }
    overs = match.getInt("overs")
    all = overs * 6
    val state = snapshot.getJSONObject("state")
    loop = state.getInt("loop")
    seq = state.getInt("seq")
    result = state.text("result")
    val inn = state.getJSONArray("innings").run { getJSONObject(length() - 1) }
    innings = inn.getInt("number")
    batting = sides.getValue(inn.getString("batting"))
    bowling = sides.getValue(inn.getString("bowling"))
    target = if (inn.isNull("target")) null else inn.getInt("target")
    runs = inn.getInt("runs")
    wickets = inn.getInt("wickets")
    balls = inn.getInt("balls")
    val current = inn.getJSONObject("over")
    over = current.getInt("number")
    current.getJSONArray("balls").run { for (i in 0 until length()) symbols.add(getString(i)) }
    inn.getJSONArray("fallOfWickets").run {
      for (i in 0 until length()) {
        val (full, more) = getJSONObject(i).getString("overs").split('.')
        fallen.add(full.toInt() * 6 + more.toInt())
      }
    }
  }

  /** False if this ball does not follow the last one: then only a new snapshot helps. */
  fun add(ball: JSONObject): Boolean {
    val next = ball.getInt("seq")
    if (next <= seq) return true // known already
    if (next != seq + 1 || result != null || ball.getInt("loop") != loop || ball.getInt("innings") != innings) return false
    seq = next
    val score = ball.getJSONObject("score")
    runs = score.getInt("runs")
    if (ball.getBoolean("legal")) balls++
    if (score.getInt("wickets") > wickets) fallen.add(balls)
    wickets = score.getInt("wickets")
    if (ball.getInt("over") != over) symbols.clear()
    over = ball.getInt("over")
    symbols.add(symbol(ball))
    if (innings == 2 && target != null && isDone) result = whoWon(target)
    return true
  }

  private val isDone get() = wickets == batting.players - 1 || balls == all || (target != null && runs >= target)

  private fun whoWon(target: Int) = when {
    runs >= target -> "${batting.name} won by ${plural(batting.players - 1 - wickets, "wicket")}"
    runs == target - 1 -> "Match tied"
    else -> "${bowling.name} won by ${plural(target - 1 - runs, "run")}"
  }

  // --- The words on the card ---

  val short get() = "$runs/$wickets"
  val title get() = "${batting.name} $short"
  val teams get() = "${batting.short} v ${bowling.short}"

  /** Where the match stands. */
  val situation: String
    get() = result ?: "${balls / 6}.${balls % 6} overs. " + when {
      target != null -> "Need ${target - runs} from ${plural(all - balls, "ball")}"
      isDone -> "${bowling.name} need ${runs + 1} to win"
      else -> "Run rate " + String.format(java.util.Locale.ROOT, "%.2f", if (balls == 0) 0.0 else runs * 6.0 / balls)
    }

  val lately get() = if (result != null || symbols.isEmpty()) "" else "This over: ${symbols.joinToString("  ")}"
}

internal fun JSONObject.text(key: String): String? = if (isNull(key)) null else getString(key)

private fun plural(n: Int, word: String) = "$n $word${if (n == 1) "" else "s"}"

/** 0, 1, 4, 6, W, wd, 2wd, nb, 4nb, 1b, 2lb. */
private fun symbol(ball: JSONObject): String {
  val extras = ball.getInt("extras")
  val bat = ball.getInt("runsBat")
  if (!ball.isNull("wicket")) return "W"
  return when (ball.text("extra")) {
    "wide" -> if (extras > 1) "${extras}wd" else "wd"
    "noball" -> if (bat > 0) "${bat}nb" else "nb"
    "bye" -> "${extras}b"
    "legbye" -> "${extras}lb"
    else -> "$bat"
  }
}
