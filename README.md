# SWU Organizer

Track a **Star Wars: Unlimited** collection the way it sits in your binders — slot by slot, printing by printing — scan cards in with your phone's camera, and build decks from it.

Live at **[swu.mattyflix.com](https://swu.mattyflix.com)** (sign-in is limited to an allowlist; everything else works without an account).

## Features

- **Binder view** — every set laid out as binder spreads, with real card art, the playset count in each pocket, and a foil mark on foil copies. Leaders and Bases sit sideways, as they do in a pocket. The binder is a read-only showcase until you switch on **Edit**. Click a card to open it in a dialog: the art large, where it sits in the binder, the decks holding it, and every printing you own with where each copy is (binder, bulk box, a deck, or waiting to be put away), with shortcuts to its binder pocket or its row in the list.
- **Every printing tracked** — Normal, Foil, Hyperspace, Hyperspace Foil, Promo, Promo Foil, Showcase, Prestige, Prestige Foil and Prestige Serialized are counted separately, and the binder shows the most premium copy you own. Each promo number is its own printing, and a printing can be kept out of decks.
- **Fast filing** — keyboard-first: `+`/`−` for a card, `1`–`8` (then `9` and `0` for the promos) for a specific printing, arrows to move, `/` to search across every set. Press `?` in the app for the full list.
- **Decks** — paste a decklist (swudb JSON, Melee, picklist or plain text) to check it against your collection and its format's rules (Premier, Eternal, Twin Suns). Save it, then construct it with a pick list in binder order; deconstruct puts the same printings back. A deck can be partly built, flagged with what's missing and whether you own it elsewhere.
- **Precons** — owned precon decks count toward your collection and show in My decks. They stay sealed unless a deck you are building needs a card only a precon has; take it and the precon is marked as missing it, then rebuilt when that deck is put away.
- **Card scanner** — point a phone at a card: it is recognised from the card art (every printing, including Hyperspace and Leader backs, ~99% on the right card and treatment) and either queued for your collection or looked up. Quick Scan shows how many copies you own and where each printing's copies are, decks included, and a _Details_ button opens the full card dialog. It knows when a binder pocket is already full — "add to bulk" — and when a better printing should bump a weaker copy out.
- **Intake** — a review queue for cards entering the collection (scanned cards, or a deck bought built): check each copy's printing before it counts.
- **Put away** — after you commit an intake batch, a guided walk-through (it can read each step aloud) takes the cards to their binder pockets, sorted into piles, and sets aside the ones that need a decision.
- **Everything** — one list of every printing you own and where each copy is, sortable and filterable, with a CSV export.
- **History and restore points** — a log of every change to your collection and decks on the device, kept for 90 days, with undo for a single change or a whole action. Restore points are saved automatically (daily, and before risky actions) and can be restored from the account menu.
- **Stats** — collection value and progress, per set and per printing, plus pack math for what opening packs is expected to yield, and a display case that shows off your best cards.
- **Share link** — from the account menu, create a read-only link to your binders, list, bulk box and stats. Anyone with it can look, no sign-in needed; it shows the collection as it is now, hidden sets stay hidden, and you can revoke it.
- **Bulk edit, import and backup** — fill or clear whatever the filters show; import SW-Unlimited, SWUDB or Hyperspace Vault exports; download a full backup (decks included) and restore it with add / only-missing / keep-higher / replace options.
- **Cloud sync** — sign in with Google to keep every device in step; offline changes sync later, and edits on two devices merge.
- **Works on a phone, and offline** — on small screens the binder becomes a searchable list, and tapping a card opens its dialog. Add it to your home screen to install it as an app; after one visit it opens, and scans, without a connection. The footer shows the app version and links to its release notes.

## Repository layout

| Path                    | What it is                                                                            |
| ----------------------- | ------------------------------------------------------------------------------------- |
| `app/`                  | The web app — React 19, Vite, TanStack Router/Query, IndexedDB (Dexie).               |
| `server/`               | The sync API — Express, SQLite, Google OAuth (inventories and decks).                 |
| `scripts/`              | The card-data pipeline: builds the catalog from swu-db.com and validates it.          |
| `app/public/sets/`      | The committed card catalog, refreshed daily by CI.                                    |
| `app/public/precons/`   | Precon decklists.                                                                     |
| `app/public/scan-data/` | The scanner's index of card fingerprints, built by `app/scripts/build-scan-index.ts`. |
| `app/e2e/`              | End-to-end tests (Playwright), including the scanner with a fake camera.              |
| `docs/`, `app/docs/`    | Deploy runbook; cloud sync and import-format notes.                                   |
| `Dockerfile`, `docker/` | The app's production image (nginx).                                                   |

## Development

```bash
npm ci                       # at the repo root
npm ci --prefix server
cd app
npm ci --allow-remote=all    # the SheetJS tarball (xlsx) is a remote dependency
npm run dev        # http://localhost:5173
npm test           # unit and integration tests
npm run typecheck
npm run lint
npm run e2e        # end to end, against a production build (first: npx playwright install chromium)
```

`npm run screenshots -- <backup.json …>` (with `npm run dev` running) imports the given backups into a fresh browser profile, screenshots every page and dialog at phone sizes, and flags anything wider than the screen.

The app works fully on its own — everything is stored in the browser. To try cloud sync locally too, run the API alongside it; setup (including the Google OAuth client) is in [`app/docs/cloud-sync.md`](app/docs/cloud-sync.md).

```bash
cd server
npm run dev        # http://localhost:3001 — reads server/.env
```

To check the app on a phone on the same network: `npm run dev -- --host` in `app/`, then open the "Network" address it prints. (The camera needs a secure page, so test the scanner on the deployed site or over https.)

## Card data

`scripts/fetch-catalog.mjs` builds one catalog file per set from the swu-db.com API, keeping every printing and resolving each card's base number (its binder slot). `scripts/validate-catalog.mjs` checks it; in CI it also fails the refresh if any card would change binder slot. A scheduled workflow (`.github/workflows/update-sets.yml`) opens a pull request when the data changes.

Prices are not committed by CI: the production container refreshes them when it starts and every 24 hours.

The scanner's index is rebuilt by the same workflow whenever the card data changes, and lands in the same pull request. To rebuild it by hand: `cd app && npx tsx scripts/build-scan-index.ts` downloads any new card images (cached in `~/.cache/swu-organizer/card-art`), fingerprints every printing, writes `app/public/scan-data/`, and self-tests recognition — it fails if accuracy drops below 95%. If that self-test fails in CI, the pull request keeps the old index and says so, and the run ends red.

```bash
npm ci                     # at the repo root
npm run catalog:build      # rebuild app/public/sets
npm run catalog:validate
npm test                   # pipeline tests
```

## Deployment

`docker-compose.yml` runs two containers behind Traefik on one host: the app (`Dockerfile`, nginx on port 8080) and the API (`server/Dockerfile`, port 3001, SQLite on a mounted volume). Traefik sends `/api` to the API and everything else to the app. Settings are the stack's environment variables in Portainer; to run compose by hand, put them in a `.env` next to the compose file (template: `.env.example`).

There are two Portainer stacks. **Beta** (`swu-beta.mattyflix.com`) tracks `main`: every merge publishes the image to Docker Hub and CI calls the beta stack's webhook, so it redeploys within minutes, against its own copy of the data. **Production** is pinned to a release tag (`vX.Y.Z`) and changes only when that tag is promoted by hand, so a merge never reaches it on its own.

Full steps — everyday deploys, snapshots, promoting a release tag, rolling back: [`docs/deploy.md`](docs/deploy.md).

`.github/workflows/docker-publish.yml` publishes the app image on every push to `main` and every release tag (each promotion gets a tag and a GitHub Release), and `.github/workflows/checks.yml` runs every type check, lint and test on pull requests.

## Legal

This is an **unofficial fan project**. It is not affiliated with or endorsed by Lucasfilm Ltd., Disney, Fantasy Flight Games, or Asmodee.

“Star Wars” and all related properties are © & ™ Lucasfilm Ltd. “Star Wars: Unlimited” is © & ™ Fantasy Flight Games / Asmodee.

This repository contains **factual card metadata** (names, numbers, sets, aspects, types) for organizational purposes, and no card art, rules text or logos. The scanner's index holds compact numeric fingerprints computed from card images, not the images themselves. The app **displays card images** loaded at view time from swu-db.com's image CDN (through the site's own proxy, cached in your browser); they are not stored in or redistributed by this project. If you are a rights holder and have concerns, please contact **matt.grochocinski@gmail.com**.

## License

- **Code:** **PolyForm Noncommercial 1.0.0** — non-commercial use, modification, and redistribution allowed **with attribution**. Commercial use requires prior permission.

For commercial licensing or questions, email **matt.grochocinski@gmail.com**.

## Contributing

Issues and PRs welcome. Please keep changes focused and include screenshots for UI changes.
