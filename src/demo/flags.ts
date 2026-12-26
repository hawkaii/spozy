/** Demo switches, from the command line or SPOZY_DEMO="slow,playing". */
export type DemoFlags = {
  /** Seconds before Soloist drops, and seconds it stays away. */
  drop?: { afterS: number; forS: number }
  unavailable: boolean
  unpaired: boolean
  loggedOut: boolean
  rateLimited: boolean
  slow: boolean
  playing: boolean
  /** Start inside the 5,000-song playlist. */
  big: boolean
  /** Only the player, in scrollback, as `spozy --mini`. */
  mini: boolean
  /** Keep settings here and leave it on exit; otherwise a temp dir that is removed. */
  dir?: string
  /** Append every command and write call here, one JSON object per line. */
  log?: string
}

export const USAGE = `flags: --drop[=after,for] --unavailable --unpaired --logged-out --rate-limited --slow
       --playing --big --mini --dir=PATH --log=PATH
SIGUSR2 also makes Soloist drop for a second and a half.`

export function parseFlags(args: string[], env = process.env.SPOZY_DEMO ?? ""): DemoFlags {
  const flags: DemoFlags = {
    unavailable: false,
    unpaired: false,
    loggedOut: false,
    rateLimited: false,
    slow: false,
    playing: false,
    big: false,
    mini: false,
  }
  const words = [...env.split(/[\s]+/).flatMap((w) => (w.includes("=") ? [w] : w.split(","))), ...args]
  for (const word of words) {
    const [name, value] = word.replace(/^--/, "").split(/=(.*)/s)
    if (!name || name === "demo") continue
    if (name === "drop") {
      const [afterS = 5, forS = 3] = value ? value.split(",").map(Number) : []
      flags.drop = { afterS, forS }
    } else if (name === "dir" && value) flags.dir = value
    else if (name === "log" && value) flags.log = value
    else if (name === "unavailable") flags.unavailable = true
    else if (name === "unpaired") flags.unpaired = true
    else if (name === "logged-out") flags.loggedOut = true
    else if (name === "rate-limited") flags.rateLimited = true
    else if (name === "slow") flags.slow = true
    else if (name === "playing") flags.playing = true
    else if (name === "big") flags.big = true
    else if (name === "mini") flags.mini = true
    else throw new Error(`unknown demo flag: ${word}\n${USAGE}`)
  }
  return flags
}
