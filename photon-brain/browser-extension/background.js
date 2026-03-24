// photon-brain background service worker
// Handles context menu items and message passing from popup/content scripts.

const WEBHOOK_BASE = 'http://localhost:7842'

async function getSecret() {
  const { secret } = await chrome.storage.local.get('secret')
  return secret ?? ''
}

async function capture(text, tags = []) {
  const secret = await getSecret()
  const headers = { 'Content-Type': 'application/json' }
  if (secret) headers['X-Photon-Secret'] = secret

  const res = await fetch(`${WEBHOOK_BASE}/capture`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ text, tags }),
  })
  return res.ok
}

// ── Context menus ─────────────────────────────────────────────────────────────

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: 'photon-save-selection',
    title: 'Save selection to photon-brain',
    contexts: ['selection'],
  })

  chrome.contextMenus.create({
    id: 'photon-save-page',
    title: 'Save this page to photon-brain',
    contexts: ['page', 'link'],
  })
})

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === 'photon-save-selection' && info.selectionText) {
    const text = `"${info.selectionText.trim()}" — ${tab?.url ?? ''}`
    const ok = await capture(text, ['browser', 'selection'])
    if (tab?.id) {
      chrome.tabs.sendMessage(tab.id, { type: 'photon-toast', ok, text: 'Selection saved!' })
    }
  }

  if (info.menuItemId === 'photon-save-page') {
    const url = info.linkUrl ?? tab?.url ?? ''
    const title = tab?.title ?? url
    const text = `${title}\n${url}`
    const ok = await capture(text, ['browser', 'page'])
    if (tab?.id) {
      chrome.tabs.sendMessage(tab.id, { type: 'photon-toast', ok, text: 'Page saved!' })
    }
  }
})

// ── Message handler (from popup) ──────────────────────────────────────────────

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type === 'capture') {
    capture(msg.text, msg.tags ?? [])
      .then(ok => sendResponse({ ok }))
      .catch(() => sendResponse({ ok: false }))
    return true  // async
  }
})
