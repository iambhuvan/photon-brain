import { MessageScheduler, type IMessageSDK } from '@photon-ai/imessage-kit'
import { join } from 'node:path'
import {
  getAllNotes, getNotesByTag, saveNote, archiveNotes,
  getStaleRelationships, getCrossPersonTopics, hasPatternFiredThisWeek, markPatternFired,
  getOverdueActionItems, getPersonByName, getWeeklyStats, getTopicVelocity,
} from './memory/store.ts'
import { synthesizeNotesIntoMaster, summarizePerson, generateWeeklyBriefing } from './claude.ts'
import { getDueReviews } from './memory/spaced-repetition.ts'
import { handleDigest } from './handlers/digest.ts'
import { getTodayEvents } from './people/calendar.ts'

// ─── State path ───────────────────────────────────────────────────────────────

const STATE_PATH = join(import.meta.dir, 'scheduler-state.json')

let scheduler: MessageScheduler | null = null

// ─── Helper: next occurrence of hour:minute ───────────────────────────────────

export function nextOccurrenceOf(hour: number, minute: number): Date {
  const now = new Date()
  const candidate = new Date(now)
  candidate.setHours(hour, minute, 0, 0)
  if (candidate <= now) candidate.setDate(candidate.getDate() + 1)
  return candidate
}

function nextSunday(hour: number): Date {
  const now = new Date()
  const d = new Date(now)
  const daysUntilSunday = (7 - d.getDay()) % 7 || 7
  d.setDate(d.getDate() + daysUntilSunday)
  d.setHours(hour, 0, 0, 0)
  return d
}

// ─── Smart compression (4.4) ──────────────────────────────────────────────────

async function runCompressionCheck(sdk: IMessageSDK, myNumber: string): Promise<void> {
  const all = getAllNotes()

  // Count notes per tag
  const tagCount = new Map<string, number>()
  for (const note of all) {
    for (const tag of note.tags) {
      tagCount.set(tag, (tagCount.get(tag) ?? 0) + 1)
    }
  }

  for (const [tag, count] of tagCount) {
    if (count < 30) continue

    const tagNotes = getNotesByTag(tag, 50)
    if (tagNotes.length < 30) continue

    console.log(`[Scheduler] Compressing ${tagNotes.length} notes on #${tag}…`)

    try {
      const masterText = await synthesizeNotesIntoMaster(tag, tagNotes)

      // Save synthesis note
      const masterId = crypto.randomUUID()
      await saveNote({
        id: masterId,
        text: masterText,
        tags: [tag, 'synthesis'],
        source: 'tool',
        createdAt: new Date().toISOString(),
      })

      // Archive originals
      archiveNotes(tagNotes.map(n => n.id))

      await sdk.send(
        myNumber,
        `You have ${tagNotes.length} notes on #${tag} — I've compressed them into one master note. Ask "what do I know about ${tag}" to see the synthesis.`
      )
    } catch (err) {
      console.error(`[Scheduler] Compression failed for #${tag}:`, err)
    }
  }
}

// ─── Stale relationships (5.1) ────────────────────────────────────────────────

async function runStaleRelationshipCheck(sdk: IMessageSDK, myNumber: string): Promise<void> {
  const stale = getStaleRelationships(42, 3, 3)
  if (stale.length === 0) return

  const lines = stale.map(p => {
    const weeksAgo = Math.round(
      (Date.now() - new Date(p.lastNotedAt).getTime()) / (7 * 24 * 60 * 60 * 1000)
    )
    return `• You haven't mentioned ${p.displayName} in ${weeksAgo} weeks — you used to connect regularly`
  })

  await sdk.send(myNumber, `People worth reconnecting with:\n${lines.join('\n')}`)
}

// ─── Cross-person pattern detection (5.2) ────────────────────────────────────

