/** Pin a mix to Home: paste its link once, name it, and it shows under Made for you. */
import { parsePinLink } from "../home"
import { line } from "./draw"
import type { Host } from "./host"
import { openPanel, type Panel, type Area } from "./panel"

export function openPinMix(host: Host): void {
  if (host.has("pin")) return
  const { ctx } = host
  let uri: string | undefined
  let askingName = false
  let name = ""
  let failure: string | undefined
  let busy = false
  let panel: Panel

  const pins = () => ctx.settings.current().pins

  async function save(): Promise<void> {
    const trimmed = name.trim() || "Mix"
    const next = [...pins().filter((p) => p.uri !== uri), { name: trimmed, uri: uri! }]
    busy = true
    panel.redraw()
    try {
      await ctx.settings.save({ pins: next })
      ctx.toast(`Pinned “${trimmed}” to Home`, "success")
      panel.close()
    } catch (error) {
      failure = (error as Error).message
      busy = false
      panel.redraw()
    }
  }

  function accept(): void {
    if (busy) return
    if (!askingName) {
      const link = parsePinLink(panel.value())
      if (!link) {
        failure = "Paste a Spotify mix link, like https://open.spotify.com/playlist/…"
        return panel.redraw()
      }
      uri = link
      askingName = true
      failure = undefined
      panel.setValue("")
      panel.redraw()
      return
    }
    name = panel.value()
    void save()
  }

  function back(): void {
    askingName = false
    uri = undefined
    failure = undefined
    panel.setValue("")
  }

  function body({ width, s }: Area): string[] {
    const out = [line(width, [askingName ? "Name this mix" : "Paste the mix's Spotify link", s.primary.bold])]
    if (failure) out.push(...[line(width, [failure, s.error])])
    else if (askingName) out.push(line(width, [uri ?? "", s.comment]))
    else out.push(line(width, ["Discover Weekly, Release Radar, a Daily Mix, anything you can share.", s.comment]))
    out.push(line(width, ["Spotify lists no songs for these mixes, so Home can only play them.", s.comment]))
    return out
  }

  panel = openPanel(host, {
    id: "pin",
    title: () => "Pin a mix",
    width: 72,
    rows: 4,
    typing: true,
    input: {
      placeholder: () => (askingName ? "Name, e.g. Discover Weekly" : "https://open.spotify.com/playlist/…"),
      change: () => {
        failure = undefined
        panel.redraw()
      },
    },
    body,
    hints: () => [
      { key: "enter", label: askingName ? "pin" : "next", keep: true },
      { key: "esc", label: askingName ? "back" : "cancel", keep: true },
    ],
    key(name) {
      if (name === "esc") {
        if (askingName) back()
        else panel.close()
        return true
      }
      if (name === "enter") accept()
      return true
    },
  })
}
