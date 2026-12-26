import { effect } from "@zaly/tui"
import { expect, test } from "bun:test"
import { setup } from "./helpers"

const all = ["global", "list", "song"] as const

test("runs a single key and ignores unbound ones", () => {
  const { registry, ran, add } = setup()
  add("p", "global", "p")
  expect(registry.handle("p", all)).toBe(true)
  expect(registry.handle("x", all)).toBe(false)
  expect(ran).toEqual(["p"])
})

test("song beats list beats global, within the given scopes", () => {
  const { registry, ran, add } = setup()
  add("song", "song", "a")
  add("list", "list", "a")
  add("global", "global", "a")
  registry.handle("a", all)
  registry.handle("a", ["global", "list"])
  registry.handle("a", ["global"])
  expect(registry.handle("a", [])).toBe(false)
  expect(ran).toEqual(["song", "list", "global"])
})

test("H and shift-h are the same key, h is not", () => {
  const { registry, ran, add } = setup()
  add("big", "global", "H")
  add("small", "global", "h")
  registry.handle("shift-h", all)
  registry.handle("H", all)
  registry.handle("h", all)
  expect(ran).toEqual(["big", "big", "small"])
})

test("sequences, and a dropped prefix handles the new key afresh", () => {
  const { registry, ran, add } = setup()
  add("top", "list", "g g")
  add("down", "list", "j")
  expect(registry.handle("g", all)).toBe(true)
  expect(ran).toEqual([])
  registry.handle("g", all)
  registry.handle("g", all)
  expect(registry.handle("j", all)).toBe(true)
  expect(ran).toEqual(["top", "down"])
  registry.handle("g", all)
  expect(registry.handle("x", all)).toBe(false)
  expect(registry.pending()).toBeUndefined()
})

test("a key that is complete and a prefix waits for the timeout", () => {
  const { registry, clock, ran, add } = setup()
  add("g", "global", "g")
  add("gg", "global", "g g")
  registry.handle("g", all)
  clock.advance(499)
  expect(ran).toEqual([])
  clock.advance(1)
  expect(ran).toEqual(["g"])
  expect(registry.pending()).toBeUndefined()
  registry.handle("g", all)
  registry.handle("g", all)
  clock.advance(1000)
  expect(ran).toEqual(["g", "gg"])
})

test("the leader menu never times out and esc closes it", () => {
  const { registry, clock, ran, add } = setup()
  add("themes", "global", "<leader> t")
  add("lone", "global", "space")
  registry.handle("space", all)
  clock.advance(60_000)
  expect(registry.pending()?.typed).toEqual(["space"])
  expect(registry.handle("esc", all)).toBe(true)
  expect(registry.pending()).toBeUndefined()
  registry.handle(" ", all)
  registry.handle("t", all)
  expect(ran).toEqual(["themes"])
})

test("an unmatched key in a leader sequence is consumed", () => {
  const { registry, ran, add } = setup()
  add("themes", "global", "<leader> t")
  add("x", "global", "x")
  registry.handle("space", all)
  expect(registry.handle("x", all)).toBe(true)
  expect(ran).toEqual([])
  expect(registry.pending()).toBeUndefined()
})

test("pending lists the next keys with titles and follows changes", () => {
  const { registry, add } = setup()
  add("left", "global", "<leader> h")
  add("resize", "global", "<leader> H")
  add("deep", "global", "<leader> w w")
  const seen: (number | undefined)[] = []
  effect(() => void seen.push(registry.pending()?.next.length))
  registry.handle("space", all)
  expect(registry.pending()).toEqual({
    typed: ["space"],
    next: [
      { key: "h", title: "left" },
      { key: "H", title: "resize" },
      { key: "w", title: "more…" },
    ],
  })
  const remove = add("late", "global", "<leader> l")
  expect(registry.pending()?.next.length).toBe(4)
  remove()
  registry.cancel()
  expect(seen).toEqual([undefined, 3, 4, 3, undefined])
})

test("user keys replace defaults, an empty list unbinds, changes apply live", () => {
  const { registry, ran, add, patch } = setup()
  add("pause", "global", "p")
  patch({ keys: { pause: ["P", "<leader> p"] } })
  expect(registry.handle("p", all)).toBe(false)
  registry.handle("P", all)
  expect(registry.keysFor("pause")).toEqual(["P", "space p"])
  patch({ keys: { pause: [] } })
  expect(registry.handle("P", all)).toBe(false)
  expect(registry.keysFor("pause")).toEqual([])
  patch({ keys: {} })
  registry.handle("p", all)
  expect(ran).toEqual(["pause", "pause"])
})

test("the leader comes from settings", () => {
  const { registry, ran, add, patch } = setup()
  add("themes", "global", "<leader> t")
  patch({ leader: "," })
  expect(registry.handle("space", all)).toBe(false)
  registry.handle(",", all)
  registry.handle("t", all)
  expect(ran).toEqual(["themes"])
  expect(registry.keysFor("themes")).toEqual([", t"])
})

test("a user binding beats a default in the same scope and is reported", () => {
  const { registry, ran, add } = setup({ pause: ["n"] })
  add("pause", "global", "p")
  add("next", "global", "n")
  add("song", "song", "n")
  registry.handle("n", ["global"])
  expect(ran).toEqual(["pause"])
  expect(registry.conflicts()).toEqual([{ scope: "global", key: "n", ids: ["pause", "next"] }])
})

test("reports bindings that cannot fire", () => {
  const { registry, add } = setup({ a: ["gg", "space"], nope: ["x"] })
  add("a", "global", "a")
  add("b", "global", "<leader> b")
  expect(registry.invalid().map((i) => i.reason)).toEqual([
    "not a key",
    "the leader key alone never fires",
    "unknown action",
  ])
})

test("errors and rejections reach onError", async () => {
  const { registry, errors } = setup()
  const fail = new Error("no")
  registry.add({ id: "throws", title: "", scope: "global", keys: ["a"], run: () => { throw fail } })
  registry.add({ id: "rejects", title: "", scope: "global", keys: ["b"], run: async () => { throw fail } })
  expect(registry.handle("a", all)).toBe(true)
  registry.run("rejects")
  registry.run("missing")
  await Bun.sleep(0)
  expect(errors).toEqual([[fail, "throws"], [fail, "rejects"]])
})