async function runCrossPersonPatternCheck(sdk: IMessageSDK, myNumber: string): Promise<void> {
  const patterns = getCrossPersonTopics(7, 3)

  for (const { topic, people, count } of patterns) {
    if (hasPatternFiredThisWeek(topic)) continue

    // Resolve display names
    const names = people
      .map(key => {
        const person = getPersonByName(key.replace(/_/g, ' '))
        return person?.displayName ?? key
      })
      .slice(0, 5)

    const nameList = names.length <= 2
      ? names.join(' and ')
      : `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]}`

    await sdk.send(
      myNumber,
      `${count} people in your network mentioned "${topic}" this week: ${nameList}. Something going on in that space?`
    )

    markPatternFired(topic)
    break // one pattern alert per run
  }
}

// ─── Pre-meeting briefings (5.4) ─────────────────────────────────────────────

async function schedulePreMeetingBriefings(sdk: IMessageSDK, myNumber: string): Promise<void> {
  const events = await getTodayEvents(4) // next 4 hours

  for (const event of events) {
    // Find the first attendee we have notes on
    for (const attendeeName of event.attendees) {
      const entry = await getPersonByName(attendeeName)
      if (!entry || entry.notes.length === 0) continue

      // Schedule a message 30 minutes before the event
      const briefingTime = new Date(event.start.getTime() - 30 * 60 * 1000)
      if (briefingTime <= new Date()) continue // already past

      const summary = await summarizePerson(entry)
      const timeStr = event.start.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })

      // Send immediately if briefing time is very soon (<2 min), otherwise schedule
      const msUntil = briefingTime.getTime() - Date.now()
      const message = `📅 Meeting with ${entry.displayName} at ${timeStr}.\n\nHere's what you know:\n${summary}`

      if (msUntil <= 2 * 60 * 1000) {
        await sdk.send(myNumber, message)
      } else {
        setTimeout(async () => {
          try { await sdk.send(myNumber, message) } catch {}
        }, msUntil)
      }

      break // one briefing per event
    }
  }
}

// ─── Weekly briefing narrative (6.2) ─────────────────────────────────────────

async function runWeeklyBriefing(sdk: IMessageSDK, myNumber: string): Promise<void> {
  const stats = getWeeklyStats(7)
  const overdue = getOverdueActionItems()
  const reviews = getDueReviews(2)
  const stale = getStaleRelationships(42, 3, 3)

  const contextParts: string[] = [
    `Notes this week: ${stats.noteCount}`,
    stats.topTags.length > 0 ? `Top topics: ${stats.topTags.join(', ')}` : '',
    stats.peopleNoted.length > 0 ? `People noted: ${stats.peopleNoted.join(', ')}` : '',
    overdue.length > 0 ? `Open action items: ${overdue.map(a => a.text).join('; ')}` : 'No overdue action items',
    reviews.length > 0 ? `Due for review: ${reviews.map(r => r.text.slice(0, 80)).join(' | ')}` : '',
    stale.length > 0 ? `Stale relationships: ${stale.map(p => p.displayName).join(', ')}` : '',
  ].filter(Boolean)

  if (stats.noteCount === 0 && overdue.length === 0) return

  try {
    const briefing = await generateWeeklyBriefing(contextParts.join('\n'))
    await sdk.send(myNumber, `📋 Weekly brain summary:\n\n${briefing}`)
  } catch (err) {
    console.error('[Scheduler] Weekly briefing failed:', err)
  }
}

// ─── Topic velocity (6.4) ────────────────────────────────────────────────────

async function runTopicVelocity(sdk: IMessageSDK, myNumber: string): Promise<void> {
  const { rising, dropped } = getTopicVelocity()
  if (rising.length === 0 && dropped.length === 0) return

  const lines: string[] = ['📈 Topic velocity this month:']
  if (rising.length > 0) {
    lines.push(`Up: ${rising.map(r => `${r.tag} (${r.ratio}x)`).join(', ')}`)
  }
  if (dropped.length > 0) {
    lines.push(`Down: ${dropped.map(d => `${d.tag} (was ${d.prevCount} notes, now 0)`).join(', ')}`)
  }

  await sdk.send(myNumber, lines.join('\n'))
}

function nextFirstOfMonth(): Date {
  const now = new Date()
  const next = new Date(now.getFullYear(), now.getMonth() + 1, 1, 9, 0, 0, 0)
  return next
}

// ─── Init ─────────────────────────────────────────────────────────────────────

