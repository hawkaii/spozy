/** Unpack the release somewhere else and check that it runs, draws and loads pictures. */
import { $ } from "bun"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { start } from "../test/e2e/harness"

const name = `spozy-${process.platform}-${process.arch}`
const dir = mkdtempSync(join(tmpdir(), "spozy-smoke-"))
try {
  await $`tar -xzf ${join(import.meta.dir, "../dist", `${name}.tar.gz`)} -C ${dir}`
  const spozy = join(dir, name, "bin/spozy")
  await $`ln -s ${spozy} ${join(dir, "link")}`
  const said = await $`${join(dir, "link")} --version`.cwd(dir).env({ PATH: "/usr/bin:/bin", HOME: dir }).text()
  if (!/^spozy \d+\.\d+\.\d+/.test(said)) throw new Error(`unexpected version: ${said}`)

  // Making the demo covers needs sharp, and showing one needs the picture code.
  const app = await start(120, 34, ["--playing"], { command: [spozy, "--demo"], floating: true })
  try {
    await app.waitFor("Morning Kettle", 20_000)
    await app.waitFor(() => app.output().includes("\x1b_Ga=p"), 10_000)
    await app.press("q")
    if ((await Promise.race([app.proc.exited, Bun.sleep(5000)])) !== 0) throw new Error("spozy did not quit cleanly")
  } finally {
    await app.stop()
  }
  console.log(`${said.trim()} works`)
} finally {
  rmSync(dir, { recursive: true, force: true })
}
process.exit(0)
