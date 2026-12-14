# Deploying

Production runs on one Docker host with Compose behind Traefik: the app container (`Dockerfile`, nginx) and the sync API (`server/Dockerfile`, SQLite). Traefik sends `swu.mattyflix.com/api/*` to the API and everything else to the app.

## Where it runs

- **Host:** the `docker` VM (ID 120) on the Proxmox host `pve`, at 192.168.5.10. `ssh docker` reaches it as root; `ssh proxmox` reaches `pve`.
- **Portainer:** `https://192.168.5.10:9443`. The deployment is the stack `swu-organizer` (stack ID 7) on the `local` environment (ID 3). It is a git stack pinned to a release tag: Portainer pulls `docker-compose.yml` from `refs/tags/vX.Y.Z` of this repo, not from `main` (see "Beta" and "Promoting to production"). Portainer keeps its own copy of the files in its data volume, so the host has **no checkout** of the repo (there is no `/opt/swu-organizer`).
- **Settings** (`SESSION_SECRET`, the Google OAuth values, `ALLOWED_EMAILS`, the redirect URLs) are the stack's **Environment variables** in Portainer, not a `.env` file. `.env.example` lists the names.
- **Data:** the API's SQLite files are in `/var/config/swu-organizer/` on the VM (`swu.db`, with `-wal` and `-shm` beside it while it runs), and snapshots go in `snapshots/` beside them.
- **Access for scripts and sessions:** a Portainer access token (My account → Access tokens) sent as an `X-API-Key` header. Matt's is in `~/.portainer_api_key`; never print it or commit it.

## How a deploy happens

1. A PR merges to `main` (a feature, or the daily data refresh with a new set).
2. `docker-publish.yml` builds the image and pushes `latest`, `main` and `sha-<commit>` (release tags `v*.*.*` push that tag too), which takes about five minutes.
3. The workflow's last step, "Trigger beta redeploy", POSTs to the **beta** stack's webhook (the repo secret `PORTAINER_BETA_WEBHOOK_URL`). Portainer pulls `main` and redeploys the beta stack, which recreates its containers. The step runs for pushes to `main` and for manual runs, never for tags, and the job fails if the secret is missing.

**A merge therefore reaches beta within minutes, and production not at all.** Production moves only when a release tag is promoted (see "Promoting to production"). Snapshot before promoting, not before merging.

Watchtower runs on the host and follows whichever tag each app container uses: `latest` on beta, the pinned tag on production, so it can't move production. The app services carry `com.centurylinklabs.watchtower.enable=true`; the APIs carry `…=false` (they are built from the stack's checkout). Watchtower's schedule is its own container's setting, not part of this repo.