export async function initScheduler(sdk: IMessageSDK): Promise<void> {
  const myNumber = process.env.MY_PHONE_NUMBER!

  scheduler = new MessageScheduler(
    sdk,
    { checkInterval: 1000 },
    {
      onSent: async (msg) => {
        const tag = msg.content

        if (tag === 'DAILY_DIGEST') {
          try { await handleDigest(sdk, myNumber) }
          catch (err) { console.error('[Scheduler] Daily digest failed:', err) }

        } else if (tag === 'CALENDAR_CHECK') {
          try { await schedulePreMeetingBriefings(sdk, myNumber) }
          catch (err) { console.error('[Scheduler] Calendar check failed:', err) }

        } else if (tag === 'CROSS_PERSON_CHECK') {
          try { await runCrossPersonPatternCheck(sdk, myNumber) }
          catch (err) { console.error('[Scheduler] Cross-person check failed:', err) }

        } else if (tag === 'WEEKLY_JOBS') {
          try {
            await runWeeklyBriefing(sdk, myNumber)
            await runStaleRelationshipCheck(sdk, myNumber)
            await runCompressionCheck(sdk, myNumber)
          } catch (err) { console.error('[Scheduler] Weekly jobs failed:', err) }

        } else if (tag === 'MONTHLY_VELOCITY') {
          try { await runTopicVelocity(sdk, myNumber) }
          catch (err) { console.error('[Scheduler] Topic velocity failed:', err) }
        }
      },
      onError: (msg, err) => {
        console.error(`[Scheduler] Failed to send ${msg.id}:`, err.message)
      },
    }
  )

  // Restore state
  const stateFile = Bun.file(STATE_PATH)
  if (await stateFile.exists()) {
    try {
      const state = await stateFile.json()
      const { imported, skipped } = scheduler.import(state)
      console.log(`[Scheduler] Restored — ${imported} imported, ${skipped} skipped`)
    } catch (err) {
      console.warn('[Scheduler] Could not restore state:', err)
    }
  }

  // 7am — calendar check: scan today's events and schedule pre-meeting briefings
  scheduler.scheduleRecurring({
    to: myNumber,
    content: 'CALENDAR_CHECK',
    startAt: nextOccurrenceOf(7, 0),
    interval: 'daily',
  })

  // 8am — full daily digest (notes + action items + reviews + decision follow-ups)
  scheduler.scheduleRecurring({
    to: myNumber,
    content: 'DAILY_DIGEST',
    startAt: nextOccurrenceOf(8, 0),
    interval: 'daily',
  })

  // Every 6 hours — cross-person topic pattern detection
  scheduler.scheduleRecurring({
    to: myNumber,
    content: 'CROSS_PERSON_CHECK',
    startAt: new Date(Date.now() + 6 * 60 * 60 * 1000),
    interval: 'daily',
  })

  // Sunday 9am — stale relationships + smart compression
  scheduler.scheduleRecurring({
    to: myNumber,
    content: 'WEEKLY_JOBS',
    startAt: nextSunday(9),
    interval: 'weekly',
  })

  // Monthly 1st — topic velocity report
  scheduler.scheduleRecurring({
    to: myNumber,
    content: 'MONTHLY_VELOCITY',
    startAt: nextFirstOfMonth(),
    interval: 'monthly' as any,
  })

  console.log(`[Scheduler] Calendar:  ${nextOccurrenceOf(7, 0).toLocaleString()}`)
  console.log(`[Scheduler] Digest:    ${nextOccurrenceOf(8, 0).toLocaleString()}`)
  console.log(`[Scheduler] Weekly:    ${nextSunday(9).toLocaleString()}`)
  console.log(`[Scheduler] Monthly:   ${nextFirstOfMonth().toLocaleString()}`)
}

// ─── Destroy ──────────────────────────────────────────────────────────────────

export async function destroyScheduler(): Promise<void> {
  if (!scheduler) return
  try {
    const state = scheduler.export()
    await Bun.write(STATE_PATH, JSON.stringify(state, null, 2))
    console.log('[Scheduler] State saved.')
  } catch (err) {
    console.error('[Scheduler] Failed to save state:', err)
  }
  scheduler.destroy()
  scheduler = null
}
