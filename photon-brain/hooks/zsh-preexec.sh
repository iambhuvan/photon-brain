#!/usr/bin/env zsh
# photon-brain zsh shell hook
#
# Captures interesting terminal commands to your second brain.
# Add to ~/.zshrc:
#   source "/Users/bhuvan/Desktop/vibe/photon agent/photon-brain/hooks/zsh-preexec.sh"
#
# Requires PHOTON_WEBHOOK_SECRET in your environment if you set one.

# ── Ignored prefixes (noise) ─────────────────────────────────────────────────

_photon_ignore_patterns=(
  "^ls"
  "^ll"
  "^la"
  "^cd"
  "^pwd"
  "^clear"
  "^history"
  "^exit"
  "^man "
  "^echo "
  "^cat "
  "^less "
  "^more "
  "^head "
  "^tail "
  "^which "
  "^type "
  "^help"
  "^#"      # comments
)

# ── Interesting prefixes (always capture) ────────────────────────────────────

_photon_capture_patterns=(
  "^git "
  "^gh "
  "^bun "
  "^npm "
  "^brew "
  "^docker "
  "^kubectl "
  "^terraform "
  "^curl "
  "^ssh "
  "^scp "
  "^rsync "
  "^ffmpeg "
  "^convert "
  "^python "
  "^python3 "
  "^node "
  "^deno "
)

# ── preexec hook ──────────────────────────────────────────────────────────────

_photon_preexec() {
  local cmd="$1"

  # Skip if webhook server isn't configured
  [[ -z "${PHOTON_CAPTURE_SHELL:-}" ]] && return 0

  # Skip empty
  [[ -z "${cmd// }" ]] && return 0

  # Check ignore patterns
  for pattern in "${_photon_ignore_patterns[@]}"; do
    if [[ "$cmd" =~ $pattern ]]; then
      return 0
    fi
  done

  # Check if command matches any interesting pattern
  local should_capture=0
  for pattern in "${_photon_capture_patterns[@]}"; do
    if [[ "$cmd" =~ $pattern ]]; then
      should_capture=1
      break
    fi
  done

  [[ $should_capture -eq 0 ]] && return 0

  # Send to webhook asynchronously (don't block the shell)
  local secret_header=""
  if [[ -n "${PHOTON_WEBHOOK_SECRET:-}" ]]; then
    secret_header="-H \"X-Photon-Secret: ${PHOTON_WEBHOOK_SECRET}\""
  fi

  local payload
  payload=$(printf '{"text":"shell: %s","tags":["shell","terminal"]}' \
    "$(echo "$cmd" | sed 's/"/\\"/g' | head -c 500)")

  (curl -s -X POST "http://localhost:7842/capture" \
    -H "Content-Type: application/json" \
    ${PHOTON_WEBHOOK_SECRET:+-H "X-Photon-Secret: ${PHOTON_WEBHOOK_SECRET}"} \
    -d "$payload" \
    --max-time 2 \
    > /dev/null 2>&1 &)
}

# ── Register with zsh ─────────────────────────────────────────────────────────

# zsh ships preexec via precmd hooks — use the preexec_functions array
if [[ -n "${ZSH_VERSION:-}" ]]; then
  autoload -Uz add-zsh-hook 2>/dev/null
  if typeset -f add-zsh-hook > /dev/null 2>&1; then
    add-zsh-hook preexec _photon_preexec
  else
    # Fallback: append to preexec_functions array
    preexec_functions+=(_photon_preexec)
  fi
fi

# ── Usage hint ────────────────────────────────────────────────────────────────
# To enable shell capture, add to your ~/.zshrc BEFORE sourcing this file:
#   export PHOTON_CAPTURE_SHELL=1
#   export PHOTON_WEBHOOK_SECRET="your-secret-here"  # optional
