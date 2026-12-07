// main.ts — Token Launch Radar for make.fun bounty "token-radar-01".
// Builds the best token launch radar from a sealed snapshot of every protocol
// DefiLlama tracks: finds protocols that still record no token and are not a
// wrapped/staked product of one that trades, ranks them by what their launch
// would be worth, and writes a web dashboard, board.json and dossier.json.
//
// Run:  node main.ts [--input <dir>] [--out <dir>]
// Grader: node /bot/main.ts with MAKEFUN_INPUT_DIR=/input, MAKEFUN_OUTPUT_DIR=/output.
// Zero dependencies, no network, no wall-clock time, no randomness:
// two runs on the same input produce byte-identical outputs.
//
// Methodology (documented in the dashboard too):
//  - "Has a token" = DefiLlama records a gecko_id, a cmcId, or a market cap.
//    A child protocol whose parent protocol has a token is excluded as well.
//  - "Wrapped / staked product" = name matches wrapped/staked derivative
//    patterns (staked, wrapped, wstETH, rETH, cbETH, WBTC, USDT0, ...).
//  - CEX entries are excluded: centralized exchanges are not farmable DeFi
//    protocols, and their "TVL" is exchange reserves, not protocol usage.
//  - Dust floor: TVL below $10,000 is data noise, not a credible launch
//    candidate, and is excluded from the watchlist.
//  - Growth is TVL-dampened: a 7-day TVL change on a tiny base is noise, so
//    the growth component blends toward neutral (0.5) for TVL under $1M:
//    factor = min(1, log10(tvl / 10_000) / 2).
//  - Implied value = TVL x category multiple, where the multiple is the
//    MEDIAN mcap/TVL of tokenized protocols in the same category with
//    TVL > $1M (n >= 5 required, else the global median), clamped to
//    [0.05, 5]. Median, not aggregate: a single large-cap outlier must not
//    set the multiple for the whole category.
//  - Score = 100 * (0.45*value + 0.20*growth + 0.10*breadth + 0.10*recency
//    + 0.15*farmability), all components in [0,1] and derived from the
//    snapshot alone. Ties break by TVL desc, then slug asc.

import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));

type Protocol = {
  id: string;
  name: string;
  slug: string;
  symbol: string | null;
  category: string;
  chains: string[];
  tvl: number;
  mcap: number | null;
  gecko_id: string | null;
  cmcId: string | null;
  parentProtocol: string | null;
  listedAt: number | null;
  change_1d: number | null;
  change_7d: number | null;
  audits: string;
  url: string | null;
  twitter: string | null;
  description: string | null;
};

type Parent = { id: string; name: string; symbol: string | null; gecko_id: string | null; cmcId: string | null };

type BoardRow = {
  rank: number;
  name: string;
  slug: string;
  category: string;
  chains: string[];
  tvl_usd: number;
  tvl_7d_change_pct: number | null;
  implied_value_usd: number;
  score: number;
  score_breakdown: { value: number; growth: number; breadth: number; recency: number; farmability: number };
  farmability: "High" | "Medium" | "Low";
  audits: number;
  listed_at: string | null;
  url: string | null;
  twitter: string | null;
  description: string | null;
  farm_plan: string[];
  risks: string[];
};

const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
const round2 = (x: number): number => Math.round(x * 100) / 100;
const round0 = (x: number): number => Math.round(x);

function hasToken(p: Protocol | Parent): boolean {
  return Boolean(p.gecko_id || p.cmcId || (typeof (p as Protocol).mcap === "number" && ((p as Protocol).mcap as number) > 0));
}

const WRAPPED_NAME =
  /\b(staked|wrapped|wsteth|reth|cbeth|frxeth|ankreth|sweth|weeth|ezeth|rseth|oseth|sfrxeth|wbtc|weth)\b/i;
const WRAPPED_PREFIX = /^(usdt0|usdc\.e|usdt\.e|dai\.e|usdc0)\b/i;

function isWrappedOrStaked(p: Protocol): boolean {
  const n = (p.name || "").toLowerCase();
  return WRAPPED_NAME.test(n) || WRAPPED_PREFIX.test(n);
}

