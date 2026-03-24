/**
 * photon-brain MCP Server
 *
 * Exposes your memory to Claude Code and any MCP-compatible AI tool.
 * Run standalone — Claude Code spawns this via stdio transport.
 *
 * Add to ~/.claude/settings.json:
 *   {
 *     "mcpServers": {
 *       "photon-brain": {
 *         "command": "/Users/bhuvan/.bun/bin/bun",
 *         "args": ["/Users/bhuvan/Desktop/vibe/photon agent/photon-brain/mcp/server.ts"]
 *       }
 *     }
 *   }
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { searchNotes, getRecentNotes, saveNote, getPersonByName, getOverdueActionItems } from '../memory/store.ts'

const server = new McpServer({
  name: 'photon-brain',
  version: '1.0.0',
})

// ── search_notes ──────────────────────────────────────────────────────────────

server.tool(
  'search_notes',
  'Semantically search the user\'s personal knowledge base. Returns the most relevant notes.',
  { query: z.string().describe('What to search for') },
  async ({ query }) => {
    const results = await searchNotes(query, 5)
    if (results.length === 0) {
      return { content: [{ type: 'text', text: 'No notes found for that query.' }] }
    }
    const text = results
      .map((n, i) =>
        `[${i + 1}] (${new Date(n.createdAt).toLocaleDateString()}) [${n.tags.join(', ')}]\n${n.text}`
      )
      .join('\n\n')
    return { content: [{ type: 'text', text }] }
  }
)

// ── get_person ────────────────────────────────────────────────────────────────

server.tool(
  'get_person',
  'Get all notes saved about a specific person from the CRM.',
  { name: z.string().describe('Person\'s name') },
  async ({ name }) => {
    const person = getPersonByName(name)
    if (!person) {
      return { content: [{ type: 'text', text: `No notes about ${name}.` }] }
    }
    const notes = person.notes
      .map(n => `(${new Date(n.date).toLocaleDateString()}) ${n.text}`)
      .join('\n')
    return {
      content: [{
        type: 'text',
        text: `${person.displayName} — ${person.notes.length} notes:\n\n${notes}`,
      }],
    }
  }
)

// ── save_note ─────────────────────────────────────────────────────────────────

server.tool(
  'save_note',
  'Save a note to the user\'s memory. Use this to capture important things discovered during a session.',
  {
    text: z.string().describe('The note content to save'),
    tags: z.array(z.string()).optional().describe('Optional tags (e.g. ["coding", "bug"])'),
  },
  async ({ text, tags }) => {
    await saveNote({
      id: crypto.randomUUID(),
      text,
      tags: tags ?? [],
      source: 'tool',
      createdAt: new Date().toISOString(),
    })
    return { content: [{ type: 'text', text: `Saved: "${text.slice(0, 60)}${text.length > 60 ? '…' : ''}"` }] }
  }
)

// ── list_recent ───────────────────────────────────────────────────────────────

server.tool(
  'list_recent',
  'Get notes captured in the last N hours (default 24). Useful for context on recent activity.',
  { hours: z.number().optional().describe('How many hours back to look (default: 24)') },
  async ({ hours = 24 }) => {
    const notes = getRecentNotes(hours)
    if (notes.length === 0) {
      return { content: [{ type: 'text', text: `No notes in the last ${hours} hours.` }] }
    }
    const text = notes
      .map(n => `(${new Date(n.createdAt).toLocaleTimeString()}) [${n.tags.join(', ')}] ${n.text}`)
      .join('\n')
    return { content: [{ type: 'text', text }] }
  }
)

// ── get_action_items ──────────────────────────────────────────────────────────

server.tool(
  'get_action_items',
  'Get all open (incomplete) action items extracted from saved notes.',
  {},
  async () => {
    const items = getOverdueActionItems()
    if (items.length === 0) {
      return { content: [{ type: 'text', text: 'No open action items.' }] }
    }
    const text = items
      .map((a, i) => `${i + 1}. ${a.text} (captured ${new Date(a.createdAt).toLocaleDateString()})`)
      .join('\n')
    return { content: [{ type: 'text', text }] }
  }
)

// ── Start ─────────────────────────────────────────────────────────────────────

const transport = new StdioServerTransport()
await server.connect(transport)
