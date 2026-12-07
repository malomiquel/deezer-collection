// Messages between the bridge (isolated world, has chrome.*) and the main script (Deezer's page world, has the
// player and the session). They travel over window.postMessage, tagged so other page messages are ignored.

import type { Settings, Status } from "./settings"

const TAG = "deezer-collection"

/** Messages already resolved for the browser's language; "$1", "$2"… mark substitutions. */
export type Messages = Record<string, string>

/** Commands from Encoche, the macOS notch app (see background.ts). */
/**
 * "pause" only pauses (never resumes): Encoche sends it to keep a single media playing.
 * "seek:<seconds>" moves playback, from a click on the notch's progress bar.
 */
export type EncocheCommand =
  | "playPause"
  | "pause"
  | "next"
  | "previous"
  | "addToCollection"
  | `seek:${number}`

/** What's playing, as sent to Encoche. Times in seconds. */
/** The main audio or video of a non-Deezer tab, sent to Encoche by the media content script. */
export type TabMedia = {
  title: string
  artist: string
  album: string
  artwork: string
  playing: boolean
  position: number
  duration: number
  /** Host name without "www.", e.g. "youtube.com". */
  site: string
  /** The page's address: Encoche downloads the video from it. */
  url: string
  /** The page has next/previous (YouTube's player). */
  canSkip: boolean
}

export type NowPlaying = {
  playing: boolean
  title: string
  artist: string
  album: string
  duration: number
  position: number
  artwork: string
  /**
   * The collection button's state and label, null until settings have loaded. `name` is the playlist
   * concerned (where the song already is, or where it would go) so Encoche can word it in its own language.
   */
  collection: { state: string; label: string; name: string } | null
  /** Player hooks found on the page, sent once per page load to check Deezer hasn't changed them. */
  player?: { controls: string[]; buttons: string[] }
}

export type ToMain =
  | { type: "config"; settings: Settings; messages: Messages }
  | { type: "settings"; settings: Settings }
  | { type: "refresh" }
  | { type: "command"; command: EncocheCommand }

export type ToBridge =
  | { type: "hello" }
  | { type: "status"; status: Status }
  | { type: "nowPlaying"; state: NowPlaying | null }

type Envelope<T> = { tag: typeof TAG; to: "main" | "bridge"; message: T }

export function send(to: "main", message: ToMain): void
export function send(to: "bridge", message: ToBridge): void
export function send(to: "main" | "bridge", message: ToMain | ToBridge) {
  window.postMessage(
    { tag: TAG, to, message } satisfies Envelope<unknown>,
    location.origin
  )
}

export function listen(to: "main", handler: (message: ToMain) => void): void
export function listen(to: "bridge", handler: (message: ToBridge) => void): void
export function listen(
  to: "main" | "bridge",
  handler: (message: never) => void
) {
  window.addEventListener("message", (event: MessageEvent) => {
    // Only this window's own messages: frames and other origins can't talk to us.
    if (event.source !== window || event.origin !== location.origin) return
    const data = event.data as Partial<Envelope<never>> | null
    if (data?.tag !== TAG || data.to !== to || !data.message) return
    handler(data.message)
  })
}

/**
 * False once the extension was reloaded or updated: the content scripts of open tabs keep running but every
 * chrome.* call throws "Extension context invalidated" until the tab is reloaded.
 */
export function extensionAlive(): boolean {
  try {
    return !!chrome.runtime?.id
  } catch {
    return false
  }
}

/** The position in a "seek:<seconds>" command, else null. */
export function seekPosition(command: string): number | null {
  const match = /^seek:(\d+(?:\.\d+)?)$/.exec(command)
  return match ? Number(match[1]) : null
}
