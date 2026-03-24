// photon-brain content script
// Injects a toast notification when a capture succeeds/fails.

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type !== 'photon-toast') return

  const toast = document.createElement('div')
  toast.style.cssText = [
    'position:fixed',
    'bottom:20px',
    'right:20px',
    'z-index:2147483647',
    'background:' + (msg.ok ? '#1a1a2e' : '#7f0000'),
    'color:#e0e0ff',
    'font-family:system-ui,sans-serif',
    'font-size:13px',
    'padding:10px 16px',
    'border-radius:8px',
    'box-shadow:0 4px 12px rgba(0,0,0,0.4)',
    'pointer-events:none',
    'opacity:0',
    'transition:opacity 0.2s ease',
  ].join(';')

  toast.textContent = msg.ok ? `🧠 ${msg.text}` : '⚠️ photon-brain: could not save'
  document.body.appendChild(toast)

  requestAnimationFrame(() => {
    toast.style.opacity = '1'
    setTimeout(() => {
      toast.style.opacity = '0'
      setTimeout(() => toast.remove(), 200)
    }, 2500)
  })
})
