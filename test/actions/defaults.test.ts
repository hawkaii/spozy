import { expect, test } from "bun:test"
import { parseSequence } from "../../src/actions/keys"
import { filterActions } from "../../src/actions/fuzzy"
import { recorder, setup } from "./helpers"

function loaded() {
  const env = setup()
  const { calls, actions } = recorder()
  for (const action of actions) env.registry.add(action)
  return { ...env, calls, actions }
}

test("ids are unique, keys parse, nothing conflicts", () => {
  const { registry, actions } = loaded()
  expect(new Set(actions.map((a) => a.id)).size).toBe(actions.length)
  for (const key of actions.flatMap((a) => a.keys)) expect(parseSequence(key, "space")).toBeDefined()
  expect(registry.conflicts()).toEqual([])
  expect(registry.invalid()).toEqual([])
})

test("no key is both complete and a prefix among the defaults", () => {
  const { actions } = loaded()
  const sequences = actions.flatMap((a) => a.keys.map((k) => parseSequence(k, "space")!.join(" ")))
  for (const a of sequences) expect(sequences.some((b) => b.startsWith(`${a} `))).toBe(false)
})

test("keys reach the right handlers", () => {
  const { registry, calls } = loaded()
  const scopes = ["global", "list", "song"] as const
  for (const key of ["enter", "a", "A", "g", "g", "G", "ctrl-d", "h", "N", "shift-tab"]) registry.handle(key, scopes)
  for (const key of ["space", "H", "space", "a", "space", "A", "space", "3", "space", "Z"]) registry.handle(key, scopes)
  expect(calls).toEqual([
    "play", "queue", "addToPlaylist", "listEdge:top", "listEdge:bottom", "listHalfPage:1", "seek:-1",
    "previous", "paneCycle:-1", "paneResize:left", "queuePlaying", "addPlayingToPlaylist", "view:3", "zen",
  ])
})

test("fuzzy filter ranks titles", () => {
  const { actions } = loaded()
  const ids = (query: string) => filterActions(actions, query).map((a) => a.id)
  expect(ids("")).toHaveLength(actions.length)
  expect(ids("shuf")[0]).toBe("player.shuffle")
  expect(ids("vol up")[0]).toBe("player.volumeUp")
  expect(ids("atq")[0]).toBe("song.queue")
  expect(ids("zzzz")).toEqual([])
})
