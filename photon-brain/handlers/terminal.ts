import type { IMessageSDK } from '@photon-ai/imessage-kit'
import {
  getSession, getOrCreateMain, openSession, closeSession, listSessions,
  saveShortcut, getShortcut, enableSessionMode, disableSessionMode,
  isSessionModeActive,
} from '../terminal/session-manager.ts'
import { runCommand, formatOutput } from '../terminal/executor.ts'

// ─── Destructive command confirmation ─────────────────────────────────────────

interface PendingConfirm {
  command: string
  sessionName: string
  timer: Timer
}

const pendingConfirmations = new Map<string, PendingConfirm>()

const DESTRUCTIVE_PATTERNS = [
  /rm\s+-[a-z]*r[a-z]*f/i,   // rm -rf, rm -fr, rm -rf etc.
  /rm\s+-[a-z]*f[a-z]*r/i,
  /\bDROP\s+TABLE\b/i,
  /\bDELETE\s+FROM\b/i,
  /\bformat\s+[A-Z]:/i,
  /\bmkfs\b/,
  /\bdd\s+if=/,
]

function isDestructive(cmd: string): boolean {
  return DESTRUCTIVE_PATTERNS.some(p => p.test(cmd))
}

// ─── AppleScript group rename ─────────────────────────────────────────────────
// Optional: set GROUP_CHAT_ID in .env to change the iMessage group title
// when terminal mode activates. Leave unset for self-chat (no group name).

async function setGroupName(name: string): Promise<void> {
  const chatId = process.env.GROUP_CHAT_ID
  if (!chatId) return
  try {
    await Bun.$`osascript -e ${`tell application "Messages"\nset name of chat id "${chatId}" to "${name}"\nend tell`}`.quiet().nothrow()
  } catch { /* non-fatal — group rename is cosmetic */ }
}

// ─── Banner ───────────────────────────────────────────────────────────────────

function makeBanner(sessionName: string, cwd: string): string {
  const home = process.env.HOME ?? ''
  const displayDir = cwd.startsWith(home) ? '~' + cwd.slice(home.length) : cwd
  const row1 = `  🖥  TERMINAL ACTIVE`
  const row2 = `  session: ${sessionName}`
  const row3 = `  dir: ${displayDir}`
  const width = Math.max(row1.length, row2.length, row3.length) + 2
  const pad = (s: string) => s + ' '.repeat(width - s.length)
  return [
    '╔' + '═'.repeat(width) + '╗',
    '║' + pad(row1) + '║',
    '║' + pad(row2) + '║',
    '║' + pad(row3) + '║',
    '╚' + '═'.repeat(width) + '╝',
  ].join('\n')
}

// ─── Last command tracker (for $save) ─────────────────────────────────────────

const lastCommand = new Map<string, string>() // sessionName → last command

// ─── Main handler ─────────────────────────────────────────────────────────────

/**
 * Entry point for all $ prefixed messages.
 * text: the full message text including the leading $
 */
