# Working in this repo

Matt often runs two or three Claude Code sessions at once, on different fixes and features. These rules keep them from colliding. They also keep them out of his way.

## Prod data is critical

Since 2026-10-06 swu.mattyflix.com has held Matt's real collection. Losing or corrupting it is the worst thing a change can do. Data lives in two places: the API's SQLite database on the host (`/var/config/swu-organizer/swu.db`) and the IndexedDB on each of his devices (Dexie, `app/src/data/db.ts`). Sync copies between them.

- **Preserve existing data.** A change to a stored shape (Dexie tables or records, the SQLite schema, the JSON the API stores or returns, the backup file format) needs a migration that carries every existing row forward. Make migrations safe to run twice. Test them on data in the old shape, not only on a fresh database.
- **Prefer additive changes.** Add a field, table or Dexie `version()` rather than rename, repurpose or drop one. Readers must tolerate records that lack a new field.
- **Stay compatible with older clients.** A phone's PWA can run an old build for days. Sync and the API must keep accepting what old clients send, and old clients must survive what the new server returns.
- **Server schema changes go in `MIGRATIONS`** (`server/src/db.ts`), as a new numbered step. `schema.sql` is the baseline for a new database only: editing it never reaches prod. Each step runs once in a transaction, after an automatic copy of the database.
- **Flag destructive or risky changes.** That means anything that deletes, overwrites or rewrites stored data, a schema or format change, or changes to sync, import, export or bulk edits. Say so plainly in chat and under a **Data risk** heading in the PR description. A merge only reaches beta (a copy of his data), so say it can be tried there first, and tell Matt to **snapshot the database before promoting it to prod** (`docs/deploy.md`, "Snapshot the database"). Do this every time, even when it seems obvious.
- **Never touch prod data directly.** Don't query, edit or restart the prod database or containers without asking. Don't point a dev server's `VITE_API_PROXY_TARGET` at prod; dev runs against a local API.

## Backlog lives in GitHub Issues

There's no `TODO.md` any more. Matt files ideas and bugs as issues; sessions review them and he decides what gets built.

- **Session opens with a specific request** (a feature, idea, suggestion or bug): start on it. First search open issues (`gh issue list --search "<keywords>"`). If one already covers it, say so and work under that issue (`Closes #N` in the PR). If a related one is outstanding, mention it and keep the work consistent with it. Skip the review pass below.
- **Session opens without a specific request:** review the backlog. For each open issue with no review comment yet, post one with `gh issue comment`, starting with `🤖 **Claude review**`. Comments post as Matt's account, so the heading is how reviews are told apart from his replies. Cover viability, a critique of the idea, how it fits the existing design (and `CLAUDE.md`, memory and earlier decisions), risks including data risk, rough size, and a recommendation: build, change or drop. Don't write code during the review. Then summarise in chat.
- **Matt decides in the issue.** A comment from him after the review is his decision: build it, change it or drop it. At the start of a session, list issues where he has replied since the last review as ready. Start building one only once he picks it in the session, because another session may already be on it.
- **File new bugs, ideas and follow-ups as issues,** not in a file. Labels: `bug`, `enhancement`, `automation`, `ops` (server, deploy, dependencies), `question`, and `needs-matt` (only Matt can do, test or answer it). Priority: `P1 · now`, `P2 · next`, `P3 · someday`. Matt sets these; reviews may suggest one, and an unlabelled issue isn't triaged yet.
- **Close issues from PRs:** put `Closes #N` in the PR description.

## One worktree per task

- **Never edit, commit or switch branches in the main checkout** (`~/Projects/SWU-Organizer`). It belongs to Matt. He may have uncommitted edits there, and his dev server on port 5173 runs from it. A branch switch under it changes his files mid-work.
- **Start every task in its own worktree,** branched from the latest `main`:
  ```bash
  git -C ~/Projects/SWU-Organizer fetch origin
  git -C ~/Projects/SWU-Organizer worktree add -b <branch> ~/Projects/SWU-Organizer-worktrees/<branch> origin/main
  cd ~/Projects/SWU-Organizer-worktrees/<branch> && npm ci && npm ci --prefix app --allow-remote=all && npm ci --prefix server
  ```
  The main checkout has no `node_modules` to share, so each worktree installs its own (symlinking to it leaves dangling links and `vitest` fails with `Cannot find package`). Then work, test and commit only inside that folder.
