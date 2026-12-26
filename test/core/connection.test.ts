import { afterEach, expect, test } from "bun:test"
import type { Endpoint } from "../../src/soloist"
import { fakeSoloist, setup, until } from "./fakes"

const cleanup: (() => void)[] = []
afterEach(() => cleanup.splice(0).forEach((fn) => fn()))

function server(port?: number) {
  const s = fakeSoloist(port)
  cleanup.push(() => void s.stop())
  return s
}

function tracked(options: Parameters<typeof setup>[0]) {
  const s = setup(options)
  cleanup.push(() => s.player.stop())
  return s
}

const status = (p: ReturnType<typeof setup>["player"]) => p.state.connection().status
const reason = (p: ReturnType<typeof setup>["player"]) => {
  const c = p.state.connection()
  return c.status === "unavailable" ? c.reason : undefined
}

test("asks for state and the whole queue on connect", async () => {
  const soloist = server()
  const { player, starts } = tracked({ endpoints: () => [soloist.endpoint] })
  player.start()
  await until(() => soloist.received.length === 2)
  expect(soloist.received).toEqual([
    { type: "command", command: "get_state" },
    { type: "command", command: "get_queue" },
  ] as never)
  expect(player.state.connection()).toEqual({ status: "connected", url: `ws://127.0.0.1:${soloist.endpoint.port}` })
  expect(starts).toHaveLength(0)
})

test("asks for nothing while Soloist is not paired", async () => {
  const soloist = fakeSoloist(0, false)
  cleanup.push(() => void soloist.stop())
  const { player } = tracked({ endpoints: () => [soloist.endpoint] })
  player.start()
  await until(() => status(player) === "connected" && player.state.deviceName() === "spozy")
  await Bun.sleep(30)
  expect(soloist.received).toEqual([])
  expect(player.state.lastError()).toBeUndefined()
})

test("reconnects to the same address", async () => {
  const first = server()
  const { player, advance } = tracked({ endpoints: () => [first.endpoint] })
  player.start()
  await until(() => status(player) === "connected")
  await first.stop()
  await until(() => status(player) !== "connected", "drop")
  const second = server(first.endpoint.port)
  await advance(5000)
  await until(() => second.received.length === 2, "reconnect")
  expect(status(player)).toBe("connected")
})

test("reconnects to a new port", async () => {
  const first = server()
  let current: Endpoint = first.endpoint
  const { player, advance } = tracked({ endpoints: () => [current] })
  player.start()
  await until(() => status(player) === "connected")
  await first.stop()
  await until(() => status(player) !== "connected", "drop")
  const second = server()
  current = second.endpoint
  await advance(5000)
  await until(() => second.names().includes("get_state"), "reconnect")
})

test("skips a stale endpoint", async () => {
  const dead = server()
  await dead.stop()
  const live = server()
  const { player, starts } = tracked({ endpoints: () => [dead.endpoint, live.endpoint] })
  player.start()
  await until(() => status(player) === "connected")
  expect(starts).toHaveLength(0)
})

test("starts once, restarts after 2, 10 and 30 s, then gives up but keeps trying", async () => {
  let current: Endpoint[] = []
  const { player, starts, advance } = tracked({ endpoints: () => current })
  player.start()
  await until(() => starts.length === 1)
  expect(status(player)).toBe("starting")
  await advance(5000)
  expect(starts).toHaveLength(1)

  for (const [i, delay] of [2000, 10_000, 30_000].entries()) {
    starts[i]!.exit(1)
    await advance(delay - 100)
    expect(starts).toHaveLength(i + 1)
    await advance(200)
    expect(starts).toHaveLength(i + 2)
  }
  starts[3]!.exit(1)
  await advance(60_000)
  expect(starts).toHaveLength(4)
  expect(reason(player)).toContain("after 3 restarts")

  const soloist = server()
  current = [soloist.endpoint]
  await advance(5000)
  await until(() => status(player) === "connected")
})

test("does not restart an expired build", async () => {
  const { player, starts, advance } = tracked({ endpoints: () => [] })
  player.start()
  await until(() => starts.length === 1)
  starts[0]!.exit(10)
  await advance(60_000)
  expect(starts).toHaveLength(1)
  expect(reason(player)).toContain("expired")
})

test("names what is missing", async () => {
  const { player, advance } = tracked({
    endpoints: () => [],
    start: () => ({ missing: "no Soloist API key" }),
  })
  player.start()
  await until(() => status(player) === "unavailable")
  await advance(10_000)
  expect(reason(player)).toBe("no Soloist API key")
})

test("reports a process that never opens its socket", async () => {
  const { player, advance } = tracked({ endpoints: () => [] })
  player.start()
  await advance(40_000)
  expect(reason(player)).toContain("not reachable")
})

test("starts Soloist when one it did not start goes away", async () => {
  const soloist = server()
  const { player, starts, advance } = tracked({ endpoints: () => [soloist.endpoint] })
  player.start()
  await until(() => status(player) === "connected")
  await soloist.stop()
  await until(() => status(player) !== "connected")
  await advance(1000)
  await until(() => starts.length === 1)
})

test("stop ends reconnecting", async () => {
  const soloist = server()
  const { player, starts, advance } = tracked({ endpoints: () => [soloist.endpoint] })
  player.start()
  await until(() => status(player) === "connected")
  player.stop()
  await advance(60_000)
  expect(soloist.received.length).toBeLessThanOrEqual(2)
  expect(starts).toHaveLength(0)
  expect(await player.addToQueue("spotify:track:a")).toBe(false)
})
