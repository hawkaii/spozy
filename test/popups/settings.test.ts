import { expect, test } from "bun:test"
import { writeFileSync } from "node:fs"
import { BACKSPACE, DOWN, ENTER, ESC, mount, RIGHT, settingsOf, TAB } from "./harness"

const settle = () => Bun.sleep(150)

test.each([
  [120, 40],
  [40, 12],
])("%ix%i: themes preview under the cursor, restore on esc, save on enter", async (cols, rows) => {
  const app = await mount({ cols, rows })
  app.popups.themes()
  await settle()
  expect(await app.screen()).toMatch(/▸● kanagawa-wave/)
  app.fits()

  // Faster than themes load: only the last one may be shown.
  await app.send("j", "j", "j", "k")
  await settle()
  const picked = app.settings.current().theme
  expect(picked).not.toBe("kanagawa-wave")
  expect(await app.screen()).toContain(`▸  ${picked.slice(0, 10)}`)
  expect(app.themes.filter((t) => t !== "kanagawa-wave").at(-1)).toBe(picked)

  await app.send("j", ESC)
  await settle()
  expect(app.settings.current().theme).toBe("kanagawa-wave")
  expect(app.popups.isOpen()).toBe(false)
  expect(app.focusedRoot()).toBe(true)
  expect((await settingsOf(app.configFile)).theme).toBeUndefined()

  app.popups.themes()
  await settle()
  await app.send("/", "drac", ENTER, ENTER)
  await settle()
  expect((await settingsOf(app.configFile)).theme).toBe("dracula")
  expect(app.settings.current().theme).toBe("dracula")
  expect(app.popups.isOpen()).toBe(false)
  app.stop()
})

test.each([
  [120, 40],
  [40, 12],
])("%ix%i: settings preview, discard and save", async (cols, rows) => {
  const app = await mount({ cols, rows })
  app.popups.settings()
  expect(await app.screen()).toContain("Appearance")
  app.fits()

  // Background: preview, then discard.
  await app.send("j", "l")
  expect(app.settings.current().background).toBe("transparent")
  expect(await app.screen()).toContain("1 unsaved")
  await app.send(ESC)
  expect(app.settings.current().background).toBe("solid")
  expect(app.popups.isOpen()).toBe(true)

  // Choose from a list, saved on enter.
  await app.send(ENTER, DOWN, DOWN)
  expect(app.settings.current().background).toBe("album-art")
  await app.send(ENTER)
  await Bun.sleep(10)
  expect((await settingsOf(app.configFile)).background).toBe("album-art")

  // Number steps and booleans, saved together.
  await app.send(TAB, DOWN, RIGHT, RIGHT, TAB, TAB, " ")
  expect(app.settings.current().layout.libraryWidth).toBe(30)
  expect(app.settings.current().lyrics).toBe(false)
  await app.send(ENTER)
  await Bun.sleep(10)
  const saved = await settingsOf(app.configFile)
  expect(saved.layout?.libraryWidth).toBe(30)
  expect(saved.lyrics).toBe(false)
  app.fits()

  // Closing drops what was not confirmed.
  await app.send(" ", ESC, ESC)
  expect(app.settings.current().lyrics).toBe(false)
  expect(app.popups.isOpen()).toBe(false)
  expect(app.focusedRoot()).toBe(true)
  app.stop()
})

test.each([
  [120, 40],
  [40, 12],
])("%ix%i: rebinding shows the conflict before saving", async (cols, rows) => {
  const app = await mount({ cols, rows })
  app.popups.settings()
  // The last row is the lyrics binding.
  await app.send("G", ENTER)
  expect(await app.screen()).toContain("Press the keys.")
  await app.send("p", ENTER)
  const screen = await app.screen()
  expect(screen).toContain("Clashes with Play / pause")
  expect((await settingsOf(app.configFile)).keys).toBeUndefined()
  app.fits()

  await app.send(BACKSPACE, "g", "x", ENTER)
  expect(await app.screen()).toContain("No conflicts.")
  await app.send(ENTER)
  await Bun.sleep(10)
  expect((await settingsOf(app.configFile)).keys).toEqual({ "app.lyrics": ["g x"] })
  expect(app.actions.keysFor("app.lyrics")).toEqual(["g x"])

  await app.send("x", ENTER)
  await Bun.sleep(10)
  expect(app.actions.keysFor("app.lyrics")).toEqual([])
  await app.send("d", ENTER)
  await Bun.sleep(10)
  expect(app.actions.keysFor("app.lyrics")).toEqual(["space y"])
  app.stop()
})

test("a save failure stays on screen and is toasted", async () => {
  const app = await mount({ cols: 40, rows: 12, popups: { errorToastMs: 20 } })
  app.popups.settings()
  writeFileSync(app.configFile, "{ broken")
  await app.send("j", "l", ENTER)
  await Bun.sleep(60)
  expect(app.log.at(-1)).toStartWith("toast error Settings not saved:")
  const screen = await app.screen()
  expect(screen).toContain("Not saved:")
  expect(screen).toContain("1 unsaved")
  expect(app.popups.isOpen()).toBe(true)
  app.fits()

  await app.send(ESC, ESC)
  app.popups.themes()
  await settle()
  await app.send("j", ENTER)
  await Bun.sleep(60)
  expect(app.log.at(-1)).toStartWith("toast error Theme not saved:")
  expect(await app.screen()).toContain("Not saved:")
  app.stop()
})

test("problems in the settings file are listed first", async () => {
  const app = await mount({ settings: { look: { border: "wavy" }, keys: { "nope.action": "x" } } })
  app.popups.settings()
  const screen = await app.screen()
  expect(screen).toContain("! look.border:")
  expect(screen).toContain("! keys.nope.action: unknown action")
  app.stop()
})