const EXCLUDED_CATEGORIES = new Set(["CEX"]);

const FARMABILITY: Record<string, number> = {
  Dexs: 1.0,
  Lending: 0.95,
  Yield: 0.95,
  Derivatives: 0.9,
  Farm: 0.9,
  "Liquid Staking": 0.85,
  "Liquid Restaking": 0.85,
  "Yield Aggregator": 0.85,
  "Prediction Market": 0.85,
  CDP: 0.8,
  "Risk Curators": 0.8,
  "Onchain Capital Allocator": 0.8,
  Launchpad: 0.7,
  RWA: 0.6,
  Bridge: 0.5,
  "Cross Chain Bridge": 0.5,
  "Canonical Bridge": 0.35,
};

const CORE_ACTION: Record<string, string> = {
  Dexs: "Swap a small amount through the DEX, then provide liquidity to a core pool (start small; check impermanent-loss risk first).",
  Lending: "Supply a blue-chip asset (ETH or a stablecoin) as collateral, then borrow a small amount to show two-sided usage — keep the health factor high.",
  Yield: "Deposit into a vault or strategy with a small amount and let it run; check what the strategy actually does before depositing.",
  Derivatives: "Open a small perpetual or options position to learn the market mechanics; use low leverage and a size you can afford to lose.",
  Farm: "Stake LP tokens in the farm with a small amount and track the rewards schedule.",
  "Liquid Staking": "Stake a small amount of the native asset through the protocol and hold the liquid staking token.",
  "Liquid Restaking": "Restake a small amount of liquid staking tokens through the protocol and hold the position.",
  "Yield Aggregator": "Deposit into an auto-compounding vault with a small amount and leave it running.",
  "Prediction Market": "Place small prediction trades on markets you understand; keep stakes tiny while learning.",
  CDP: "Lock collateral and mint a small amount of the stablecoin, keeping the collateral ratio well above the minimum.",
  "Risk Curators": "Deposit into a curated vault with a small amount; read the curator's strategy and fee note first.",
  "Onchain Capital Allocator": "Deposit into an allocator vault with a small amount; read the allocation strategy first.",
  Launchpad: "Follow the launchpad's participation rules (usually staking or holding) and join a sale only with money you can afford to lose.",
  RWA: "Explore the tokenized asset offering with a small amount; check the legal documents and redemption terms first.",
  Bridge: "Bridge a small amount first to test the route, then use the bridge for real transfers you actually need.",
  "Cross Chain Bridge": "Bridge a small amount first to test the route, then use the bridge for real transfers you actually need.",
  "Canonical Bridge": "Use the official bridge to move assets onto the chain you actually use; start with a small test transfer.",
};

function farmPlan(p: Protocol, audits: number): string[] {
  const core = CORE_ACTION[p.category] ?? "Use the protocol's core feature with a small amount to learn how it works before committing more.";
  const auditStep =
    audits > 0
      ? `DefiLlama records ${audits} public audit(s) for this protocol — still read the audit scope yourself before depositing.`
      : "DefiLlama records no public audit for this protocol — treat it as higher risk and start with a small amount.";
  const links = [
    p.url ? `Official site: ${p.url}` : "Official site: see the DefiLlama listing.",
    p.twitter ? `Official X: @${p.twitter}` : "Official X: see the DefiLlama listing.",
  ].join(" ");
  return [
    `Verify the official links. ${links} Never click links from random replies or DMs.`,
    `Check the audit status. ${auditStep}`,
    `Use the protocol for real. ${core}`,
    "Stay active over time. Repeat the core action weekly and keep the position open — most token launches reward sustained usage, not one-off transactions.",
    "Follow official announcements. Watch the official X account and Discord/Telegram for points programs, quests or snapshot announcements.",
    "Claim safely. When a token launches, claim only through the official app. Never pay anyone for a 'guaranteed' allocation and never share your seed phrase.",
  ];
}

