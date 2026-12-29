/** The quiet logo in Home's corner. */
import { expect, test } from "bun:test"
import { mount, playlist } from "./helpers"

const CAT = "█- ω -█"
const data = { playlists: [playlist(1)] }

test("Home shows the logo when there is room, and only Home", async () => {
  const m = await mount({ data })
  expect(m.text()).toContain(CAT)
  expect(m.text()).toContain("space menu")
  await m.press(" ", "2")
  expect(m.text()).not.toContain(CAT)
  m.stop()
})

test("a small terminal has no logo", async () => {
  const m = await mount({ data, cols: 80, rows: 20 })
  expect(m.text()).toContain("Good ")
  expect(m.text()).not.toContain(CAT)
  m.stop()
})

test("plain ASCII icons mean no block letters", async () => {
  const m = await mount({ data, settings: { look: { icons: "ascii" } } })
  expect(m.text()).not.toContain(CAT)
  m.stop()
})
