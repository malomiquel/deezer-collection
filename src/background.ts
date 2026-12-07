// Service worker: relays what's playing to Encoche, the macOS notch app, and hands back its commands
// (play/pause, next, previous, add to collection). Encoche listens on localhost only; when it isn't
// running, the request fails at once and we wait a few seconds before trying again.

const ENCOCHE_URL = "http://127.0.0.1:48421/deezer"
const RETRY_MS = 5000

let pausedUntil = 0

chrome.runtime.onMessage.addListener(
  (message: { type?: string; state?: unknown }, _sender, sendResponse) => {
    if (message?.type !== "encoche") return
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
      .then((json) =>
        sendResponse({
          commands: Array.isArray(json.commands) ? json.commands : [],
        })
      )
      .catch(() => {
        pausedUntil = Date.now() + RETRY_MS
        sendResponse({ commands: [] })
      })
    return true // the response comes asynchronously
  }
)
