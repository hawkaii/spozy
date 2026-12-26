import { afterEach, beforeEach, expect, test } from "bun:test"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { gzipSync } from "node:zlib"
import { extractSoloist } from "../../src/core/archive"
import { buildStatus, downloadBuild, downloadUrl, findNewestBuild, parseVersion } from "../../src/core/updater"
import { DAY_MS, soloistBinary, spozyBuildsDir } from "../../src/soloist-bin"
import { discoverEndpoints } from "../../src/soloist"
import { spawnSoloist } from "../../src/start-soloist"

const NOW = 2_000_000_000_000
const built = (daysAgo: number) => (NOW - daysAgo * DAY_MS) / 1000

const VARS = ["XDG_STATE_HOME", "XDG_DATA_HOME", "XDG_CONFIG_HOME", "PATH", "SPOZY_SOLOIST_KEY", "SOLOIST_DATA_DIR"]
const saved = VARS.map((name) => [name, process.env[name]] as const)
let root: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "spozy-core-"))
  for (const name of VARS) delete process.env[name]
  process.env.XDG_STATE_HOME = join(root, "state")
  process.env.XDG_DATA_HOME = join(root, "data")
  process.env.XDG_CONFIG_HOME = join(root, "config")
  process.env.PATH = join(root, "bin")
})
afterEach(() => {
  for (const [name, value] of saved) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
  rmSync(root, { recursive: true, force: true })
})

function write(path: string, body: string): string {
  mkdirSync(join(path, ".."), { recursive: true })
  writeFileSync(path, body)
  chmodSync(path, 0o755)
  return path
}

const spotifast = () => join(root, "state", "spotifast", "soloist", "builds")

function install(builds: string, digest: string, daysAgo: number): string {
  write(join(builds, "current.json"), JSON.stringify({ digest, built: built(daysAgo) }))
  return write(join(builds, digest, "soloist"), "x")
}

function tar(entries: { name: string; body?: string; type?: string; link?: string }[]): Uint8Array {
  const blocks = entries.map(({ name, body = "", type = "0", link = "" }) => {
    const header = Buffer.alloc(512)
    header.write(name, 0)
    header.write(body.length.toString(8).padStart(11, "0"), 124)
    header.write(type, 156)
    header.write(link, 157)
    const data = Buffer.alloc(Math.ceil(body.length / 512) * 512)
    data.write(body)
    return Buffer.concat([header, data])
  })
  return gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]))
}

const version = (daysAgo: number) => async () => `soloist 1.2.3 (abc) build ${built(daysAgo)} linux x86_64`
const serve = (body: Uint8Array) => async () => new Response(body as never)

test("parses --version", () => {
  expect(parseVersion("soloist 1.2.3 build 1700000000 linux")).toEqual({ version: "1.2.3", builtAtMs: 1.7e12 })
  expect(parseVersion("soloist 1.2.3")).toBeUndefined()
})

test("reports age and expiry from the pointer", async () => {
  const bin = install(spotifast(), "aaa", 100)
  expect(await buildStatus({ now: NOW, version: async () => undefined })).toMatchObject({
    path: bin,
    ageDays: 100,
    daysLeft: 0,
    expired: true,
  })
})

test("prefers the newest unexpired build", async () => {
  install(spotifast(), "aaa", 40)
  const mine = install(spozyBuildsDir(), "bbb", 10)
  expect(soloistBinary(NOW)).toBe(mine)
  install(spozyBuildsDir(), "bbb", 95)
  expect(soloistBinary(NOW)).toBe(join(spotifast(), "aaa", "soloist"))
})

test("finds the newest build across folders and PATH", async () => {
  install(spotifast(), "aaa", 40)
  const onPath = write(join(root, "bin", "soloist"), "x")
  const found = await findNewestBuild({
    now: NOW,
    version: async (bin) => (bin === onPath ? version(2)() : undefined),
  })
  expect(found).toMatchObject({ path: onPath, ageDays: 2, daysLeft: 88, expired: false })
})

test("downloads, installs and points at a build", async () => {
  const archive = tar([{ name: "soloist", body: "binary" }, { name: "CHANGELOG.md", body: "notes" }])
  const status = await downloadBuild({ now: NOW, fetch: serve(archive), version: version(1) })
  expect(status.path.startsWith(spozyBuildsDir())).toBe(true)
  expect(readFileSync(status.path, "utf8")).toBe("binary")
  expect(soloistBinary(NOW)).toBe(status.path)
  expect(readdirSync(spozyBuildsDir()).filter((n) => n.startsWith("."))).toEqual([])
  // Installing the same build again is fine.
  await downloadBuild({ now: NOW, fetch: serve(archive), version: version(1) })
})

test("leaves nothing behind when the download is bad", async () => {
  const good = tar([{ name: "soloist", body: "binary" }])
  await expect(downloadBuild({ now: NOW, fetch: serve(good), version: version(91) })).rejects.toThrow("expired")
  await expect(downloadBuild({ now: NOW, fetch: async () => new Response("", { status: 404 }) })).rejects.toThrow("404")
  await expect(downloadBuild({ url: "http://example.invalid/x", fetch: serve(good) })).rejects.toThrow("HTTPS")
  expect(readdirSync(spozyBuildsDir())).toEqual([])
})

test.each([
  ["absolute path", { name: "/etc/soloist" }],
  ["parent path", { name: "a/../../soloist" }],
  ["symlink", { name: "soloist", type: "2", link: "/bin/sh" }],
  ["hard link", { name: "extra", type: "1", link: "soloist" }],
])("rejects an archive with an %s", (_, bad) => {
  expect(() => extractSoloist(tar([{ name: "soloist", body: "b" }, bad]), root)).toThrow()
  expect(existsSync(join(root, "soloist"))).toBe(false)
})

test("knows the documented download URLs", () => {
  expect(downloadUrl("linux", "arm64")).toBe(
    "https://soloist-builds.spotifycdn.com/soloist_release_arm64.tar.gz",
  )
  expect(downloadUrl("win32", "x64")).toBeUndefined()
})

test("discovers endpoints from the data and Spotifast dirs", () => {
  const spot = join(root, "state", "spotifast", "soloist", "accounts", "u")
  for (const [dir, port] of [[join(root, "data", "soloist"), "1111"], [spot, "2222"]] as const) {
    write(join(dir, "ws.addr"), "127.0.0.1\n")
    write(join(dir, "ws.port"), `${port}\n`)
  }
  expect(discoverEndpoints().map((e) => e.port)).toEqual([1111, 2222])
})

test("names a missing binary or key, and reports the exit code", async () => {
  expect(spawnSoloist()).toEqual({ missing: expect.stringContaining("not installed") })
  write(join(root, "bin", "soloist"), "#!/bin/sh\nexit 10\n")
  expect(spawnSoloist()).toEqual({ missing: expect.stringContaining("key") })
  process.env.SPOZY_SOLOIST_KEY = "test-key"
  const result = spawnSoloist()
  if (!("pid" in result)) throw new Error("not started")
  // The child is unref'd; a timer keeps the test waiting for it.
  const keepAlive = setInterval(() => {}, 100)
  expect(await result.exited).toBe(10)
  clearInterval(keepAlive)
})
