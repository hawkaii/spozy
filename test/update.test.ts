import { expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { isInstalled, latestTag, update } from "../src/update"

async function run(version: string, latest: string, installed = true) {
  const said: string[] = []
  const tags: string[] = []
  await update(version, { installed, latest: async () => latest, install: async (tag) => void tags.push(tag), say: (text) => void said.push(text) })
  return { said: said.join("\n"), tags }
}

test("updates to a newer release only", async () => {
  expect((await run("0.9.0", "v0.10.0")).tags).toEqual(["v0.10.0"])
  const same = await run("0.3.0", "v0.3.0")
  expect(same.tags).toEqual([])
  expect(same.said).toContain("latest version")
  expect((await run("0.4.0", "v0.3.0")).tags).toEqual([])
})

test("a copy running from source is left to git", async () => {
  expect(run("0.2.0", "v0.3.0", false)).rejects.toThrow("git pull")
  const data = mkdtempSync(join(tmpdir(), "spozy-update-"))
  const source = join(data, "spozy-app/current/lib/src")
  mkdirSync(source, { recursive: true })
  expect(isInstalled(source, { XDG_DATA_HOME: data })).toBe(true)
  expect(isInstalled(import.meta.dir, { XDG_DATA_HOME: data })).toBe(false)
  expect(isInstalled(source, { XDG_DATA_HOME: join(data, "none") })).toBe(false)
  rmSync(data, { recursive: true })
})

test("the latest tag comes from GitHub's redirect", async () => {
  const to = (location?: string) => async () => new Response(null, { status: 302, headers: location ? { location } : {} })
  expect(await latestTag(to("https://github.com/hawkaii/spozy/releases/tag/v1.2.3"))).toBe("v1.2.3")
  expect(latestTag(to("https://github.com/hawkaii/spozy/releases"))).rejects.toThrow("latest release")
  expect(latestTag(to())).rejects.toThrow("latest release")
})
