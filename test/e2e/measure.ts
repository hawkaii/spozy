/**
 * Startup time, bytes drawn per second and CPU use of the demo.
 *   bun test/e2e/measure.ts [seconds]
 */
import { readFileSync } from "node:fs"
import { start, type App } from "./harness"

const SECONDS = Number(process.argv[2] ?? 10)
const [COLS, ROWS] = [160, 45]
/** A frame is full once the library and the song in the player are both there. */
const FULL = (s: string) => s.includes("Liked Songs") && s.includes("Morning Kettle") && s.includes("Velvet Orrery")

/** CPU time of one process, in ms (Linux counts it in 10ms ticks). */
function cpuMs(pid: number): number {
  const stat = readFileSync(`/proc/${pid}/stat`, "utf8")
  const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ")
  return (Number(fields[11]) + Number(fields[12])) * 10
}

async function sample(app: App) {
  await Bun.sleep(2000)
  const [bytes, cpu, at] = [app.bytes(), cpuMs(app.proc.pid), performance.now()]
  await Bun.sleep(SECONDS * 1000)
  const seconds = (performance.now() - at) / 1000
  return {
    bytesPerSecond: Math.round((app.bytes() - bytes) / seconds),
    cpuPercent: Math.round(((cpuMs(app.proc.pid) - cpu) / (seconds * 1000)) * 1000) / 10,
  }
}

async function measure(label: string, flags: string[], open?: (app: App) => Promise<void>) {
  const app = await start(COLS, ROWS, flags)
  try {
    await app.waitFor(FULL, 15_000)
    const startupMs = Math.round(performance.now() - app.started)
    await open?.(app)
    await app.settle(500, 4000)
    console.log({ label, startupMs, ...(await sample(app)) })
  } finally {
    await app.stop()
  }
}

async function openBig(app: App): Promise<void> {
  await app.press("j", "j", "j", "j", "enter")
  await app.waitFor("/5000", 8000)
  await app.press("G")
  await app.settle(300, 3000)
}

const startups: number[] = []
for (let i = 0; i < 5; i++) {
  const app = await start(COLS, ROWS)
  try {
    await app.waitFor(FULL, 15_000)
    startups.push(Math.round(performance.now() - app.started))
  } finally {
    await app.stop()
  }
}
console.log({ label: "startup to first full frame, 5 runs (ms)", startups })

await measure("paused", [])
await measure("playing", ["--playing"])
await measure("paused, 5,000-song playlist open", ["--big"], openBig)
await measure("playing, 5,000-song playlist open", ["--big", "--playing"], openBig)
