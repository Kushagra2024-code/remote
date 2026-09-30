#!/usr/bin/env bash
# Runs every automated check in the project.
set -uo pipefail
cd "$(dirname "$0")/.."

FAIL=0
step() { echo; echo "=============== $1 ==============="; }
check() { if [ "$1" -ne 0 ]; then echo ">>> FAILED: $2"; FAIL=1; fi; }

step "Backend typecheck"
(cd backend && npx tsc -p tsconfig.json --noEmit); check $? "backend typecheck"

step "Backend unit tests"
(cd backend && npx vitest run); check $? "backend unit tests"

step "Frontend typecheck + build"
(cd frontend && npm run build >/dev/null && echo "build OK"); check $? "frontend build"

step "Agent unit tests"
(cd agent && python3 -m pytest -q); check $? "agent unit tests"

step "Agent attack-surface gate"
python3 scripts/check_agent_surface.py; check $? "agent surface gate"

step "End-to-end integration tests"
python3 -m pytest tests/integration -q; check $? "end-to-end tests"

echo
if [ "$FAIL" -eq 0 ]; then echo "ALL CHECKS PASSED"; else echo "SOME CHECKS FAILED"; fi
exit $FAIL
