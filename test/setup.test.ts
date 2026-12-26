import { afterAll, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { saveClientId, saveSoloistKey } from "../src/setup"

const home = mkdtempSync(join(tmpdir(), "spozy-setup-"))
const before = process.env.XDG_CONFIG_HOME
process.env.XDG_CONFIG_HOME = home
afterAll(() => {
  if (before === undefined) delete process.env.XDG_CONFIG_HOME
  else process.env.XDG_CONFIG_HOME = before
  rmSync(home, { recursive: true, force: true })
})
const config = join(home, "spozy", "config.json")

test("saving the client ID keeps other settings, and never replaces a broken file", () => {
  mkdirSync(join(home, "spozy"), { recursive: true })
  writeFileSync(config, '{"theme":"night-owl"}')
  saveClientId("a".repeat(32))
  expect(JSON.parse(readFileSync(config, "utf8"))).toEqual({ theme: "night-owl", clientId: "a".repeat(32) })
  writeFileSync(config, "{ oops")
  expect(() => saveClientId("b".repeat(32))).toThrow("not valid JSON")
  expect(readFileSync(config, "utf8")).toBe("{ oops")
})

test("the Soloist key is readable only by its owner", () => {
  saveSoloistKey("secret-key")
  const file = join(home, "spozy", "soloist-key")
  expect(readFileSync(file, "utf8")).toBe("secret-key\n")
  expect(statSync(file).mode & 0o777).toBe(0o600)
})
