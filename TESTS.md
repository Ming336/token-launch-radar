# Test log — Token Launch Radar (token-radar-01)

Run on 2026-12-07. Environment: Linux, Node v24.22.1 (grader uses Node 22.18+;
the code is erasable TypeScript only — no enums, no parameter properties, no
namespaces — so it runs under Node 22's type stripping as well).

## 1. Full run

```sh
node main.ts --out ./out
```

- Exit code 0.
- `snapshot: 9196 protocols, 1021 parents, date 2026-12-07`
- `watchlist: 1516 protocols with no token`
- Top 5: 1. Steakhouse Financial (64.57) · 2. Gauntlet (63.11) · 3. Veda (62.40) ·
  4. Sentora Curator (61.30) · 5. RocketSwap Anubis V2 (60.40)
- Wrote `out/board.json` (5.7 MB), `out/dossier.json` (5.7 MB),
  `out/dashboard/index.html` (4.8 MB). All files mode 0644.

## 2. Determinism (run_deterministic)

Two consecutive runs into separate output dirs, then `sha256sum`:

```
08d2c93cac7c50f5c8127ae67e29dd39cd1091de236c3dbf66654a28c1174c2b  out/board.json
08d2c93cac7c50f5c8127ae67e29dd39cd1091de236c3dbf66654a28c1174c2b  out2/board.json
6d2278df27ded634f62b6b0d06114d9d3dba6cdcb6937ad4b65c74e153b90803  out/dashboard/index.html
6d2278df27ded634f62b6b0d06114d9d3dba6cdcb6937ad4b65c74e153b90803  out2/dashboard/index.html
```

Byte-identical. (Same result held for the earlier 3,085-row version.)

## 3. Board invariants (checked programmatically on `out/board.json`)

- 1,516 rows ≥ 100 required; the whole watchlist is covered.
- Ranks sequential 1..1516; scores sorted descending.
- Every row has a numeric `implied_value_usd` and a farm plan of ≥ 5 steps.
- No tokenized protocol leaks: Lido, Aave V3, Morpho Blue, LayerZero V2,
  Ethena USDe, WBTC, Binance CEX, Hyperliquid Bridge, Sky Lending,
  Binance staked ETH, USDT0, Uniswap V3, Compound V3, Maker, EigenLayer,
  Pendle, Jupiter, Kamino — all absent.
- Minimum TVL on the board is $10,017 (dust floor $10,000 applied);
  top-100 minimum TVL is $178,926.

## 4. Dashboard

- Extracted the inline `<script>` from `dashboard/index.html` and ran
  `node --check`: syntax OK (this caught one real bug — a nested quote in the
  detail view's back button — which was fixed and re-checked).
- Rendered in headless Chromium via `scripts/shot.mjs` (CDP):
  board, detail (`#detail=steakhouse-financial`), filtered (`#filter=Dexs`).
- All three screenshots visually verified: stats, table, filters, score
  breakdown bars, farm plan and risk notes all render; the Dexs filter shows
  891 matching protocols; the detail view shows the full dossier for
  Steakhouse Financial.
- Note: plain `chrome --headless --screenshot` wrote no output in this VM;
  the CDP script is the working path (see `scripts/shot.mjs`).

## 5. Known gaps (not test failures — steps for the submitter)

- `vendor/makefun-board.ts` / the kit's official `dossier.json`: the make.fun
  kit was not downloaded in this build (no account, no keypair, no submission
  were created). `main.ts` emits a `dossier.json` with the same data in the
  same shape; the official file must be regenerated with the kit at submit time.
- README badges still carry `{owner}` / `{repo}` / `{referral_code}`
  placeholders — filled in when the public GitHub repo is created.
- Transcripts bundle + submission + wallet signing are the submitter's steps
  (see README checklist). No account, wallet, or submission was created here.
