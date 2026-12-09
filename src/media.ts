// Content script on every site except Deezer (isolated world, top frame only): tells Encoche, the macOS notch
// app, about the page's main audio or video, and runs its commands. macOS only reports one media per app, so
// without this Encoche can't see a second tab playing in the same browser.

import {
  extensionAlive,
  seekPosition,
  type EncocheCommand,
  type TabMedia,
} from "./shared/protocol"

/** Hands the page's media to the background worker; silent once the extension was reloaded under this tab. */
function post(media: TabMedia | null) {
  if (!extensionAlive()) return
  chrome.runtime.sendMessage({ type: "encocheMedia", media }).catch(() => {})
}

/** The media that matters: the one playing, else the one furthest along. Muted autoplay clips are ignored. */
function mainMedia(): HTMLMediaElement | null {
  const hasSession = !!navigator.mediaSession?.metadata
  const candidates = [
    ...document.querySelectorAll<HTMLMediaElement>("video, audio"),
  ].filter(
    (m) =>
      (m.duration > 0 || !m.paused) &&
      (hasSession || (!m.muted && m.volume > 0))
  )
  return (
    candidates.find((m) => !m.paused) ??
    candidates.sort((a, b) => b.currentTime - a.currentTime)[0] ??
    null
  )
}

const isYouTube = /(^|\.)youtube\.com$/.test(location.hostname)

function snapshot(): TabMedia | null {
  const media = mainMedia()
  if (!media) return null
  const meta = navigator.mediaSession?.metadata
  return {
    title: meta?.title || document.title,
    artist: meta?.artist ?? "",
    album: meta?.album ?? "",
    artwork: meta?.artwork?.at(-1)?.src ?? "",
    playing: !media.paused,
    position: media.currentTime || 0,
    duration: Number.isFinite(media.duration) ? media.duration : 0,
    site: location.hostname.replace(/^www\./, ""),
    url: location.href,
    canSkip: isYouTube && !!document.querySelector(".ytp-next-button"),
  }
}

let lastKey = ""
let lastSent = 0

/** Sends on every change; while playing, a heartbeat every 15 s keeps the position in step. */
function report(force = false) {
  const media = snapshot()
  const key = JSON.stringify(
    media && { ...media, position: Math.round(media.position / 15) }
  )
  if (!force && key === lastKey && Date.now() - lastSent < 15_000) return
  lastKey = key
  lastSent = Date.now()
  post(media)
}

// Media events don't bubble: listen in the capture phase to catch every element.
for (const event of ["play", "pause", "ended", "loadedmetadata", "emptied", "seeked"])
  document.addEventListener(event, () => report(true), true)
document.addEventListener("timeupdate", () => report(), true)
addEventListener("pagehide", () => post(null))

function run(command: EncocheCommand) {
  const media = mainMedia()
  const seek = seekPosition(command)
  if (seek !== null) {
    if (media) media.currentTime = seek
    setTimeout(() => report(true), 300)
    return
  }
  switch (command) {
    case "playPause":
      if (media) void (media.paused ? media.play() : media.pause())
      break
    case "pause":
      for (const m of document.querySelectorAll<HTMLMediaElement>("video, audio"))
        if (!m.paused) m.pause()
      break
    case "next":
      document.querySelector<HTMLElement>(".ytp-next-button")?.click()
      break
    case "previous":
      if (media && media.currentTime > 3) media.currentTime = 0
      else if (isYouTube) history.back()
      break
  }
  setTimeout(() => report(true), 300)
}

chrome.runtime.onMessage.addListener(
  (message: { type?: string; command?: EncocheCommand }) => {
    if (message?.type === "encocheMediaCommand" && message.command)
      run(message.command)
    else if (message?.type === "encocheMediaReport") report(true)
  }
)

report(true)
