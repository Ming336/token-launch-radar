# Test log — Token Launch Radar (token-radar-01)

Run on 2026-12-07. Environment: Linux, Node v24.22.1 (grader uses Node 22.18+;
the code is erasable TypeScript only — no enums, no parameter properties, no
namespaces — so it runs under Node 22's type stripping as well).

## 1. Full run against the sealed snapshot

```sh
node main.ts --input token-radar-01-kit/input --out out
```

- Exit code 0.
- `snapshot: 758 protocols, 0 parents, date 2026-11-14`
- `watchlist: 40 slugs, 160 early rows, 200 rows on the board`
- Top 5 by implied value: 1. Steakhouse Financial ($588.8M, score 66.64) ·
  2. Gauntlet ($337.3M, 65.46) · 3. Veda ($334.3M, 63.50) ·
  4. USDD ($225.7M, 55.85) · 5. Bittensor dTAO ($128.8M, 59.79)
- Wrote `out/board.json` (432,877 bytes), `out/dossier.json` (838,162 bytes),
  `out/dashboard/` (index.html + app.css + app.js + data.js, 407,460 bytes
  in all), `out/screenshots/` (3 images). All files mode 0644.

## 2. Determinism

Two consecutive runs into separate output dirs, then `sha256sum`: board.json,
dossier.json, index.html, app.css, app.js and data.js all byte-identical
(board.json `c7067514e049fa09998e424ea7a8ea2aa5fd23331fb28876941487ffbc0b7625`).

## 3. Gate checks (`scripts/check-gate.mjs`)

Replicates the kit's seven gate rows on a local output dir, plus a
no-tokenized-leaks check:

```sh
node scripts/check-gate.mjs token-radar-01-kit/input/snapshot.json out
```

All 10 checks pass: dashboard_files (4 files, 407,460 bytes), no http(s) in
any HTML attribute / CSS file / JS import specifier, board_file (200 rows),
board rows valid, sorted_by_value (ranks 1..200, implied value
non-increasing), coverage (all 40 watchlist slugs), farm_steps (every row
6 steps, each 20–600 chars, each with a cost and a time), screenshots
(3 images, within size and dimension caps), dossier_matches (byte-for-byte
what `buildDossier(out, { text_max_bytes: 65536 })` writes, 838,162 bytes
≤ 1.5 MiB), no tokenized leaks.

## 4. What the gate check caught (fixed 2026-12-07)

The first run against the sealed snapshot failed the entry in four ways;
all four are fixed in `main.ts` and verified by the checker above:

1. **Snapshot adapter.** The sealed snapshot uses `tvl_usd` / `mcap_usd`,
   `listed_at` dates, `change_7d` in percent and `as_of` — the program read
   `tvl` / `mcap` / `listedAt` and produced 0 board rows. `normalizeProtocol`
   now accepts both shapes. Note: `change_7d` is a percent in both shapes
   (the kit's snapshot doc says so; a fraction could never read −13.97),
   so it is never rescaled — an early ×100 version of the adapter was
   wrong and is gone.
2. **Token test missed the symbol.** The sealed snapshot records several
   tokenized protocols with a symbol but a null market cap and a null
   CoinGecko id (LayerZero V2 / ZRO, Ethena USDe / ENA, Aave V3 / AAVE);
   `hasToken` now checks gecko_id, cmcId, market cap **and** symbol.
   The same fix exposed a second bug: parent records carry DefiLlama's
   `"-"` placeholder for "no symbol", and `hasToken` read `"-"` as a token,
   so every child of a parent was excluded from the fallback board.
   Parents are now normalized (`"-"` → null) on load; the fallback board
   went from 191 rows (15 watchlist slugs missing) to 206 rows, all
   derived watchlist slugs covered.
3. **Ranking.** Rows were sorted by score, so implied values were not
   non-increasing with rank (`sorted_by_value` fails). Rows are now ranked
   by implied launch value, descending; score breaks ties.
4. **Board construction.** The old board took every qualifying protocol
   (538 rows), topped by exchange bridges (Coinbase Bridge, Binance
   Bitcoin) the house's own watchlist deliberately excludes. The board is
   now the snapshot's watchlist (40) plus the 160 strongest pre-token
   protocols below the $50M floor, by TVL — 200 rows.

Also fixed along the way: `farm_plan` renamed to `farm_steps` (the gate
reads `farm_steps`); the dashboard split into index.html + app.css +
app.js + data.js (the gate requires at least one .css and one .js file,
and the dossier's 64 KiB of text now shows the page's code whole plus the
first rows of its data, instead of cutting at the embedded data);
`dossier.json` is now built by the kit's `vendor/makefun-board.ts`
`buildDossier()`; the farm plan carries an explicit cost and time per
step; the "median score" stat is a real median of scores (was the middle
row's score, 40.34; now 43.93).

## 5. Fallback run (bundled DefiLlama snapshot, no --input)

```sh
node main.ts --out out-fallback
```

- Exit code 0; `snapshot: 9196 protocols, 1021 parents, date 2026-12-07`;
  derived watchlist 46 slugs, 160 early rows, 206 rows on the board;
  ranks, monotonic implied values and farm steps all valid; all 46
  derived watchlist slugs covered; no tokenized leaks.

## 6. Dashboard and screenshots

- `node --check` passes on `out/dashboard/app.js` and `data.js`.
- Rendered in headless Chromium via `scripts/shot.mjs` (CDP):
  board (`1280x1000`), detail (`#detail=steakhouse-financial`,
  `1280x1440`), filtered (`#filter=Dexs`, `1280x1000`).
- All three screenshots visually verified: stats, table, filters, score
  breakdown bars, farm plan (with cost and time per step) and risk notes
  all render; the Dexs filter shows 18 matching protocols; the detail
  view shows the full dossier for Steakhouse Financial.
- Note: plain `chrome --headless --screenshot` wrote no output in this VM;
  the CDP script is the working path (see `scripts/shot.mjs`). The detail
  shot is 1280x1440, not 1280x1600 — the gate caps the long side at 1440.

## 7. Known gaps (not test failures — steps for the submitter)

- The GitHub repo still holds the pre-fix files: `main.ts`, `README.md`,
  `vendor/makefun-board.ts`, `.makefun/owner.json`, `scripts/check-gate.mjs`,
  the three screenshots, `dashboard/` (4 files) and `out/` must be
  (re-)uploaded, and the repo About set (see README checklist).
- Transcripts bundle + `check` + submission are the top-level agent's
  steps: `bundle --dry-run` cannot run here because this directory is not
  a git repository — run it from a clone of the GitHub repo, passing the
  two subagent session files with `--session` (they pull in their parent
  session) and the Muse usage rows with `--muse-usage`. Submit with the
  kit's CLI before **2026-12-14 10:00 UTC**.
- A Solana keypair / wallet is required to sign the entry — the account
  `swift-falcon-55-3668` (wallet
  `7KL9rsBNZ3o3jGHSM8rAYgFTzvTCRXf5BjtdzJ4jANgm`) is already registered;
  its keypair file stays off GitHub.
