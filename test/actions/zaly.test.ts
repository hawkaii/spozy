/** Real bytes through zaly's decoder and router, wired the way the app should. */
import { createRenderer } from "@zaly/tui"
import { box } from "@zaly/tui/widgets/box"
import { input } from "@zaly/tui/widgets/input"
import { afterAll, expect, test } from "bun:test"
import { EventEmitter } from "node:events"
import { keyName } from "../../src/actions/keys"
import { setup } from "./helpers"

const stdin = Object.assign(new EventEmitter(), { isTTY: false, setEncoding() {}, resume() {}, pause() {} })
const stdout = Object.assign(new EventEmitter(), { isTTY: false, columns: 80, rows: 24, write: () => true })
const renderer = await createRenderer({ stdin: stdin as any, stdout: stdout as any, hookSignals: false })

const { registry, ran, add } = setup()
const field = input({})
const root = box({ flexDirection: "column" })
root.on("key-capture", ({ key }) => {
  if (renderer.input.focused !== root) return
  if (registry.handle(keyName(key), ["global", "list"])) key.stop()
})
renderer.ui.add(() => root)
renderer.ui.add(() => field)
renderer.start()
renderer.input.focus(root)
afterAll(() => renderer.stop())

const send = (bytes: string) => void stdin.emit("data", bytes)

const cases: [string, string][] = [
  ["p", "p"],
  ["H", "H"],
  [" ", "space"],
  ["\r", "enter"],
  ["\t", "tab"],
  ["\x1b[Z", "shift-tab"],
  ["\x0f", "ctrl-o"],
  ["\x04", "ctrl-d"],
  ["\x15", "ctrl-u"],
  ["\x1b[A", "up"],
  ["\x1b[D", "left"],
  ["\x1b[H", "home"],
  ["+", "+"],
  ["-", "-"],
  ["?", "?"],
  [":", ":"],
  ["/", "/"],
  // kitty protocol and tmux extended keys
  ["\x1b[104;2u", "H"],
  ["\x1b[111;5u", "ctrl-o"],
  ["\x1b[9;2u", "shift-tab"],
  ["\x1b[47:63;2u", "?"],
  ["\x1b[27;2;63~", "?"],
]

test.each(cases)("bytes %j are %s", (bytes, key) => {
  const before = ran.length
  const remove = add(key, "global", key)
  send(bytes)
  remove()
  expect(ran.slice(before)).toEqual([key])
})

test("a lone esc arrives after zaly's idle flush", async () => {
  add("esc", "global", "esc")
  send("\x1b")
  await Bun.sleep(60)
  expect(ran.at(-1)).toBe("esc")
})

test("a focused input keeps letters and space; the opening key does not leak into it", () => {
  registry.add({ id: "search", title: "", scope: "global", keys: ["/"], run: () => renderer.input.focus(field) })
  add("n", "global", "n")
  add("lead", "global", "<leader> t")
  send("/")
  expect(renderer.input.focused).toBe(field)
  const before = ran.length
  send("n t")
  expect(field.buffer.text).toBe("n t")
  expect(ran.length).toBe(before)
  renderer.input.blur(field)
  expect(renderer.input.focused).toBe(root)
  send("n")
  expect(ran.at(-1)).toBe("n")
})
