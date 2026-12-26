/** The smallest app that exercises the harness: it does not depend on spozy's views. */
import { createRenderer, signal } from "@zaly/tui"
import { box } from "@zaly/tui/widgets/box"
import { text } from "@zaly/tui/widgets/text"
import { runDemo, type DemoDeps } from "../../../src/demo/index"

async function run({ player, api }: DemoDeps): Promise<void> {
  const songs = signal<string[]>([])
  const renderer = await createRenderer()
  const done = new Promise<void>((resolve) => {
    renderer.bind({ id: "fixture.quit", keys: "q", fn: () => (renderer.stop(), resolve()) })
  })
  renderer.bind({ id: "fixture.toggle", keys: "p", fn: () => player.toggle() })
  renderer.ui.add(() =>
    box(
      { flexDirection: "column", border: "rounded" },
      text("fixture library 🌙 夜"),
      text(() => `now ${player.state.track()?.name ?? "-"} (${player.state.status()})`),
      text(() => songs.get().join("\n")),
    ),
  )
  renderer.start()
  player.start()
  songs.set((await api.likedSongs()).items.slice(0, 3).map((s) => s.name))
  await done
  player.stop()
}

await runDemo(process.argv.slice(2), run)
process.exit(0)
