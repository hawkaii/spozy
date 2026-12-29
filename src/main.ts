/** Command line. */
import { runApp } from "./app"
import { logoHeader } from "./logo"

const HELP = `Blazing fast, vim-friendly Spotify player for your terminal, powered by Spotify Soloist

Usage: spozy [command] [options]

  setup            get everything ready, step by step
  login            log in to Spotify again
  update           get the latest spozy
  update-soloist   download the current Soloist

  --mini           only the player, in normal scrollback
  --demo           try the interface with made-up music
  --help           show this help
  --version        show the version
`

// `bun run src/app.ts` lands here too, so read every argument after the script.
const args = process.argv.slice(2)

if (args.includes("--help") || args.includes("-h")) console.log(logoHeader() + HELP)
else if (args.includes("--version") || args.includes("-v")) {
  const { version } = (await import("../package.json")) as { version?: string }
  console.log(`spozy ${version ?? "0.0.0"}`)
} else if (args[0] === "login") await import("./login")
else if (args[0] === "update") {
  const { version } = (await import("../package.json")) as { version: string }
  const { update } = await import("./update")
  try {
    await update(version)
    process.exit(0)
  } catch (error) {
    console.error(`spozy: ${error instanceof Error ? error.message : error}`)
    process.exit(1)
  }
}
else if (args[0] === "setup" || args[0] === "update-soloist") {
  const { setup, updateSoloist } = await import("./setup")
  try {
    await (args[0] === "setup" ? setup() : updateSoloist())
    process.exit(0)
  } catch (error) {
    console.error(`\nspozy: ${error instanceof Error ? error.message : error}`)
    process.exit(1)
  }
} else if (args.includes("--demo")) {
  // A variable path keeps the demo out of the normal start.
  const demo = "./demo/index"
  const { runDemo } = (await import(demo)) as { runDemo: (args: string[]) => unknown }
  await runDemo(args)
} else {
  const unknown = args.find((a) => a !== "--mini")
  if (unknown) {
    console.error(`spozy: unknown command or option ${unknown}\n\n${HELP}`)
    process.exit(2)
  }
  await runApp({ mini: args.includes("--mini") })
}
