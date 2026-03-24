#!/usr/bin/env bash
# photon-brain — Claude Code post-session hook
#
# Reads the session summary from stdin (Claude Code passes it via env/stdin)
# and ships it to photon-brain's webhook so it lands in your second brain.
#
# Configure in ~/.claude/settings.json:
#   {
#     "hooks": {
#       "Stop": [
#         {
#           "matcher": "",
#           "hooks": [
#             {
#               "type": "command",
#               "command": "/Users/bhuvan/Desktop/vibe/photon agent/photon-brain/hooks/claude-code-post-session.sh"
#             }
#           ]
#         }
#       ]
#     }
#   }

set -eo pipefail

WEBHOOK_URL="http://localhost:7842/capture"
MAX_WAIT=3  # seconds before giving up on the webhook

# ── Read hook payload from stdin ──────────────────────────────────────────────

payload=$(cat)  # Claude Code sends JSON via stdin

# Extract session_id and transcript_path using basic tooling (no jq dep)
session_id=$(echo "$payload" | grep -o '"session_id":"[^"]*"' | cut -d'"' -f4 || true)
transcript_path=$(echo "$payload" | grep -o '"transcript_path":"[^"]*"' | cut -d'"' -f4 || true)

if [[ -z "$transcript_path" ]]; then
  exit 0
fi

if [[ ! -f "$transcript_path" ]]; then
  exit 0
fi

# ── Build capture text ────────────────────────────────────────────────────────

# Extract assistant messages from the JSONL transcript (last 10)
summary_lines=$(grep -o '"role":"assistant"[^}]*"content":"[^"]*"' "$transcript_path" 2>/dev/null \
  | grep -o '"content":"[^"]*"' \
  | cut -d'"' -f4 \
  | tail -10 \
  | head -c 2000 \
  || true)

if [[ -z "$summary_lines" ]]; then
  # Fallback: just note that a session happened
  summary_lines="Claude Code session completed"
fi

capture_text="Claude Code session${session_id:+ (${session_id:0:8})}:
${summary_lines}"

# ── Ship to webhook ───────────────────────────────────────────────────────────

secret_args=()
if [[ -n "${PHOTON_WEBHOOK_SECRET:-}" ]]; then
  secret_args=(-H "X-Photon-Secret: ${PHOTON_WEBHOOK_SECRET}")
fi

json_text=$(printf '%s' "$capture_text" | head -c 3000 | python3 -c "
import json, sys
print(json.dumps(sys.stdin.read()))
" 2>/dev/null || printf '"%s"' "${capture_text:0:500}")

json_body="{\"text\":${json_text},\"tags\":[\"claude-code\",\"session\"]}"

curl -s -X POST "$WEBHOOK_URL" \
  -H "Content-Type: application/json" \
  "${secret_args[@]}" \
  -d "$json_body" \
  --max-time "$MAX_WAIT" \
  > /dev/null 2>&1 || true  # never fail — don't block Claude Code

exit 0
