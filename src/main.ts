/** Command line. */
import { runApp } from "./app"

const HELP = `spozy — a terminal music player for Spotify Soloist

Usage: spozy [options]

  --mini      only the player, in normal scrollback
  --demo      try the interface with made-up music
  --help      show this help
  --version   show the version
`

// `bun run src/app.ts` lands here too, so read every argument after the script.
const args = process.argv.slice(2)

if (args.includes("--help") || args.includes("-h")) console.log(HELP)
else if (args.includes("--version") || args.includes("-v")) {
  const { version } = (await import("../package.json")) as { version?: string }
  console.log(`spozy ${version ?? "0.0.0"}`)
} else if (args.includes("--demo")) {
  // A variable path keeps the demo out of the normal start.
  const demo = "./demo/index"
  const { runDemo } = (await import(demo)) as { runDemo: (args: string[]) => unknown }
  await runDemo(args)
} else {
  const unknown = args.find((a) => a !== "--mini")
  if (unknown) {
    console.error(`spozy: unknown option ${unknown}\n\n${HELP}`)
    process.exit(2)
  }
  await runApp({ mini: args.includes("--mini") })
}
