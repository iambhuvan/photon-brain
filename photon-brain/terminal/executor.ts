import { join, resolve, dirname } from 'node:path'
import { existsSync } from 'node:fs'
import type { Session } from './session-manager.ts'
import { startBackground, killBackground, touchSession, persistSessions } from './session-manager.ts'

const DIVIDER = '─────────────────────────'
const TIMEOUT_MS = 30_000

// ─── Output formatting ────────────────────────────────────────────────────────

export function formatOutput(command: string, output: string): string {
  const trimmed = output.trim()
  const body = trimmed || '(no output)'

  // Truncate to 1500 chars
  let displayed = body
  let truncNote = ''
  if (displayed.length > 1500) {
    const extra = displayed.slice(1500).split('\n').length - 1
    displayed = displayed.slice(0, 1500)
    truncNote = `\n[output truncated — ${extra} more lines]`
  }

  return `⬛ $ ${command}\n${DIVIDER}\n${displayed}${truncNote}\n${DIVIDER}`
}

// ─── cd handling ──────────────────────────────────────────────────────────────

function resolveDir(target: string, cwd: string): string {
  if (!target || target === '~') return process.env.HOME ?? '/'
  if (target === '-') return cwd  // cd - stays put
  if (target.startsWith('~/')) return join(process.env.HOME ?? '/', target.slice(2))
  if (target.startsWith('/')) return target
  return resolve(cwd, target)
}

export function handleCD(args: string, session: Session): string {
  const target = args.trim()
  const newPath = resolveDir(target, session.cwd)

  if (!existsSync(newPath)) {
    return `No such directory: ${newPath}`
  }

  session.cwd = newPath
  touchSession(session.name)
  persistSessions()

  const home = process.env.HOME ?? ''
  const display = newPath.startsWith(home)
    ? '~' + newPath.slice(home.length)
    : newPath
  return `${display}`
}

// ─── Command execution ────────────────────────────────────────────────────────

export async function runCommand(command: string, session: Session): Promise<string> {
  touchSession(session.name)

  // Background process: command ends with &
  if (command.trimEnd().endsWith('&')) {
    const cmd = command.trimEnd().slice(0, -1).trim()
    const bg = startBackground(session, cmd)
    return `Started in background (PID: ${bg.pid}).\nUse $${session.name} status to check output, $${session.name} stop to kill it.`
  }

  // Built-in: cd
  const cdMatch = command.match(/^cd(?:\s+(.+))?$/)
  if (cdMatch) {
    return handleCD(cdMatch[1] ?? '', session)
  }

  // Built-in: status (show background process output)
  if (command.trim() === 'status') {
    const bg = session.backgroundProcess
    if (!bg) return 'No background process running.'
    const last20 = bg.buffer.slice(-20).join('\n')
    return `PID ${bg.pid} — ${bg.command}\nRunning since ${new Date(bg.startedAt).toLocaleTimeString()}\n${DIVIDER}\n${last20 || '(no output yet)'}`
  }

  // Built-in: stop (kill background process)
  if (command.trim() === 'stop') {
    const bg = session.backgroundProcess
    if (!bg) return 'No background process running.'
    killBackground(session)
    return `Process ${bg.pid} stopped.`
  }

  // Shell execution via bash with timeout
  const env = { ...process.env, ...session.env, TERM: 'dumb', NO_COLOR: '1' } as Record<string, string>

  const execPromise = Bun.$`bash -c ${command}`
    .cwd(session.cwd)
    .env(env)
    .quiet()
    .nothrow()

  const timeoutPromise = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error('Command timed out after 30s')), TIMEOUT_MS)
  )

  const result = await Promise.race([execPromise, timeoutPromise])

  const stdout = result.stdout.toString()
  const stderr = result.stderr.toString()
  const combined = [stdout, stderr].filter(Boolean).join('\n').trim()

  // Strip ANSI escape codes (color sequences from ls, git, etc.)
  const clean = combined.replace(/\x1b\[[0-9;]*m/g, '')

  return clean || '(no output)'
}
