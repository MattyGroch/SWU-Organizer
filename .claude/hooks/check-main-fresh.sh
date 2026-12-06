#!/usr/bin/env bash
# SessionStart hook: fetch origin (never pull or merge) and warn if this
# checkout is behind origin/main, so the session knows CLAUDE.md may be stale.
# Output goes into the session's context. Always exits 0.
cd "${CLAUDE_PROJECT_DIR:-.}" 2>/dev/null || exit 0
timeout 10 git fetch --quiet origin main 2>/dev/null || {
  echo "Could not fetch origin (offline?). CLAUDE.md in this checkout may be out of date."
  exit 0
}
behind=$(git rev-list --count HEAD..origin/main 2>/dev/null) || exit 0
if [ "${behind:-0}" -gt 0 ]; then
  echo "This checkout is $behind commit(s) behind origin/main, so CLAUDE.md and other files may be stale."
  echo "Read the current rules with: git show origin/main:CLAUDE.md"
  echo "Do not pull in the main checkout; it belongs to Matt. Branch worktrees from origin/main."
  if ! git diff --quiet HEAD origin/main -- CLAUDE.md 2>/dev/null; then
    echo "CLAUDE.md differs on origin/main: follow that version over the one loaded above."
  fi
fi
exit 0
