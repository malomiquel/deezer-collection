// Service worker: relays what's playing to Encoche, the macOS notch app, and hands back its commands
// (play/pause, next, previous, add to collection). Encoche listens on localhost only; when it isn't
// running, the request fails at once and we wait a few seconds before trying again.
//
// Commands come through a long request that Encoche answers the moment one is queued, so a click in the
// notch reaches the player at once instead of waiting for the next state update.

const ENCOCHE_URL = "http://127.0.0.1:48421/deezer"
const RETRY_MS = 5000

let pausedUntil = 0
/** The Deezer tab that last reported its state: it receives the commands. */
let deezerTab: number | undefined
let polling = false

async function pollCommands() {
  if (polling) return
  polling = true
  try {
    while (deezerTab !== undefined) {
      const res = await fetch(`${ENCOCHE_URL}/commands`)
      const json = (await res.json()) as { commands?: unknown }
      const commands = Array.isArray(json.commands) ? json.commands : []
      for (const command of commands)
        await chrome.tabs
          .sendMessage(deezerTab, { type: "encocheCommand", command })
          .catch(() => {
            deezerTab = undefined
          })
    }
  } catch {
    pausedUntil = Date.now() + RETRY_MS
  } finally {
    polling = false
  }
}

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
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(message.state ?? null),
    })
      .then((res) => res.json() as Promise<{ commands?: unknown }>)
      .then((json) => {
        sendResponse({
          commands: Array.isArray(json.commands) ? json.commands : [],
        })
        void pollCommands()
      })
      .catch(() => {
        pausedUntil = Date.now() + RETRY_MS
        sendResponse({ commands: [] })
      })
    return true // the response comes asynchronously
  }
)