export async function handleTerminal(text: string, sdk: IMessageSDK, sender: string): Promise<void> {
  const afterDollar = text.slice(1)        // e.g. " pwd" or "server ls" or "terminal on"
  const raw = afterDollar.trim()           // for keyword matching

  // ── Pending confirmation check ─────────────────────────────────────────────
  // If there's a pending confirmation for this sender, the next message IS the response
  // But we only get here if the message starts with $, so confirmations are handled in agent.ts
  // (see checkPendingConfirmation below)

  // ── $terminal <subcommand> ──────────────────────────────────────────────────
  if (raw.startsWith('terminal ') || raw === 'terminal') {
    const sub = raw.slice('terminal'.length).trim()

    if (sub.startsWith('open ')) {
      const name = sub.slice(5).trim()
      if (!name) return sdk.send(sender, 'Usage: $terminal open <name>')
      const session = openSession(name)
      await setGroupName(`🖥 TERMINAL — ${name}`)
      await sdk.send(sender, makeBanner(session.name, session.cwd))
      return
    }

    if (sub.startsWith('close ')) {
      const name = sub.slice(6).trim()
      if (name === 'main') return sdk.send(sender, "Can't close the main session.")
      const ok = closeSession(name)
      await sdk.send(sender, ok ? `Session "${name}" closed.` : `No session named "${name}".`)
      return
    }

    if (sub === 'on') {
      enableSessionMode()
      const session = getOrCreateMain()
      await setGroupName('🖥 TERMINAL — main')
      await sdk.send(sender, makeBanner('main', session.cwd))
      await sdk.send(sender, 'Session mode ON. Everything you send runs as a command. Text $terminal off to exit.')
      return
    }

    if (sub === 'off') {
      disableSessionMode()
      await setGroupName('photon-brain')   // restore original group name
      await sdk.send(sender, '🧠 Back to brain mode.')
      return
    }

    if (!sub) {
      await sdk.send(sender, [
        'Terminal commands:',
        '  $terminal open <name>  — new session',
        '  $terminal close <name> — destroy session',
        '  $terminal on           — session mode (no $ needed)',
        '  $terminal off          — exit session mode',
        '  $terminals             — list sessions',
        '  $ <command>            — run in main',
        '  $<name> <command>      — run in named session',
      ].join('\n'))
      return
    }
  }

  // ── $terminals ─────────────────────────────────────────────────────────────
  if (raw === 'terminals') {
    const all = listSessions()
    const home = process.env.HOME ?? ''
    const lines = all.map(s => {
      const dir = s.cwd.startsWith(home) ? '~' + s.cwd.slice(home.length) : s.cwd
      const bg = s.backgroundProcess ? ` [bg:${s.backgroundProcess.pid}]` : ''
      return `  ${s.name.padEnd(12)} ${dir}${bg}`
    })
    await sdk.send(sender, `Active sessions:\n${lines.join('\n')}`)
    return
  }

  // ── $save <name> ───────────────────────────────────────────────────────────
  if (raw.startsWith('save ')) {
    const name = raw.slice(5).trim()
    const last = lastCommand.get('main')
    if (!last) return sdk.send(sender, 'No command to save yet.')
    saveShortcut(name, last)
    await sdk.send(sender, `Saved "${last}" as $run ${name}`)
    return
  }

  // ── $run <name> ────────────────────────────────────────────────────────────
  if (raw.startsWith('run ')) {
    const name = raw.slice(4).trim()
    const cmd = getShortcut(name)
    if (!cmd) return sdk.send(sender, `No shortcut named "${name}".`)
    await executeInSession('main', cmd, sdk, sender)
    return
  }

  // ── $ <command> — main session (dollar + space, or bare dollar) ────────────
  // "$ pwd" → afterDollar=" pwd" (starts with space) → main session
  if (afterDollar === '' || afterDollar.startsWith(' ')) {
    await executeInSession('main', raw || 'pwd', sdk, sender)
    return
  }

  // ── $<name> <command> or $<name> status/stop ───────────────────────────────
  // Parse: first word before space is session name, rest is command
  const spaceIdx = raw.indexOf(' ')
  if (spaceIdx === -1) {
    // Could be: $main (list session info) or $main status/stop
    const maybeSession = raw
    const session = getSession(maybeSession)
    if (!session) {
      await sdk.send(sender, `No session named "${maybeSession}". Use $terminals to see all sessions.`)
      return
    }
    // No command given — show session info
    const home = process.env.HOME ?? ''
    const dir = session.cwd.startsWith(home) ? '~' + session.cwd.slice(home.length) : session.cwd
    await sdk.send(sender, `Session: ${session.name}\nDir: ${dir}${session.backgroundProcess ? `\nBG process: PID ${session.backgroundProcess.pid}` : ''}`)
    return
  }

  const sessionName = raw.slice(0, spaceIdx)
  const command = raw.slice(spaceIdx + 1).trim()

  // Check if it's really a session name — otherwise treat whole thing as main command
  const targetSession = getSession(sessionName)
  if (!targetSession) {
    // "$git status" where "git" isn't a session — run in main
    await executeInSession('main', raw, sdk, sender)
    return
  }

  await executeInSession(sessionName, command, sdk, sender)
}

// ─── Execute in session ───────────────────────────────────────────────────────

async function executeInSession(
  sessionName: string,
  command: string,
  sdk: IMessageSDK,
  sender: string
): Promise<void> {
  const session = getSession(sessionName) ?? getOrCreateMain()

  if (!command) {
    await sdk.send(sender, `Usage: $${sessionName} <command>`)
    return
  }

  // Destructive command guard
  if (isDestructive(command)) {
    const timer = setTimeout(async () => {
      pendingConfirmations.delete(sender)
      try { await sdk.send(sender, 'Timed out. Command cancelled.') } catch {}
    }, 30_000)

    pendingConfirmations.set(sender, { command, sessionName, timer })
    await sdk.send(sender, `⚠️ That looks destructive. Reply 'confirm' within 30 seconds to run it.\n\n${command}`)
    return
  }

  // Track last command for $save
  lastCommand.set(sessionName, command)

  try {
    const output = await runCommand(command, session)
    await sdk.send(sender, formatOutput(command, output))
  } catch (err: any) {
    await sdk.send(sender, formatOutput(command, `Error: ${err.message}`))
  }
}

// ─── Confirmation check (called from agent.ts before all other routing) ────────

/**
 * Returns true if this message was a confirmation (handled here).
 * Call this before the $ check so "confirm" works even without $ prefix.
 */
export async function checkPendingConfirmation(
  text: string,
  sdk: IMessageSDK,
  sender: string
): Promise<boolean> {
  const pending = pendingConfirmations.get(sender)
  if (!pending) return false

  clearTimeout(pending.timer)
  pendingConfirmations.delete(sender)

  if (text.trim().toLowerCase() === 'confirm') {
    const session = getSession(pending.sessionName) ?? getOrCreateMain()
    lastCommand.set(pending.sessionName, pending.command)
    try {
      const output = await runCommand(pending.command, session)
      await sdk.send(sender, formatOutput(pending.command, output))
    } catch (err: any) {
      await sdk.send(sender, formatOutput(pending.command, `Error: ${err.message}`))
    }
  } else {
    await sdk.send(sender, 'Cancelled.')
  }

  return true
}

export { isSessionModeActive }
