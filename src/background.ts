// Service worker: relays what's playing to Encoche, the macOS notch app, and hands back its commands
// (play/pause, next, previous, add to collection). Encoche listens on localhost only; when it isn't
// running, the request fails at once and we wait a few seconds before trying again.
//
// Commands come through a long request that Encoche answers the moment one is queued, so a click in the
// notch reaches the player at once instead of waiting for the next state update.

const ENCOCHE_URL = "http://127.0.0.1:48421/deezer"
const RETRY_MS = 5000
/** Dia and Chrome send no Origin header on a GET: this one tells Encoche the request is ours. */
const HEADERS = { "Content-Type": "application/json", "X-Encoche": "1" }

let pausedUntil = 0
/** The Deezer tab that last reported its state: it receives the commands. */
let deezerTab: number | undefined
let polling = false

/** Media of the other tabs (not Deezer), by tab id; Encoche shows them so you can switch between them. */
const mediaTabs = new Map<number, unknown>()
let tabsTimer: ReturnType<typeof setTimeout> | undefined

/** The whole list, a moment after the last change (several events often come together). */
function postTabs() {
  clearTimeout(tabsTimer)
  tabsTimer = setTimeout(() => {
    // Encoche was unreachable a moment ago: send the list once the pause is over rather than dropping it.
    if (Date.now() < pausedUntil) return void setTimeout(postTabs, pausedUntil - Date.now())
    const tabs = [...mediaTabs].map(([id, media]) => ({ id, ...(media as object) }))
    fetch(`${ENCOCHE_URL}/tabs`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({ tabs }),
    })
      .then(() => void pollCommands())
      .catch(() => {
        pausedUntil = Date.now() + RETRY_MS
      })
  }, 150)
}

/** "tab:<id>:<command>" goes to that tab's media script; anything else to the Deezer tab. */
async function deliver(command: string) {
  const match = /^tab:(\d+):(.+)$/.exec(command)
  if (match) {
    const tab = Number(match[1])
    await chrome.tabs
      .sendMessage(tab, { type: "encocheMediaCommand", command: match[2] })
      .catch(() => {
        mediaTabs.delete(tab)
        postTabs()
      })
    return
  }
  const tab = await findDeezerTab()
  if (tab === undefined) return
  await chrome.tabs
    .sendMessage(tab, { type: "encocheCommand", command })
    .catch(() => {
      deezerTab = undefined
    })
}

/**
 * The worker forgets the Deezer tab whenever the browser stops it (idle, extension reloaded), and a paused
 * Deezer tab in the background may not report for a minute: look it up instead of dropping the command.
 */
async function findDeezerTab() {
  if (deezerTab !== undefined) return deezerTab
  const [tab] = await chrome.tabs.query({ url: "https://www.deezer.com/*" })
  deezerTab = tab?.id
  return deezerTab
}

async function pollCommands() {
  if (polling) return
  polling = true
  try {
    // (Re)connected: Encoche may have just started, or this worker just woke up with an empty list. Send
    // what we know, then have every tab report again, so a paused video shows (and downloads) without a replay.
    await fetch(`${ENCOCHE_URL}/tabs`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({ tabs: [...mediaTabs].map(([id, media]) => ({ id, ...(media as object) })) }),
    })
    void askTabsToReport()
    // Always listening while Encoche runs: a paused Deezer tab in the background may stay silent for a
    // minute, and a click in the notch must still reach it at once. The pending request keeps the worker alive.
    for (;;) {
      const res = await fetch(`${ENCOCHE_URL}/commands`, { headers: HEADERS })
      const json = (await res.json()) as { commands?: unknown }
      const commands = Array.isArray(json.commands) ? json.commands : []
      for (const command of commands)
        if (typeof command === "string") await deliver(command)
    }
  } catch {
    pausedUntil = Date.now() + RETRY_MS
  } finally {
    polling = false
  }
  // Encoche closed or restarting: try again a little later.
  setTimeout(() => void pollCommands(), RETRY_MS)
}

/** Every tab's media script sends its state again (tabs without one simply don't answer). */
async function askTabsToReport() {
  const tabs = await chrome.tabs.query({ url: ["http://*/*", "https://*/*"] })
  for (const tab of tabs)
    if (tab.id !== undefined)
      chrome.tabs.sendMessage(tab.id, { type: "encocheMediaReport" }).catch(() => {})
}

void pollCommands()

chrome.runtime.onMessage.addListener(
  (message: { type?: string; media?: unknown }, sender) => {
    if (message?.type !== "encocheMedia" || sender.tab?.id === undefined) return
    if (sender.frameId !== 0) return
    if (message.media) mediaTabs.set(sender.tab.id, message.media)
    else if (!mediaTabs.delete(sender.tab.id)) return
    postTabs()
  }
)

chrome.tabs.onRemoved.addListener((tab) => {
  if (mediaTabs.delete(tab)) postTabs()
})

chrome.runtime.onMessage.addListener(
  (message: { type?: string; state?: unknown }, sender, sendResponse) => {
    if (message?.type !== "encoche") return
    if (sender.tab?.id !== undefined) deezerTab = sender.tab.id
    if (Date.now() < pausedUntil) {
      sendResponse({ commands: [] })
      return
    }
    fetch(ENCOCHE_URL, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify(message.state ?? null),
    })
      .then((res) => res.json() as Promise<{ commands?: unknown }>)
      .then((json) => {
        // Encoche hands back every queued command here: those for other tabs go to their tab, not to Deezer.
        const commands = (Array.isArray(json.commands) ? json.commands : []).filter(
          (c): c is string => typeof c === "string"
        )
        for (const command of commands)
          if (command.startsWith("tab:")) void deliver(command)
        sendResponse({ commands: commands.filter((c) => !c.startsWith("tab:")) })
        void pollCommands()
      })
      .catch(() => {
        pausedUntil = Date.now() + RETRY_MS
        sendResponse({ commands: [] })
      })
    return true // the response comes asynchronously
  }
)
