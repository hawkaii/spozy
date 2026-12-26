import { expect, test } from "bun:test"
import { join } from "node:path"
import { start } from "./harness"

const entry = join(import.meta.dir, "fixtures/app.ts")

test("the harness drives an app in a pseudo-terminal", async () => {
  const app = await start(60, 12, [], { entry })
  try {
    await app.waitFor("Paper Satellites (paused)")
    await app.press("p")
    await app.waitFor("(playing)")
    expect(app.calls().map((c) => c.command)).toContain("play")
    expect(app.screen()).toContain("fixture library 🌙 夜")
    await app.resize(40, 10)
    await app.waitFor((s) => s.split("\n").some((line) => /^╭─{38}╮$/.test(line)))
    await app.press("q")
    expect(await app.proc.exited).toBe(0)
    expect(app.pty.localFlags).toBe(app.cookedFlags)
  } finally {
    await app.stop()
  }
}, 20_000)
