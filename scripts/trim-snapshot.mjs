// trim-snapshot.mjs — build the trimmed, repo-bundled DefiLlama snapshot.
// Usage: node scripts/trim-snapshot.mjs /tmp/protocols.json /tmp/config.json
// Reads the raw public DefiLlama API responses and writes only the fields
// main.ts needs into data/protocols.snapshot.json and data/parents.snapshot.json.
// Provenance: https://api.llama.fi/protocols and https://api.llama.fi/config,
// fetched 2026-12-07 (UTC). No credentials, no paid calls, no mutation of source.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const [protocolsPath, configPath] = process.argv.slice(2);
if (!protocolsPath || !configPath) {
  console.error("usage: node scripts/trim-snapshot.mjs <protocols.json> <config.json>");
  process.exit(1);
}

const protocols = JSON.parse(readFileSync(protocolsPath, "utf8"));
const config = JSON.parse(readFileSync(configPath, "utf8"));

const pickProtocol = (p) => ({
  id: p.id,
  name: p.name,
  slug: p.slug,
  symbol: p.symbol ?? null,
  category: p.category ?? "Unknown",
  chains: Array.isArray(p.chains) ? p.chains : [],
  tvl: typeof p.tvl === "number" ? p.tvl : 0,
  mcap: typeof p.mcap === "number" ? p.mcap : null,
  gecko_id: p.gecko_id ?? null,
  cmcId: p.cmcId ?? null,
  parentProtocol: p.parentProtocol ?? null,
  listedAt: typeof p.listedAt === "number" ? p.listedAt : null,
  change_1d: typeof p.change_1d === "number" ? p.change_1d : null,
  change_7d: typeof p.change_7d === "number" ? p.change_7d : null,
  audits: p.audits ?? "0",
  url: p.url ?? null,
  twitter: p.twitter ?? null,
  description: typeof p.description === "string" ? p.description.slice(0, 300) : null,
});

const pickParent = (p) => ({
  id: p.id,
  name: p.name,
  symbol: p.symbol ?? null,
  gecko_id: p.gecko_id ?? null,
  cmcId: p.cmcId ?? null,
});

const outProtocols = {
  snapshot_date: "2026-12-07",
  source: "DefiLlama public API (api.llama.fi/protocols + api.llama.fi/config)",
  fetched_at_utc: "2026-12-07T00:26:00Z",
  protocols: protocols.map(pickProtocol),
};
const outParents = {
  snapshot_date: "2026-12-07",
  source: "DefiLlama public API (api.llama.fi/config -> parentProtocols)",
  parents: (config.parentProtocols ?? []).map(pickParent),
};

mkdirSync(join(root, "data"), { recursive: true });
writeFileSync(join(root, "data", "protocols.snapshot.json"), JSON.stringify(outProtocols));
writeFileSync(join(root, "data", "parents.snapshot.json"), JSON.stringify(outParents));
console.log(`protocols: ${outProtocols.protocols.length}, parents: ${outParents.parents.length}`);
