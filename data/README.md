# Bundled snapshot data — provenance

These files are a trimmed copy of DefiLlama's **public** API responses, fetched
2026-12-07 (UTC), kept only so `main.ts` can run without network access:

- `protocols.snapshot.json` — from `https://api.llama.fi/protocols`
  (9,196 protocols), trimmed to the fields `main.ts` uses (id, name, slug,
  symbol, category, chains, tvl, mcap, gecko_id, cmcId, parentProtocol,
  listedAt, change_1d, change_7d, audits, url, twitter, description
  truncated to 300 chars). Snapshot date recorded inside the file: 2026-12-07.
- `parents.snapshot.json` — parent protocols from
  `https://api.llama.fi/config` → `parentProtocols` (1,021 parents), trimmed
  to id, name, symbol, gecko_id, cmcId. Used only to check whether a child
  protocol's parent has a token.

Rebuild them from fresh raw responses with:

```sh
node scripts/trim-snapshot.mjs <protocols.json> <config.json>
```

At grading time the sealed snapshot is supplied at `/input` and takes
precedence over these bundled files; they are a local fallback only.