- **Remove the worktree once its PR merges:** `git -C ~/Projects/SWU-Organizer worktree remove --force <path>`, then delete the branch. Leave other sessions' worktrees alone; `git worktree list` shows them all.

## Working on CachyOS

Matt now works on a CachyOS (Arch) machine; the clone is `~/Projects/SWU-Organizer` and worktrees live in `~/Projects/SWU-Organizer-worktrees`. Keep them on the Linux filesystem.

- **`--allow-remote=all` is needed for `npm ci --prefix app`.** npm 12 refuses remote tarballs by default, and `app` depends on the SheetJS tarball at cdn.sheetjs.com (`xlsx`). Matt has approved this flag for that install only. The root and `server/` installs don't need it.
- **`server/` has its own `package.json`,** so a fresh worktree needs three installs (root, `app`, `server`).
- **Docker** needs the user in the `docker` group. After a group change, log out of the desktop session and back in; a new terminal window alone doesn't pick it up.
- **A dev server started with `--host`** is reachable from a phone on the same Wi‑Fi at `http://<machine-ip>:<port>`.

## Commits and PRs

- **Stage only the files you changed, by exact path.** Never `git add -A`, `git add .` or a whole folder. Check `git diff --cached --stat` before committing. A changed file you didn't touch belongs to someone else: leave it unstaged.
- **Base every PR on `main`. Never stack one PR on another's branch.** GitHub only retargets a stacked PR when the branch beneath it is deleted, so stacked work can merge into a stale branch and never reach `main`.
- **Matt merges PRs.** Don't push to `main`.
- **Call out data risk in the PR.** Any PR that touches stored data gets a **Data risk** section (see "Prod data is critical"). Say "none" when that's true, so Matt can tell it was checked.

## Dev servers

- **Each worktree runs its own dev server on its own port** (`npm run dev -- --port 51xx`, plus `--host` for a phone on the same Wi‑Fi). Never use or restart 5173, which is Matt's.
- **Any change that affects something visible in the UI gets a dev server, and the full `http://localhost:{port}` URL printed in chat** so Matt can check it himself.
- **Stop the server when you're done with it.**

## Deploying

- **Beta** (swu-beta.mattyflix.com) is a second Portainer stack on the same VM, from `docker-compose.beta.yml`, with its own database (`/var/config/swu-organizer-beta`, seeded from a prod snapshot) and a BETA marker in the app. **Every merge to `main` reaches beta within minutes**: when "Publish Docker image" finishes, its last step calls the beta stack's webhook. Risky changes get tried there, on a copy of Matt's real data, first.
- **Production** (swu.mattyflix.com) is the Portainer stack `swu-organizer` (stack 7), **pinned to a release tag** (`vX.Y.Z`): the stack's git reference and `SWU_APP_TAG` name the same tag. A merge does **not** reach prod. New sets from the daily data PR and everything else arrive only when Matt promotes a tag.
- **Promoting** is Matt's step: tag a commit that has been on beta, then set stack 7's reference and `SWU_APP_TAG` to the tag (`docs/deploy.md`, "Promoting to production"). Snapshot first when the release touches stored data. Never promote, tag, or change stack 7 without Matt's go-ahead.
- **To redeploy beta without a merge:** re-run "Publish Docker image" on `main` (it has a manual trigger), or use **Pull and redeploy** on the beta stack in Portainer.
- **Snapshots and Portainer access** are in `docs/deploy.md`. The Portainer API token is in `~/.portainer_api_key` (never print it). Stopping or restarting prod containers still needs Matt's go-ahead; so does reseeding beta's database from prod.
- **Read `docs/deploy.md`** for snapshots, rollback and everything else.
