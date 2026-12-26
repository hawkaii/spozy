/** Invented synced lyrics for the first song of the demo library. */
import type { Lyrics, Media } from "../contracts"

const LINES = [
  "I folded up a satellite",
  "from last week's train receipts",
  "and let it circle round the lamp",
  "above the kitchen seats",
  "",
  "Paper satellites, paper satellites",
  "nothing up there is heavy",
  "they spin until the kettle boils",
  "and land when I am ready",
  "",
  "The dog believes it is a moth",
  "the cat believes in nothing",
  "I send a message to the roof",
  "and hear the ceiling humming",
  "",
  "Paper satellites, paper satellites",
  "come down when it is morning",
]

export async function getLyrics(media: Media, signal?: AbortSignal): Promise<Lyrics | undefined> {
  if (signal?.aborted || media.uri !== "spotify:track:t000") return undefined
  return { synced: LINES.map((text, i) => ({ atMs: 3000 + i * 3500, text })), plain: LINES.join("\n") }
}
