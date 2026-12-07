// check-gate.mjs — replicate the kit's seven gate checks on a local /output.
// Usage: node scripts/check-gate.mjs <snapshot.json> <out-dir>
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { buildDossier } from '../vendor/makefun-board.ts';

const [snapPath, outDir] = process.argv.slice(2);
const snap = JSON.parse(readFileSync(snapPath, 'utf8'));
const snapSlugs = new Set(snap.protocols.map((p) => p.slug));
const failures = [];
const ok = (name, cond, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!cond) failures.push(name);
};

// 1. dashboard_files
const dashDir = join(outDir, 'dashboard');
const dashFiles = [];
(function walk(dir, rel) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) walk(join(dir, e.name), p);
    else if (e.isFile()) dashFiles.push(p);
  }
})(dashDir, '');
const dashBytes = dashFiles.reduce((n, f) => n + statSync(join(dashDir, f)).size, 0);
const hasHtml = dashFiles.includes('index.html');
const hasCss = dashFiles.some((f) => f.endsWith('.css'));
const hasJs = dashFiles.some((f) => f.endsWith('.js'));
ok('dashboard_files', hasHtml && hasCss && hasJs && dashFiles.length <= 400 && dashBytes <= 4_194_304,
  `${dashFiles.length} files, ${dashBytes} bytes: ${dashFiles.join(', ')}`);
// URL scan: HTML attribute values, CSS files, JS import/require/dynamic-import specifiers
let urlOffender = null;
for (const f of dashFiles) {
  const text = readFileSync(join(dashDir, f), 'utf8');
  if (f.endsWith('.css') && /https?:\/\//.test(text)) { urlOffender = `${f} (css)`; break; }
  if (f.endsWith('.html')) {
    const attrs = [...text.matchAll(/(?:href|src|action|poster|cite|data|background)\s*=\s*["']([^"']*)["']/gi)].map((m) => m[1]);
    if (attrs.some((a) => /^https?:\/\//i.test(a))) { urlOffender = `${f} (html attr: ${attrs.find((a) => /^https?:\/\//i.test(a))})`; break; }
  }
  if (f.endsWith('.js')) {
    const specs = [...text.matchAll(/(?:import\s+[^'"]*?from\s*|import\s*\(\s*|require\s*\(\s*|export\s+[^'"]*?from\s*)['"]([^'"]+)['"]/g)].map((m) => m[1]);
    if (specs.some((s) => /^https?:\/\//i.test(s))) { urlOffender = `${f} (js import)`; break; }
  }
}
ok('dashboard_no_network_urls', urlOffender === null, urlOffender ?? 'none');

// 2. board_file
const boardBytes = statSync(join(outDir, 'board.json')).size;
const board = JSON.parse(readFileSync(join(outDir, 'board.json'), 'utf8'));
const rows = board.rows;
ok('board_file', Array.isArray(rows) && rows.length >= 100 && rows.length <= 4000 && boardBytes <= 8 * 1024 * 1024,
  `${rows.length} rows, ${boardBytes} bytes`);
let rowIssue = null;
for (const r of rows) {
  if (!snapSlugs.has(r.slug)) { rowIssue = `${r.slug} not in snapshot`; break; }
  if (typeof r.name !== 'string' || !r.name) { rowIssue = `${r.slug} has no name`; break; }
  if (!Number.isSafeInteger(r.rank) || r.rank <= 0) { rowIssue = `${r.slug} bad rank`; break; }
  if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 1e14) { rowIssue = `${r.slug} bad implied value`; break; }
  if (!Array.isArray(r.farm_steps)) { rowIssue = `${r.slug} has no farm_steps`; break; }
}
ok('board_rows_valid', rowIssue === null, rowIssue ?? `${rows.length} rows valid`);

// 3. sorted_by_value
const byRank = [...rows].sort((a, b) => a.rank - b.rank);
const ranksOk = byRank.every((r, i) => r.rank === i + 1);
const mono = byRank.every((r, i) => i === 0 || r.implied_value_usd <= byRank[i - 1].implied_value_usd);
const allSame = rows.length >= 2 && byRank[0].implied_value_usd === byRank[byRank.length - 1].implied_value_usd;
ok('sorted_by_value', ranksOk && mono && !allSame,
  `ranks 1..${rows.length}: ${ranksOk}, non-increasing implied: ${mono}, all same: ${allSame}`);

// 4. coverage
const have = new Set(rows.map((r) => r.slug));
const missing = snap.watchlist.filter((s) => !have.has(s));
ok('coverage', missing.length === 0, missing.length ? `missing: ${missing.join(', ')}` : `all ${snap.watchlist.length} watchlist slugs covered`);

// 5. farm_steps
let farmIssue = null;
for (const r of rows) {
  const steps = r.farm_steps;
  if (steps.length < 3 || steps.length > 12) { farmIssue = `${r.slug} has ${steps.length} steps`; break; }
  for (const s of steps) {
    const t = s.trim();
    if (t.length < 20 || t.length > 600) { farmIssue = `${r.slug} step of ${t.length} chars`; break; }
  }
  if (farmIssue) break;
}
ok('farm_steps', farmIssue === null, farmIssue ?? 'all rows 3-12 steps of 20-600 chars');

// 6. screenshots
const shotsDir = join(outDir, 'screenshots');
const shots = readdirSync(shotsDir, { withFileTypes: true }).filter((e) => e.isFile() && !e.name.startsWith('.')).map((e) => e.name);
let shotIssue = null;
const { PNG } = await import('node:zlib').catch(() => ({}));
for (const name of shots) {
  const buf = readFileSync(join(shotsDir, name));
  if (buf.length > 524_288) { shotIssue = `${name} is ${buf.length} bytes`; break; }
  if (buf[0] !== 0x89 || buf[1] !== 0x50) { shotIssue = `${name} is not a PNG`; break; }
  const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
  const long = Math.max(w, h), short = Math.min(w, h);
  if (long > 1440 || short < 800) { shotIssue = `${name} is ${w}x${h}`; break; }
}
ok('screenshots', shots.length >= 3 && shots.length <= 4 && shotIssue === null,
  `${shots.length} images${shotIssue ? `: ${shotIssue}` : ''}`);

// 7. dossier_matches (exactly the gate's call)
const dossier = readFileSync(join(outDir, 'dossier.json'));
const rebuilt = buildDossier(outDir, { text_max_bytes: 65_536 });
ok('dossier_matches', Buffer.compare(dossier, Buffer.from(rebuilt)) === 0,
  `dossier ${dossier.length} bytes, rebuilt ${rebuilt.length} bytes, dossier <= 1.5MiB: ${dossier.length <= 1_572_864}`);

// Extra: no tokenized protocol leaks onto the board
const leaks = ['layerzero-v2', 'aave-v3', 'lido', 'ethena-usde', 'hyperliquid-bridge', 'coinbase-bridge', 'binance-bitcoin', 'uniswap-v3', 'compound-v3', 'maker', 'eigenlayer', 'pendle', 'jupiter', 'kamino', 'morpho-blue', 'wbtc', 'binance-staked-eth', 'usdt0', 'sky-lending'].filter((s) => have.has(s));
ok('no_tokenized_leaks', leaks.length === 0, leaks.length ? `leaks: ${leaks.join(', ')}` : 'none of the known tokenized slugs are on the board');

console.log(failures.length === 0 ? '\nALL CHECKS PASS' : `\n${failures.length} CHECK(S) FAILED: ${failures.join(', ')}`);
process.exit(failures.length === 0 ? 0 : 1);