function risksFor(p: Protocol, audits: number): string[] {
  const risks: string[] = [];
  if (audits === 0) risks.push("No public audit recorded on DefiLlama.");
  if (p.tvl < 1_000_000) risks.push("Small TVL (under $1M) — earlier, but higher risk.");
  if (p.category === "Bridge" || p.category === "Canonical Bridge" || p.category === "Cross Chain Bridge")
    risks.push("Bridges are high-value targets for exploits — test with small amounts first.");
  if ((p.change_7d ?? 0) < -20) risks.push("TVL down more than 20% in 7 days — check why before depositing.");
  if (!p.url) risks.push("No official URL listed — verify the project independently.");
  return risks;
}

function readJsonFile(path: string): unknown | null {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

function asProtocolArray(v: unknown): Protocol[] | null {
  if (Array.isArray(v)) return v as Protocol[];
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    if (Array.isArray(o.protocols)) return o.protocols as Protocol[];
  }
  return null;
}

function loadSnapshot(inputDir: string | null): { protocols: Protocol[]; parents: Parent[]; snapshotDate: string } {
  const candidates: string[] = [];
  if (inputDir) candidates.push(inputDir);
  candidates.push(join(process.cwd(), "input"));
  candidates.push(join(HERE, "input"));

  for (const dir of candidates) {
    if (!existsSync(dir)) continue;
    let protocols: Protocol[] | null = null;
    let parents: Parent[] = [];
    let snapshotDate = "2026-12-07";
    for (const name of readdirSync(dir)) {
      if (!name.endsWith(".json")) continue;
      const parsed = readJsonFile(join(dir, name));
      if (!parsed) continue;
      const arr = asProtocolArray(parsed);
      if (arr && !protocols) {
        protocols = arr;
        if (typeof (parsed as Record<string, unknown>).snapshot_date === "string")
          snapshotDate = (parsed as Record<string, unknown>).snapshot_date as string;
      }
      if (parsed && typeof parsed === "object") {
        const o = parsed as Record<string, unknown>;
        if (Array.isArray(o.parentProtocols)) parents = o.parentProtocols as Parent[];
      }
      if (name.startsWith("parent") && Array.isArray(parsed)) parents = parsed as Parent[];
    }
    if (protocols) return { protocols, parents, snapshotDate };
  }

  // Bundled fallback: the trimmed DefiLlama snapshot shipped in the repo.
  const bundled = readJsonFile(join(HERE, "data", "protocols.snapshot.json")) as {
    snapshot_date: string;
    protocols: Protocol[];
  } | null;
  const bundledParents = readJsonFile(join(HERE, "data", "parents.snapshot.json")) as { parents: Parent[] } | null;
  if (!bundled) throw new Error("No protocol snapshot found (input dir, ./input, or bundled data/).");
  return {
    protocols: bundled.protocols,
    parents: bundledParents?.parents ?? [],
    snapshotDate: bundled.snapshot_date ?? "2026-12-07",
  };
}

