/** Turn errors into words that say what to do next. */
import type { ApiErrorKind } from "../contracts"

export type Problem = { message: string; hint: string }

const LOGIN = "run bun run login"

export const kindOf = (error: unknown): ApiErrorKind | undefined =>
  (error as { kind?: ApiErrorKind } | undefined)?.kind

export function problem(error: unknown): Problem {
  const text = error instanceof Error ? error.message : String(error)
  const retryMs = (error as { retryAfterMs?: number } | undefined)?.retryAfterMs
  switch (kindOf(error)) {
    case "login":
      return { message: "Not logged in to Spotify", hint: `Log in: ${LOGIN}` }
    case "permission":
      return { message: "Spotify did not allow that", hint: `Log in again: ${LOGIN}` }
    case "rate-limit":
      return {
        message: "Spotify is limiting requests",
        hint: retryMs ? `Try again in ${Math.ceil(retryMs / 1000)}s` : "Try again in a moment",
      }
    case "network":
      return { message: "Could not reach Spotify", hint: "Check your connection and try again" }
    case "not-found":
      return { message: text, hint: "It may have been removed" }
    default:
      return { message: text, hint: "Try again" }
  }
}