The secret `PORTAINER_WEBHOOK_URL` (production's webhook) is no longer used by any workflow. Keep it only if you want a way to redeploy production's current tag by hand.

## Beta

`swu-beta.mattyflix.com` is a second stack on the same host and Traefik, from `docker-compose.beta.yml` (issue #257). It tracks `main`, so every merge lands there first; production is pinned to a release tag and moves only when promoted.

- **Separate from production:** its own project name (`swu-organizer-beta`), containers, Traefik routers, data folder (`/var/config/swu-organizer-beta`) and Portainer environment variables. It never touches production's database. Browser storage is per site, so beta's IndexedDB is separate too, and the app shows a **BETA** marker next to the title on that host.
- **Settings:** the same variable names as production, set in the beta stack's own Environment variables: a different `SESSION_SECRET`, `OAUTH_REDIRECT=https://swu-beta.mattyflix.com/api/auth/callback`, `POST_LOGIN_REDIRECT=https://swu-beta.mattyflix.com/`. The Google OAuth client must list the beta redirect URI.
- **No `SWU_APP_TAG` on beta**, so it follows `latest`. Set it only to freeze beta on a build for a while.
- **Data:** beta's `swu.db` was seeded from a snapshot of production's, so migrations and new features run on real data. To reseed (needs Matt's go-ahead, since it stops production's API for about twenty seconds):

```bash
ssh docker
P=/var/config/swu-organizer; B=/var/config/swu-organizer-beta
snap=$P/snapshots/$(date +%F-%H%M)-pre-beta-seed
docker stop swu-api-beta swu-api
mkdir -p "$snap" && cp -a $P/swu.db* "$snap"/
docker start swu-api                      # production is back; the rest is beta's folder
d=$B/old-$(date +%F-%H%M); mkdir -p $d && mv $B/swu.db* $d/
cp -a "$snap"/swu.db* $B/
docker start swu-api-beta
```

Check `docker ps` for both APIs to report healthy, then sign in on beta and choose the cloud copy at the first-sync prompt (beta's browser storage is separate from production's).

### Promoting to production

1. Make sure the commit has been on beta, and that what you changed works there. Test migrations on a fresh reseed if the release changes stored data.
2. **Snapshot the database** if the release touches stored data (see below).
3. Tag it and publish a GitHub Release: **every promotion gets a new version tag and a release**, with user-facing notes (highlights, upgrade notes such as the schema gate, links to the merged PRs). Draft the notes from the PRs merged since the last tag, then run `gh release create vX.Y.Z --target <full commit sha> --latest --title "vX.Y.Z — …" --notes-file <file>`, which creates the tag and the release together. Never reuse or move a tag. The publish workflow builds and pushes the image for the tag; wait for that run to succeed. **Do this before step 4**, or the app container has no image to pull.
4. In stack 7 (Portainer), set the git **Repository reference** to `refs/tags/vX.Y.Z` and the Environment variable `SWU_APP_TAG` to `vX.Y.Z`, then **Update the stack**. The containers are recreated: a few seconds' downtime.
5. Check production: the site loads, `/api/auth/me` returns 401 signed out, and the app container's image is the new tag.

New sets from the daily data PR and everything else reach production only this way. Rolling back is the same step with the previous tag (see "Rolling back the app").

### Retiring old devices (the schema gate)

Some releases change what gets synced, and a device still running an old build would misread it and could write back a copy that drops the new data. The app sends `x-swu-schema: 5` with every sync write; when the API runs with `REQUIRE_SCHEMA=5` it answers writes without it (or with a lower number) with `426`. Reads are never refused, and an old device keeps its own copy and its queue, it just stops syncing until it updates.

- Beta runs with `REQUIRE_SCHEMA=5` already (`docker-compose.beta.yml`).
- Production defaults to `0` (off). When promoting a release that needs the gate: close the PWA on every device, set `REQUIRE_SCHEMA=5` as an environment variable on stack 7 together with the new tag, update the stack, then reopen each device so it loads the new build.
- To lift it, set it back to `0` (or remove it).

## Everyday deploys

- **Merge** and wait: it is on **beta** once the "Publish Docker image" run finishes. Production does not change.
- **Redeploy beta without a merge:** re-run "Publish Docker image" on `main` (it has a manual trigger and fires beta's webhook), or open the beta stack in Portainer and choose **Pull and redeploy**.
- **Compose or environment changes:** for beta, a merged compose change arrives with the next redeploy. Production's compose file comes from its pinned tag, so a change reaches it only when you promote a tag that includes it. Environment variables are edited in each stack's editor in Portainer, then **Update the stack**.
- **API changes** (`server/`) usually change stored data. They reach beta on merge, where they run against a copy of your data, and production only on promotion, so snapshot before promoting. After a server change, check that the API image was rebuilt: `ssh docker docker image inspect swu-organizer-beta-swu-api-beta --format '{{.Created}}'` (beta) or `swu-organizer-swu-api` (production).

## Snapshot the database

Do this before merging or deploying anything that changes stored data. SQLite keeps recent writes in the `-wal` file. A cleanly stopped API folds them into `swu.db` and leaves it on its own, but copy all three files together anyway, in case it was killed:

```bash
ssh docker
snap=/var/config/swu-organizer/snapshots/$(date +%F-%H%M)
docker stop swu-api
mkdir -p "$snap" && cp -a /var/config/swu-organizer/swu.db* "$snap"/
docker start swu-api
```

Stopping the API takes sync offline for about twenty seconds; the app container keeps serving. Docker can report the API as `starting` for up to a minute after the start before the health check passes. Check `docker ps` before you merge.

The stop and start can go through the Portainer API instead (`POST /api/endpoints/3/docker/containers/swu-api/stop`, then `…/start`, with the `X-API-Key` header). The copy itself still runs on the VM over SSH. Stop only the `swu-api` container: the stack-level stop in Portainer takes the app down too.

To restore: stop the API, move the current `swu.db*` aside, copy the snapshot's files back, then start the API again.

The server copy only holds what has synced. Also choose **Download backup** in the app on the main device. That file is the client-side copy of the collection and decks.

## Trying a branch before merging

Neither stack has a checkout to build from, so try a branch with its own dev server against a local API (see `CLAUDE.md`). Once merged, a change reaches beta first. `docker-compose.build.yml` builds a checkout instead of pulling the published image, for a machine that has one; it is not used on prod or beta.

## Rolling back the app

Production is pinned to a release tag, so rolling back is promoting an older one: in stack 7 set the **Repository reference** to `refs/tags/<older tag>` (for example `refs/tags/v2.0.0`) and `SWU_APP_TAG` to the same tag, then **Update the stack**. Every merge also stays on Docker Hub as `sha-<commit>` if you need a build between tags; for that tag the commit and set the reference to it.

This rolls back the app image and the API code together (both come from the tag). The database doesn't roll back; restore a snapshot for that, and note that a newer server may already have migrated it.

## First v2 deploy (clean database)

> **Historical.** This is the October 2026 cutover, done on the old host (`photon`). That host, its `/opt/swu-organizer` checkout and Portainer stack 99 are gone since the move to the Proxmox VM. It is kept for the record, not as a procedure.

v1 ran as Portainer stack 99, from a Portainer-managed directory (no git checkout) with a `restore-override.yml` pointing the frontend at the Docker Hub image and Portainer's `stack.env` for settings. v2 moves to a plain checkout in `/opt/swu-organizer`.

On the host (as root):

```bash
# 1. A checkout of the v2 branch.
git clone -b v2 https://github.com/MattyGroch/SWU-Organizer.git /opt/swu-organizer
cd /opt/swu-organizer

# 2. Settings: create .env from .env.example. The values can come from Portainer's
#    stack.env in the stack 99 directory; a new SESSION_SECRET is recommended.
#    (Done by hand — never commit or print it.)

# 3. Build both images while v1 keeps serving. Fails early if anything is wrong (the app
#    image also runs `nginx -t`).
docker compose build

# 4. Stop v1.
docker stop swu-organizer swu-api && docker rm swu-organizer swu-api

# 5. Clean database: move the old one aside with the API stopped. SQLite keeps recent
#    writes in the -wal file, so all three files move together.
mkdir -p /var/config/swu-organizer/v1-backup
mv /var/config/swu-organizer/swu.db* /var/config/swu-organizer/v1-backup/

# 6. Start v2.
docker compose up -d
docker compose ps
```

Check:

```bash
curl -sI https://swu.mattyflix.com/ | grep -i "permissions-policy\|cache-control"   # camera=(self); no-cache
curl -s -o /dev/null -w "%{http_code}\n" https://swu.mattyflix.com/api/auth/me      # 401 = API up, signed out
docker compose logs --tail 30 swu-organizer                                           # price refresh
```

Then merge the `v2` pull request and move the checkout onto `main` (`git checkout main && git pull` — nothing to rebuild if the merge changed nothing).

Finally, in the browser: on `localhost:5173` choose **Download backup**; on `swu.mattyflix.com` import it with **Replace entire collection** (decks ticked), then **Sign in to sync** — the clean cloud receives everything.

## Card data

The card catalog updates through the daily data PR (`update-sets.yml`). A new set joins it only once every card is listed and every picture is on the CDN (`scripts/check-readiness.mjs`), so prerelease listings wait. Merging the PR publishes a new image, which reaches **beta** at once and **production only when you promote a tag**, so a new set shows up in production with the next release. Prices refresh inside the running app container every 24 hours on their own.

## Rolling back to v1

> **Historical.** Written for the old host. The steps below name paths and a Portainer stack (99) that no longer exist; adapt them rather than paste them.

v1's exact images were tagged before the cutover: `swu-organizer-swu-api:v1-rollback` and `mattygroch/swu-organizer:v1-rollback`. Use those — the v2 build has taken over the `swu-organizer-swu-api` name, and Docker Hub's `:latest` is v2 once the PR is merged. Portainer's stack 99 directory still holds v1's compose files and `stack.env`.

```bash
cd /opt/swu-organizer && docker compose down

# Swap the databases back.
mkdir -p /var/config/swu-organizer/v2-backup
mv /var/config/swu-organizer/swu.db* /var/config/swu-organizer/v2-backup/ 2>/dev/null
mv /var/config/swu-organizer/v1-backup/swu.db* /var/config/swu-organizer/

# Point the names v1's compose expects at the v1 images, then start without building or pulling.
docker tag swu-organizer-swu-api:v1-rollback swu-organizer-swu-api:latest
docker tag mattygroch/swu-organizer:v1-rollback mattygroch/swu-organizer:latest
cd /var/lib/docker/volumes/portainer_data/_data/compose/99/9289939e59bf01bdab6560d3db62f68a2c2088a0
docker compose -p swu-organizer -f docker-compose.yml -f restore-override.yml --env-file stack.env up -d --no-build --pull never
```

v1's last commit is also tagged `v1-final` in git.

## Rolling back past the service worker

From `1c1c3be` on, the app installs a service worker (`/sw.js`) that caches the app for offline use. Pages are fetched network-first, so after any rollback a browser still loads whatever the server now serves. But an image that has no `sw.js` answers `/sw.js` with `index.html`, the browser's update check then fails on the MIME type, and the old worker stays registered: it keeps caching data and serves its cached shell when offline. To retire it cleanly, serve this as `/sw.js` from the rolled-back image (put it in that build's `app/public/sw.js`):

```js
// Unregisters itself and drops its caches; the next load is a plain website again.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.map((key) => caches.delete(key))))
      .then(() => self.registration.unregister())
      .then(() => self.clients.matchAll())
      .then((clients) => clients.forEach((client) => client.navigate(client.url))),
  );
});
```

On a single phone, uninstalling the app or clearing the site's data does the same.

## Build host permissions

The image normalises file permissions in the web root (`chmod -R a+rX`), so a checkout made under a strict umask — root on photonOS uses 0027 — still serves correctly. Without it, nginx's non-root workers answered 403 for everything copied from `app/public`.
