// photon-brain popup script

const WEBHOOK_BASE = 'http://localhost:7842'

const noteEl   = document.getElementById('note')
const tagsEl   = document.getElementById('tags')
const statusEl = document.getElementById('status')
const secretEl = document.getElementById('secret')

// ── Load saved secret ─────────────────────────────────────────────────────────

chrome.storage.local.get('secret', ({ secret }) => {
  if (secret) secretEl.value = secret
})

secretEl.addEventListener('change', () => {
  chrome.storage.local.set({ secret: secretEl.value.trim() })
})

// ── Helpers ───────────────────────────────────────────────────────────────────

function parseTags(raw) {
  return raw.split(',').map(t => t.trim()).filter(Boolean)
}

function setStatus(msg, cls = '') {
  statusEl.textContent = msg
  statusEl.className = 'status ' + cls
}

async function sendCapture(text, tags) {
  return new Promise(resolve => {
    chrome.runtime.sendMessage({ type: 'capture', text, tags }, res => {
      resolve(res?.ok ?? false)
    })
  })
}

// ── Save note button ──────────────────────────────────────────────────────────

document.getElementById('btn-save').addEventListener('click', async () => {
  const text = noteEl.value.trim()
  if (!text) { setStatus('Enter something to save', 'err'); return }

  const tags = parseTags(tagsEl.value)
  setStatus('Saving…')

  const ok = await sendCapture(text, ['browser', ...tags])
  if (ok) {
    setStatus('Saved!', 'ok')
    noteEl.value = ''
    tagsEl.value = ''
  } else {
    setStatus('Failed — is photon-brain running?', 'err')
  }
})

// ── Save current page button ──────────────────────────────────────────────────

document.getElementById('btn-page').addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  if (!tab) { setStatus('No active tab', 'err'); return }

  const text = `${tab.title ?? tab.url}\n${tab.url}`
  const tags = ['browser', 'page']

  setStatus('Saving page…')
  const ok = await sendCapture(text, tags)
  setStatus(ok ? 'Page saved!' : 'Failed — is photon-brain running?', ok ? 'ok' : 'err')
})

// ── Pre-fill from selection ───────────────────────────────────────────────────

chrome.tabs.query({ active: true, currentWindow: true }, ([tab]) => {
  if (!tab?.id) return
  chrome.scripting?.executeScript({
    target: { tabId: tab.id },
    func: () => window.getSelection()?.toString() ?? '',
  }).then(([{ result }]) => {
    if (result?.trim()) noteEl.value = result.trim()
  }).catch(() => {})
})