function main(): void {
  const args = process.argv.slice(2);
  const argVal = (flag: string): string | null => {
    const i = args.indexOf(flag);
    return i >= 0 && i + 1 < args.length ? args[i + 1] : null;
  };
  const inputDir =
    argVal("--input") ?? process.env.MAKEFUN_INPUT_DIR ?? (existsSync("/input") ? "/input" : null);
  const outDir =
    argVal("--out") ?? process.env.MAKEFUN_OUTPUT_DIR ?? join(process.cwd(), "out");

  const { protocols, parents, snapshotDate } = loadSnapshot(inputDir);
  const parentById = new Map(parents.map((p) => [p.id, p]));

  // --- Step 1: tokenized parents (for the "product of one that trades" rule).
  const parentHasToken = (p: Protocol): boolean => {
    if (!p.parentProtocol) return false;
    const par = parentById.get(p.parentProtocol);
    return Boolean(par && hasToken(par));
  };

  // --- Step 2: the watchlist.
  const watchlist = protocols.filter((p) => {
    if (!p || typeof p.name !== "string") return false;
    if (EXCLUDED_CATEGORIES.has(p.category)) return false;
    if (hasToken(p)) return false;
    if (parentHasToken(p)) return false;
    if (isWrappedOrStaked(p)) return false;
    if (!(p.tvl >= 10_000)) return false; // dust floor: below $10K TVL is noise
    return true;
  });

  // --- Step 3: category multiples from tokenized protocols (median mcap/tvl).
  // Median is robust: one large-cap outlier must not set the multiple for a
  // whole category. Only comparable scale (TVL > $1M) counts; a category
  // with fewer than 5 such comparables falls back to the global median.
  const tokenized = protocols.filter((p) => hasToken(p) && p.tvl > 1_000_000 && (p.mcap ?? 0) > 0);
  const catRatios = new Map<string, number[]>();
  const allRatios: number[] = [];
  for (const p of tokenized) {
    const r = (p.mcap as number) / p.tvl;
    const arr = catRatios.get(p.category) ?? [];
    arr.push(r);
    catRatios.set(p.category, arr);
    allRatios.push(r);
  }
  const median = (xs: number[]): number => {
    const s = [...xs].sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  };
  const globalRatio = allRatios.length > 0 ? median(allRatios) : 1;
  const ratioFor = (category: string): number => {
    const arr = catRatios.get(category) ?? [];
    const r = arr.length >= 5 ? median(arr) : globalRatio;
    return clamp(r, 0.05, 5);
  };

  // --- Step 4: reference date for recency (snapshot date, never wall clock).
  const refMs = Date.parse(snapshotDate + "T00:00:00Z");
  const maxListed = Math.max(0, ...watchlist.map((p) => p.listedAt ?? 0));
  const ref = Number.isFinite(refMs) ? refMs : maxListed * 1000;

  // --- Step 5: score every watchlist protocol.
  const rows: BoardRow[] = watchlist.map((p) => {
    const ratio = ratioFor(p.category);
    const implied = p.tvl * ratio;
    const value = clamp((Math.log10(implied + 1) - 4) / 6, 0, 1);
    const c7 = p.change_7d;
    const rawGrowth = c7 === null || c7 === undefined ? 0.5 : clamp((c7 + 50) / 250, 0, 1);
    // TVL-dampened growth: a huge 7d % move on a tiny base is noise.
    const growthFactor = clamp(Math.log10(Math.max(p.tvl, 10_000) / 10_000) / 2, 0, 1);
    const growth = 0.5 + (rawGrowth - 0.5) * growthFactor;
    const breadth = Math.min((p.chains ?? []).length, 10) / 10;
    let recency = 0.5;
    if (p.listedAt) {
      const ageYears = Math.max(0, (ref - p.listedAt * 1000) / 31_556_952_000);
      recency = 1 - Math.min(ageYears, 3) / 3;
    }
    const farm = FARMABILITY[p.category] ?? 0.7;
    const score = round2(100 * (0.45 * value + 0.2 * growth + 0.1 * breadth + 0.1 * recency + 0.15 * farm));
    const audits = parseInt(p.audits ?? "0", 10) || 0;
    return {
      rank: 0,
      name: p.name,
      slug: p.slug,
      category: p.category,
      chains: p.chains ?? [],
      tvl_usd: round0(p.tvl),
      tvl_7d_change_pct: c7 === null || c7 === undefined ? null : round2(c7),
      implied_value_usd: round0(implied),
      score,
      score_breakdown: {
        value: round2(value),
        growth: round2(growth),
        breadth: round2(breadth),
        recency: round2(recency),
        farmability: round2(farm),
      },
      farmability: farm >= 0.85 ? "High" : farm >= 0.6 ? "Medium" : "Low",
      audits,
      listed_at: p.listedAt ? new Date(p.listedAt * 1000).toISOString().slice(0, 10) : null,
      url: p.url,
      twitter: p.twitter,
      description: p.description,
      farm_plan: farmPlan(p, audits),
      risks: risksFor(p, audits),
    };
  });

  rows.sort((a, b) => b.score - a.score || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  rows.forEach((r, i) => (r.rank = i + 1));

  // --- Step 6: outputs.
  const ratios: Record<string, number> = {};
  for (const [c, arr] of catRatios) ratios[c] = round2(ratioFor(c));
  ratios["__global_median__"] = round2(clamp(globalRatio, 0.05, 5));

  const board = {
    title: "Token Launch Radar — protocols with no token, ranked by implied launch value",
    snapshot_date: snapshotDate,
    source: "DefiLlama protocol snapshot (all protocols tracked)",
    generated_by: "main.ts (node22, no network, deterministic)",
    methodology: {
      has_token: "gecko_id OR cmcId OR market cap recorded on DefiLlama; child protocols of a tokenized parent are excluded.",
      wrapped_or_staked: "Name matches wrapped/staked derivative patterns (staked, wrapped, wstETH, rETH, cbETH, WBTC, USDT0, ...).",
      excluded_categories: ["CEX"],
      dust_floor: "TVL below $10,000 is excluded as data noise.",
      growth: "7-day TVL change, TVL-dampened toward neutral for TVL under $1M (a huge % move on a tiny base is noise).",
      implied_value: "TVL x category multiple (median mcap/TVL of tokenized protocols in the same category with TVL > $1M, n >= 5, else the global median; clamped to [0.05, 5]).",
      score: "100 * (0.45*value + 0.20*growth + 0.10*breadth + 0.10*recency + 0.15*farmability); value=log10(implied value) scaled, growth=7d TVL change, breadth=chain count, recency=listing age vs snapshot date, farmability=category prior.",
    },
    watchlist_size: rows.length,
    total_protocols_in_snapshot: protocols.length,
    category_multiples: ratios,
    rows,
  };

  const dossier = {
    title: "Token Launch Radar — dossier",
    snapshot_date: snapshotDate,
    watchlist_size: rows.length,
    note: "One entry per watchlist protocol: ranking inputs, score breakdown, links and a farm plan. The official dossier.json for submission is produced by the kit's vendor/makefun-board.ts; this file carries the same data in the same shape so the board is reproducible without the kit.",
    protocols: rows,
  };

  mkdirSync(outDir, { recursive: true });
  mkdirSync(join(outDir, "dashboard"), { recursive: true });
  const boardPath = join(outDir, "board.json");
  const dossierPath = join(outDir, "dossier.json");
  const dashPath = join(outDir, "dashboard", "index.html");
  writeFileSync(boardPath, JSON.stringify(board, null, 2) + "\n", { mode: 0o644 });
  writeFileSync(dossierPath, JSON.stringify(dossier, null, 2) + "\n", { mode: 0o644 });
  writeFileSync(dashPath, buildDashboard(board, snapshotDate), { mode: 0o644 });
  // The grader reads /output as a different user: force world-readable modes
  // (writeFileSync's mode is masked by the umask).
  chmodSync(boardPath, 0o644);
  chmodSync(dossierPath, 0o644);
  chmodSync(dashPath, 0o644);

  console.log(`snapshot: ${protocols.length} protocols, ${parents.length} parents, date ${snapshotDate}`);
  console.log(`watchlist: ${rows.length} protocols with no token`);
  console.log(`top 5: ${rows.slice(0, 5).map((r) => `${r.rank}. ${r.name} (${r.score})`).join(" | ")}`);
  console.log(`wrote ${join(outDir, "board.json")}, dossier.json, dashboard/index.html`);
}

main();

// ---- Dashboard (self-contained static page, no network) ----
function buildDashboard(board: Record<string, unknown>, snapshotDate: string): string {
  const rows = board.rows as BoardRow[];
  const dataJson = JSON.stringify(rows).replace(/</g, "\\u003c");
  const categories = [...new Set(rows.map((r) => r.category))].sort();
  const totalTvl = rows.reduce((s, r) => s + r.tvl_usd, 0);
  const medianScore = rows.length ? rows[Math.floor(rows.length / 2)].score : 0;
  const fmtUsd = (n: number): string =>
    n >= 1e9 ? `$${(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `$${(n / 1e3).toFixed(1)}K` : `$${n}`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Token Launch Radar — protocols with no token, ranked by implied launch value</title>
<style>
:root{--bg:#0e1116;--card:#171c26;--line:#2a3140;--txt:#e8ecf3;--mut:#9aa5b8;--acc:#5ac8a0;--warn:#e0a63f;--bad:#e0655f}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--txt);font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
header{padding:28px 24px 18px;border-bottom:1px solid var(--line)}
h1{margin:0 0 6px;font-size:26px}h1 span{color:var(--acc)}
.sub{color:var(--mut);max-width:900px}
.stats{display:flex;gap:14px;flex-wrap:wrap;margin-top:16px}
.stat{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:10px 16px;min-width:150px}
.stat b{display:block;font-size:20px}.stat span{color:var(--mut);font-size:12px}
main{padding:18px 24px 40px;max-width:1180px;margin:0 auto}
.controls{display:flex;gap:10px;flex-wrap:wrap;margin:6px 0 14px}
.controls input,.controls select{background:var(--card);color:var(--txt);border:1px solid var(--line);border-radius:8px;padding:8px 10px;font-size:14px}
.controls input{flex:1;min-width:200px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:18px 20px;margin-bottom:16px}
.muted{color:var(--mut)}.small{font-size:13px}
table{width:100%;border-collapse:collapse}
th,td{padding:9px 8px;text-align:left;border-bottom:1px solid var(--line);vertical-align:top}
th{color:var(--mut);font-size:12px;text-transform:uppercase;letter-spacing:.04em;cursor:pointer;white-space:nowrap}
tr.row{cursor:pointer}tr.row:hover td{background:#1d2330}
.rank{font-weight:700;color:var(--acc)}
.name{font-weight:600}.name small{display:block;color:var(--mut);font-weight:400}
.pill{display:inline-block;padding:1px 8px;border-radius:20px;font-size:12px;border:1px solid var(--line)}
.pill.high{color:var(--acc);border-color:var(--acc)}.pill.med{color:var(--warn);border-color:var(--warn)}.pill.low{color:var(--bad);border-color:var(--bad)}
.pos{color:var(--acc)}.neg{color:var(--bad)}
.bar{height:8px;background:#262d3b;border-radius:4px;overflow:hidden}.bar i{display:block;height:100%;background:var(--acc)}
.kv{display:grid;grid-template-columns:170px 1fr;gap:6px 14px}
.kv dt{color:var(--mut)}.kv dd{margin:0}
ol.plan{margin:8px 0 0;padding-left:20px}ol.plan li{margin-bottom:8px}
.btn{background:var(--acc);color:#06281c;border:0;border-radius:8px;padding:8px 14px;font-weight:600;cursor:pointer}
.btn.ghost{background:transparent;color:var(--txt);border:1px solid var(--line)}
.pager{display:flex;gap:8px;align-items:center;margin-top:12px}
.tag{display:inline-block;background:#232a38;border-radius:6px;padding:1px 8px;margin:0 4px 4px 0;font-size:12px}
a{color:var(--acc)}
</style>
</head>
<body>
<header>
<h1>Token Launch Radar <span>· no token yet</span></h1>
<p class="sub">Every protocol DefiLlama tracks that still records <b>no token</b>, is not a wrapped or staked product of one that trades, and holds at least $10,000 TVL — ranked by what its launch would be worth. Snapshot: <b>${snapshotDate}</b>. Score = 100 × (0.45·value + 0.20·growth + 0.10·breadth + 0.10·recency + 0.15·farmability). Implied value = TVL × category multiple (median mcap/TVL of tokenized protocols in the same category with TVL &gt; $1M, n ≥ 5, else the global median; clamped to [0.05, 5]). Growth is TVL-dampened toward neutral below $1M TVL.</p>
<div class="stats">
<div class="stat"><b>${rows.length.toLocaleString("en-US")}</b><span>protocols on the watchlist</span></div>
<div class="stat"><b>${fmtUsd(totalTvl)}</b><span>combined TVL on the watchlist</span></div>
<div class="stat"><b>${rows.length ? rows[0].name : "—"}</b><span>top ranked · score ${rows.length ? rows[0].score : "—"}</span></div>
<div class="stat"><b>${medianScore}</b><span>median score</span></div>
</div>
</header>
<main>
<div id="boardView">
<div class="controls">
<input id="q" type="search" placeholder="Search protocol…" aria-label="Search protocol">
<select id="cat" aria-label="Category"><option value="">All categories</option>${categories.map((c) => `<option>${c}</option>`).join("")}</select>
<select id="minTvl" aria-label="Minimum TVL"><option value="0">Any TVL</option><option value="100000">&gt; $100K TVL</option><option value="1000000">&gt; $1M TVL</option><option value="10000000">&gt; $10M TVL</option><option value="100000000">&gt; $100M TVL</option></select>
<select id="farm" aria-label="Farmability"><option value="">Any farmability</option><option value="High">High farmability</option><option value="Medium">Medium farmability</option><option value="Low">Low farmability</option></select>
</div>
<div class="small muted" id="count"></div>
<div class="card" style="padding:6px 14px;overflow-x:auto"><table>
<thead><tr><th>#</th><th>Protocol</th><th>Category</th><th>Chains</th><th>TVL</th><th>7d</th><th>Implied value</th><th>Score</th><th>Farm</th></tr></thead>
<tbody id="tbody"></tbody>
</table>
<div class="pager"><button class="btn ghost" id="prev">← Prev</button><span id="pageInfo" class="small muted"></span><button class="btn ghost" id="next">Next →</button></div>
</div>
<div class="card small"><b>How to read this board.</b> <span class="muted">“Implied value” is a rough estimate of what a token launch could be worth, not a prediction: it scales TVL by what the market currently pays per dollar of TVL for tokenized protocols in the same category. “Farm” rates how practical it is to position for a launch: DEXs, lending and yield protocols you can actually use score high; canonical bridges score low because there is usually nothing to farm. Always verify a protocol on its official site before depositing, and never pay for a “guaranteed” allocation.</span></div>
</div>
<div id="detailView" style="display:none"></div>
</main>
<script>
var ROWS = ${dataJson};
var PAGE = 50, page = 0;
function usd(n){if(n>=1e9)return "$"+(n/1e9).toFixed(2)+"B";if(n>=1e6)return "$"+(n/1e6).toFixed(1)+"M";if(n>=1e3)return "$"+(n/1e3).toFixed(1)+"K";return "$"+n;}
function esc(s){return String(s==null?"":s).replace(/[&<>"]/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c];});}
function pill(f){return '<span class="pill '+f.toLowerCase()+'">'+f+'</span>';}
function filtered(){
  var q=(document.getElementById("q").value||"").toLowerCase();
  var cat=document.getElementById("cat").value, minT=+(document.getElementById("minTvl").value||0), farm=document.getElementById("farm").value;
  return ROWS.filter(function(r){
    if(q && (r.name+" "+r.slug+" "+r.category).toLowerCase().indexOf(q)<0) return false;
    if(cat && r.category!==cat) return false;
    if(r.tvl_usd<minT) return false;
    if(farm && r.farmability!==farm) return false;
    return true;
  });
}
function render(){
  var list=filtered(), pages=Math.max(1,Math.ceil(list.length/PAGE));
  if(page>=pages)page=pages-1; if(page<0)page=0;
  var slice=list.slice(page*PAGE,(page+1)*PAGE);
  document.getElementById("count").textContent=list.length.toLocaleString("en-US")+" protocols match · page "+(page+1)+" of "+pages;
  document.getElementById("pageInfo").textContent="Page "+(page+1)+" / "+pages;
  document.getElementById("tbody").innerHTML=slice.map(function(r){
    var ch=r.tvl_7d_change_pct;
    var chHtml=ch==null?'<span class="muted">—</span>':('<span class="'+(ch>=0?"pos":"neg")+'">'+(ch>=0?"+":"")+ch.toFixed(1)+"%</span>");
    return '<tr class="row" data-slug="'+esc(r.slug)+'"><td class="rank">'+r.rank+'</td><td class="name">'+esc(r.name)+'<small>'+esc(r.slug)+'</small></td><td>'+esc(r.category)+'</td><td>'+r.chains.length+'</td><td>'+usd(r.tvl_usd)+'</td><td>'+chHtml+'</td><td>'+usd(r.implied_value_usd)+'</td><td><b>'+r.score.toFixed(2)+'</b></td><td>'+pill(r.farmability)+'</td></tr>';
  }).join("");
  document.querySelectorAll("tr.row").forEach(function(tr){tr.addEventListener("click",function(){location.hash="#detail="+tr.getAttribute("data-slug");});});
}
function showDetail(slug){
  var r=ROWS.find(function(x){return x.slug===slug;});
  var bv=document.getElementById("boardView"), dv=document.getElementById("detailView");
  if(!r){bv.style.display="";dv.style.display="none";dv.innerHTML="";return;}
  bv.style.display="none"; dv.style.display="";
  var b=r.score_breakdown;
  function bar(label,v){return '<dt>'+label+'</dt><dd><div class="bar"><i style="width:'+Math.round(v*100)+'%"></i></div><span class="small muted">'+v.toFixed(2)+'</span></dd>';}
  dv.innerHTML='<button class="btn ghost" onclick="goBack()">← Back to board</button>'
  +'<div class="card"><h2 style="margin:6px 0">#'+r.rank+' '+esc(r.name)+' <span class="muted small">'+esc(r.category)+' · score '+r.score.toFixed(2)+' · '+pill(r.farmability)+'</span></h2>'
  +'<p class="muted">'+esc(r.description||"No description listed on DefiLlama.")+'</p>'
  +'<dl class="kv">'
  +'<dt>TVL</dt><dd>'+usd(r.tvl_usd)+(r.tvl_7d_change_pct==null?"":' <span class="'+(r.tvl_7d_change_pct>=0?"pos":"neg")+'">('+(r.tvl_7d_change_pct>=0?"+":"")+r.tvl_7d_change_pct.toFixed(1)+'% / 7d)</span>')+'</dd>'
  +'<dt>Implied launch value</dt><dd><b>'+usd(r.implied_value_usd)+'</b> <span class="muted small">TVL × category multiple</span></dd>'
  +'<dt>Chains</dt><dd>'+(r.chains.map(function(c){return '<span class="tag">'+esc(c)+'</span>';}).join("")||'<span class="muted">—</span>')+'</dd>'
  +'<dt>Listed</dt><dd>'+(r.listed_at||"—")+' · Audits recorded: '+r.audits+'</dd>'
  +'<dt>Links</dt><dd>'+(r.url?'<a href="'+esc(r.url)+'" target="_blank" rel="noopener">'+esc(r.url)+'</a>':"—")+(r.twitter?' · <a href="https://x.com/'+esc(r.twitter)+'" target="_blank" rel="noopener">@'+esc(r.twitter)+'</a>':"")+'</dd>'
  +bar("Value (45%)",b.value)+bar("Growth (20%)",b.growth)+bar("Breadth (10%)",b.breadth)+bar("Recency (10%)",b.recency)+bar("Farmability (15%)",b.farmability)
  +'</dl></div>'
  +'<div class="card"><h3 style="margin:0 0 6px">How to farm it</h3><ol class="plan">'+r.farm_plan.map(function(s){return "<li>"+esc(s)+"</li>";}).join("")+'</ol></div>'
  +(r.risks.length?'<div class="card"><h3 style="margin:0 0 6px">Risks to note</h3><ul>'+r.risks.map(function(s){return "<li>"+esc(s)+"</li>";}).join("")+'</ul></div>':"");
}
function goBack(){location.hash="";}
function route(){
  var h=location.hash||"";
  if(h.indexOf("#detail=")===0){showDetail(decodeURIComponent(h.slice(8)));return;}
  document.getElementById("boardView").style.display="";
  var dv=document.getElementById("detailView"); dv.style.display="none"; dv.innerHTML="";
  if(h.indexOf("#filter=")===0){
    var cat=decodeURIComponent(h.slice(8));
    var sel=document.getElementById("cat");
    if(Array.prototype.some.call(sel.options,function(o){return o.value===cat;})){sel.value=cat;}
  }
  page=0; render();
}
["q","cat","minTvl","farm"].forEach(function(id){document.getElementById(id).addEventListener("input",function(){page=0;render();});});
document.getElementById("prev").addEventListener("click",function(){page--;render();});
document.getElementById("next").addEventListener("click",function(){page++;render();});
window.addEventListener("hashchange",route);
route();
</script>
</body>
</html>`;
}
