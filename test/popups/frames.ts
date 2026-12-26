/** `bun test/popups/frames.ts [cols rows]` prints every popup, for looking at. */
import { ENTER, ESC, mount, playlist, track } from "./harness"

const [cols = 120, rows = 40] = process.argv.slice(2).map(Number)

const results = [
  track("Everything In Its Right Place", { subtitle: "Radiohead" }),
  track("Idioteque", { subtitle: "Radiohead", durationMs: 309_000 }),
  { kind: "album", uri: "a", name: "Kid A", subtitle: "Radiohead" } as const,
  { kind: "artist", uri: "r", name: "Radiohead", subtitle: "" } as const,
  playlist("This Is Radiohead", { subtitle: "Spotify" }),
  track("夜に駆ける — a very long title that has to be cut somewhere sensible", { subtitle: "YOASOBI" }),
]
const app = await mount({
  cols,
  rows,
  api: { search: async () => results, playlists: async () => ({ items: [playlist("Late night"), playlist("Running")] }) },
})
const show = async (title: string) => console.log(`--- ${title} (${cols}x${rows})\n${await app.screen()}`)

app.popups.search()
await show("search, empty")
await app.send("radio")
await Bun.sleep(40)
await show("search, typing")
await app.send(ESC, "j", "v")
await show("search, results")
await app.send("A")
await show("picker over search")
await app.send(ESC, ESC)
app.popups.mountLeaderMenu()
await app.send(" ")
await show("leader")
await app.send(ESC)
app.popups.help()
await show("help")
await app.send(ESC)
app.popups.palette()
await app.send("pa")
await show("palette")
await app.send(ESC)
app.popups.themes()
await Bun.sleep(300)
await show("themes")
await app.send(ESC)
app.popups.settings()
await Bun.sleep(100)
await show("settings")
await app.send("G", ENTER, "g", ENTER)
await show("rebind conflict")
await app.send(ESC, ESC)
app.ctx.toast("Added to queue: Idioteque", "success")
app.ctx.toast("Spotify asked us to slow down. Try again in 20 seconds.", "error")
await show("toasts")
app.stop()
