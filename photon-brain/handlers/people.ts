import type { IMessageSDK } from '@photon-ai/imessage-kit'
import { upsertPerson, getPersonByName, savePersonTopic } from '../memory/store.ts'
import { summarizePerson, extractTopic } from '../claude.ts'
import { db } from '../memory/db.ts'

// ─── Contact enrichment (5.3) ─────────────────────────────────────────────────

async function lookupInContacts(displayName: string): Promise<{ title: string; company: string } | null> {
  try {
    const script = `
tell application "Contacts"
  set matches to (every person whose name contains "${displayName.replace(/"/g, '')}")
  if (count of matches) > 0 then
    set p to item 1 of matches
    set t to ""
    set c to ""
    try
      set t to job title of p
    end try
    try
      set c to organization of p
    end try
    return t & "|" & c
  end if
  return ""
end tell`
    const result = await Bun.$`osascript -e ${script}`.quiet().nothrow()
    const output = result.stdout.toString().trim()
    if (!output) return null

    const [title, company] = output.split('|')
    if (!title && !company) return null
    return { title: title?.trim() ?? '', company: company?.trim() ?? '' }
  } catch {
    return null
  }
}

// ─── Is this person new? ───────────────────────────────────────────────────────

function isNewPerson(nameKey: string): boolean {
  const row = db.query<{ name_key: string }, [string]>(
    'SELECT name_key FROM people WHERE name_key = ?'
  ).get(nameKey)
  return row === null
}

// ─── Handlers ─────────────────────────────────────────────────────────────────

export async function handlePeopleSave(
  personName: string,
  noteText: string,
  sdk: IMessageSDK,
  sender: string
): Promise<void> {
  const nameKey = personName.toLowerCase().trim()
  const isNew = isNewPerson(nameKey)

  await upsertPerson(personName, noteText)

  // ── Contact enrichment on first save ────────────────────────────────────────
  let contactInfo = ''
  if (isNew) {
    const contact = await lookupInContacts(personName)
    if (contact) {
      const parts = [contact.title, contact.company].filter(Boolean)
      if (parts.length > 0) {
        contactInfo = ` (${parts.join(' at ')} — from your contacts)`
      }
    }
  }

  await sdk.send(sender, `Saved a note about ${personName}${contactInfo}.`)

  // ── Topic extraction for cross-person patterns (fire-and-forget) ────────────
  extractTopic(noteText)
    .then(topic => {
      if (topic) savePersonTopic(nameKey, topic)
    })
    .catch(() => {})
}

export async function handlePeopleRecall(
  personName: string,
  sdk: IMessageSDK,
  sender: string
): Promise<void> {
  const entry = await getPersonByName(personName)

  if (!entry) {
    await sdk.send(sender, `I don't have any notes about ${personName} yet.`)
    return
  }

  const summary = await summarizePerson(entry)
  await sdk.send(sender, summary)
}
