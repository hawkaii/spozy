/**
 * Print what the demo draws.
 *   bun test/e2e/shot.ts 120x40 [keys...]
 * Keys: names (enter esc space tab up down ctrl-c), `type:text`, `wait:ms`,
 * `wait:some screen text`; anything starting with `--` is a demo flag.
 */
import { start } from "./harness"

const [size = "120x40", ...args] = process.argv.slice(2)
const [cols, rows] = size.split("x").map(Number)
if (!cols || !rows) throw new Error("usage: bun test/e2e/shot.ts <cols>x<rows> [--flags] [keys...]")

const app = await start(cols, rows, args.filter((a) => a.startsWith("--")), { entry: process.env.SPOZY_E2E_ENTRY })
try {
  await app.waitFor((s) => s.trim().length > 0, 10_000)
  await app.settle(300, 3000)
  for (const step of args.filter((a) => !a.startsWith("--"))) {
    if (step.startsWith("type:")) await app.type(step.slice(5))
    else if (/^wait:\d+$/.test(step)) await Bun.sleep(Number(step.slice(5)))
    else if (step.startsWith("wait:")) await app.waitFor(step.slice(5))
    else await app.press(step)
    await app.settle()
  }
  console.log(app.screen())
} finally {
  await app.stop()
}
