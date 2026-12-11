# Ledger and database v3 (design for #253)

Status: **decided with Matt on 2026-12-10** (see "Decisions" at the end). No code ships with this document.

## Why

Matt's rules for where cards live:

- A card in a deck is **housed**: the deck is its home.
- New cards are **unhoused** until put away. The app suggests the binder when there is a free slot or an upgrade, otherwise the bulk box.
- Of all the copies of a card, the best printings (up to the quota) go to the binder, unless a deck holds them.
- Removing a card from a binder (in an Edit mode) or from a deck (the minus button) **unhouses** it. It never drops it.
- The Binder tab is a read-only showcase. Editing there is a failsafe, not the way inventory is managed.

Today's model can't express this. Every owned copy has a home by construction, so a copy can't be unhoused. Each rule above needs one more stored fact. Adding them one at a time (`unhoused` next to `bulk`, and so on) builds a ledger by accident, with nothing checking that the numbers agree.

## Today (verified in code)

- `owned` (Dexie, `data/db.ts`): one row per printing with `count` (every copy) and `bulk` (the part in the box). The binder is `count − bulk − held`, derived.
- Decks: one JSON blob (`deckLibrary` row `library`). A built deck's copies are `pulledCards` with slug-keyed `variants` and `fromBulk`. There is no exact printing number, so promo aliases collapse (#215).
- Nothing checks that inventory and decks agree. The silent-Normal fallback in `applyConstruct` invents copies with no `owned` row.
- Writers of `owned`: `applyImport`, `inventory`, `spill`, `quickAdd`, `intake`, `bulk`, `pocket`, `assignHome` (#261, unmerged) and the sync pull. Writers of the deck library: `deckLibrary`, `applyImport`, `bulk`, `intake`, `assignHome`, the sync pull and `useDeckLibrary`.
- Sync: two independent resources. Inventory is `{ printingNumber: count }` per set, with `"059@bulk"` carrying the bulk part, merged three-way by delta (`syncMerge.mergeInventory`). The deck library merges deck by deck, newer `updatedAt` wins. The server stores both as opaque JSON; its inventory schema accepts any key with a non-negative integer.
- **Old clients:** an unknown inventory key makes `applyInventoryPayload` throw ("unknown printings"). The engine then refuses to record the version, so the device stays stale and retries. Nothing is corrupted, but that device stops syncing. An old client re-saving the deck library drops fields it doesn't know. There is no client-version check on the server today.
- Server migrations are at v3 (`shares`). A new table is v4, via `MIGRATIONS` in `server/src/db.ts`.

## Proposal

### 1. A location ledger, not a per-copy table

One row per **exact printing per home**, with a count:

```
ledger { id, setKey, num, home, count, updatedAt }
home = 'binder' | 'bulk' | 'unhoused' | 'deck:<deckId>:main' | 'deck:<deckId>:side'
id   = `${setKey}:${num}@${home}`
```

- **Invariant:** for each printing, the counts across homes add up to what you own. A checker (`domain/ledger.ts`, already started for #256) reports any printing that doesn't.
- **Every move is a transfer** between two rows in one transaction, so a copy can't vanish.
- **Exact printing** is the key, so promos, alt-art and Prestige are distinguishable. That covers Stage 3 of #253 and part of #215.
- **Not per-copy.** Individual copy identity would touch every file for little gain. Counts per home give the history and the check.

### 2. `owned` becomes a projection

Keep `owned` (`count`, `bulk`) as a read model, written by the same transaction as the ledger. The 40+ readers don't change on day one. Writers move to a small `data/ledger.ts`:

- `receive(printing, n)` lands copies in `unhoused` (Intake commits, imports).
- `move(printing, from, to, n)` is the only way a copy changes home.
- `remove(printing, n)` is the one explicit way to leave the collection (sold or given away), from the Unhoused list only.
- The rules engine (`pocketRoom`, `spillToBulk`, `quotaForCard`) stays. It **suggests** moves for unhoused copies and applies a bump when you confirm.

### 3. Decks (decided: contents live in the ledger)

The deck JSON keeps the recipe (what the list wants). The ledger holds what is physically in the deck's box, in rows `deck:<id>:main` and `deck:<id>:side`, written in the same transaction as the deck's edit. `pulledCards` becomes a cache the checker compares against.

**Main and sideboard are separate homes.** Today a deck's box is one list (`pulledCards`), and the sideboard is only included "if asked" (`deckBuild.ts`). Splitting them lets the donor logic ("Take from other built decks") treat the two differently: **sideboard copies are offered first**, main-deck copies last, and the donor list can show which is which. It also fits sideboards that come and go: a deck without one just has no `:side` rows.

### 4. Sync

- New resource `ledger`, per set, with the same three-way delta merge as inventory. Wire keys are `"<num>@<home>"`. Counts add, so two devices' moves never lose a copy.
- Server: migration v4 adds a `ledger` table shaped like `inventories` (`user_id, set_key, data_json, version, updated_at`). The existing repository code is reused.
- A deck edited on one device and moved copies on another can disagree. The checker catches it and puts the difference in `unhoused`. It never deletes.

### 5. Old clients

**Decided: hard cut.** Matt uses three devices (computer, laptop, phone). Before merging he closes the PWA on each, then reloads it once the new version is deployed. The alternative (dual-write, so old phones keep reading) is dropped.

- **Hard cut.** New clients send `x-swu-schema: 3`. When the server runs with `REQUIRE_SCHEMA=3`, it answers writes to `/api/inventories` and `/api/decks` without that header with `426`. Old phones keep their local data and show a stale sync status until they update. Before turning it on, I'd check how the sync engine handles a `426` (it must keep the queue and not retry destructively).

### 6. Migration (Dexie)

A new `version()` builds the ledger from today's data and is safe to run twice (it only runs when the ledger is empty):

- Per owned row, `bulk` becomes a `bulk` row. The remainder becomes `binder`, minus what decks hold.
- Per built deck, each `pulledCards` ref becomes `deck:<id>:main` rows (`:side` for sideboard cards, from the deck's own lists). Slug-keyed `variants` resolve to the owned printing of that slug. 
- Deck copies with no `owned` backing (the silent-Normal case) are **not** added as owned. They are written as ledger rows flagged `unverified`, kept out of the `owned` totals, and listed in a review list (the #256 list, reworded). Matt checks each one and confirms it ("Add to inventory") or fixes the deck. Nothing counts as owned until he does.
- Where several printings share a slug, the first owned one is used, and the choice goes in the same review list.
- Acceptance: for every card, total copies equal the old total, and binder, bulk and deck counts equal what the old derivation gave. The dry run happens on a beta copy of the prod snapshot.

### 7. Backup and history

- Backup format: `BACKUP_VERSION` 5 adds the ledger. v4 files still import, and build the ledger.
- A transfer log (`{at, op, printing, from, to, n, batchId}`) waits for #247, once the ledger is done. Because every move is a transfer, adding it later is a small change.

### 8. Adding cards without the camera

The Binder tab loses its write actions, and today the scanner isn't the only way in: the Binder view's search and pockets, the collection import and "Add to collection" on a deck are the others. After the change the first of those is gone, so **Intake gets a search box** (the existing card search, across every set). A chosen card becomes a line in a `manual` Intake batch, with a printing picker, reviewed and committed like a scan batch. Committed copies land in `unhoused`, and the Intake list suggests where each goes. This ships before the Binder goes read-only, so there is never a time without a way to add a one-off card.

## Staging

Each stage is its own PR on `main` and goes through beta first.

1. **Ledger under the hood.** Table, projection, migration, checker and `data/ledger.ts`; all nine `owned` writers moved onto it. **No UI change**, behaviour identical. Verified by the checker on beta.
2. **Sync and the schema gate.** The `ledger` resource, server migration v4, and the cut-over.
3. **Unhoused and manual add.** The Intake search box and the Intake list and badge read `unhoused`, with the suggestion and undo from #261. Deck minus and taking a deck apart move copies to `unhoused`.
4. **Binder read-only,** with an Edit toggle whose removals unhouse.
5. **Exact printings** in decks and the promo work (#215).
6. **History and undo** (#247), with the transfer log.

#256 and #261 become the small "deck holds a copy you don't have recorded" fix: one "Add to inventory" action. Their suggestion and undo code moves to stage 3.

## Data risk

**High** for stages 1 and 2: they change the stored shape and sync. For every stage:

- Snapshot the database before promoting to prod. Export a backup file from each device first, since a Dexie upgrade can't be undone on a device.
- Try each stage on beta with the prod snapshot, and check the invariant there before a release tag.
- Each stage is additive until the gate turns on.

## Decisions

1. **Old devices:** hard cut.
2. **Deck contents:** in the ledger, split into main and sideboard.
3. **Unmatched deck copies at migration:** flagged `unverified` and reviewed one by one; none counted as owned until confirmed.
4. **Transfer log:** waits for #247, after the ledger.
