#!/usr/bin/env bash
# Plays the simulator part of the demo (SPEC section 8, steps 3-4) while you screen-record and narrate.
#
#   ./scripts/demo.sh            clerk lines spoken out loud (real mic -> Whisper -> cues)
#   ./scripts/demo.sh --inject   clerk lines typed in (no mic; use if the room is noisy)
#
# Needs: server running with DEMO_INJECT=1 in server/.env, glasses dev server, and the simulator
# started with --automation-port 9898 (npm run simulate does not set it; see README).
set -euo pipefail

API=${API:-http://localhost:8787}
SIM=${SIM:-http://127.0.0.1:9898}
VOICE=${VOICE:-Samantha}
CUE_WAIT=${CUE_WAIT:-5}   # seconds for speech -> STT -> LLM -> lens
MODE=say
[[ "${1:-}" == "--inject" ]] && MODE=inject

say_step() { printf '\n\033[1;32m▶ %s\033[0m\n' "$1"; }
fail() { printf '\033[1;31m✗ %s\033[0m\n' "$1" >&2; exit 1; }

gesture() {
  curl -fsS -X POST "$SIM/api/input" -H 'Content-Type: application/json' \
    --data "{\"action\":\"$1\"}" >/dev/null || fail "simulator did not accept '$1'"
}

clerk() {
  echo "  clerk: \"$1\""
  if [[ $MODE == say ]]; then
    say -v "$VOICE" "$1"
  else
    python3 -c 'import json,sys; print(json.dumps({"text": sys.argv[1]}))' "$1" |
      curl -fsS -X POST "$API/debug/transcript" -H 'Content-Type: application/json' --data @- >/dev/null
  fi
}

# Preflight: fail fast instead of halfway through a take.
curl -fsS "$API/health" | grep -q '"demoInject":true' ||
  fail "server not running or DEMO_INJECT=1 missing in server/.env"
curl -fsS -o /dev/null "$SIM/api/console" ||
  fail "simulator automation port not reachable at $SIM (start it with --automation-port 9898)"

say_step "Ready. Start recording now; the demo begins in 5 s (mode: $MODE)."
sleep 5

say_step "Clerk greets: cues appear as first sounds"
clerk "Hi, what can I get you today?"
sleep "$CUE_WAIT"

# The model ranks these cues as prescription, ibuprofen, 400 mg (temperature 0, stable in testing).
# Scroll to the 2nd cue so the reveal shows ibuprofen; adjust REVEAL_DOWN if your card differs.
say_step "Scroll and tap: the full word in big type, for 4 s"
for ((i = 0; i < ${REVEAL_DOWN:-1}; i++)); do gesture down; sleep 0.6; done
gesture click
sleep 5

say_step "Clerk asks about the prescription"
clerk "Do you have a prescription for that?"
sleep "$CUE_WAIT"

say_step "Back to the top cue, double tap: 'I said it' from the first sound, no reveal"
for ((i = 0; i < ${REVEAL_DOWN:-1}; i++)); do gesture up; sleep 0.6; done
gesture double_click
sleep 3

say_step "Long press: help shows all three words"
gesture long_press
sleep 0.3
gesture long_press_release
sleep 5

say_step "End the conversation: recap goes to Telegram"
curl -fsS -X POST "$API/debug/end" >/dev/null || fail "could not end the conversation"
sleep 6

say_step "Done. Stop recording. Tap the lens (or rerun) for another take."
