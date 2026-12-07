// shot.mjs — screenshot the dashboard via Chrome DevTools Protocol (no deps).
// Usage: node scripts/shot.mjs <url> <width> <height> <out.png> [delayMs]
// Spawns the local Chromium headless with a remote-debugging port, navigates,
// waits for load + delay, captures a PNG. Exits non-zero on any failure.
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";

const [url, w, h, out, delayMs] = process.argv.slice(2);
const width = parseInt(w, 10) || 1280;
const height = parseInt(h, 10) || 1000;
const delay = parseInt(delayMs, 10) || 3000;
const PORT = 9333;

const POL = "/var/lib/hatch-browser/rootfs-base/usr/share/hatch/chromium/webgl-allowed-domains.txt";
const SHA = "8097045f0459c96c4cdc76e3a1af4e0f43f640b4b59c43d6db35e3641c0264c6";

const chrome = spawn(
  "/opt/meta-chromium/chrome",
  [
    "--headless=new",
    "--disable-gpu",
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--user-data-dir=/tmp/chrome-cdp-shot",
    `--remote-debugging-port=${PORT}`,
    `--hatch-webgl-allowed-domains-file=${POL}`,
    `--hatch-webgl-allowed-domains-sha256=${SHA}`,
    "about:blank",
  ],
  { stdio: "ignore", detached: true }
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForDevTools(tries = 50) {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/version`);
      if (res.ok) return true;
    } catch { /* not up yet */ }
    await sleep(200);
  }
  return false;
}

const send = (ws, id, method, params = {}) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout waiting for ${method}`)), 30000);
    const onMsg = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id === id) {
        clearTimeout(timer);
        ws.removeEventListener("message", onMsg);
        msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
      }
    };
    ws.addEventListener("message", onMsg);
    ws.send(JSON.stringify({ id, method, params }));
  });

let code = 1;
try {
  if (!(await waitForDevTools())) throw new Error("devtools port never came up");
  const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = targets.find((t) => t.type === "page");
  if (!page) throw new Error("no page target");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.addEventListener("open", res);
    ws.addEventListener("error", rej);
  });
  let id = 0;
  await send(ws, ++id, "Page.enable");
  await send(ws, ++id, "Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  await send(ws, ++id, "Page.navigate", { url });
  await sleep(delay);
  // Wait until the table has rows (dashboard JS ran).
  for (let i = 0; i < 20; i++) {
    const { result } = await send(ws, ++id, "Runtime.evaluate", {
      expression: "document.querySelectorAll('tr.row').length + '|' + (document.getElementById('count')||{}).textContent",
      returnByValue: true,
    });
    if (result?.value && !String(result.value).startsWith("0|")) break;
    await sleep(500);
  }
  const shot = await send(ws, ++id, "Page.captureScreenshot", { format: "png" });
  writeFileSync(out, Buffer.from(shot.data, "base64"));
  console.log(`saved ${out}`);
  ws.close();
  code = 0;
} catch (err) {
  console.error("shot failed:", err.message);
} finally {
  try { process.kill(-chrome.pid, "SIGKILL"); } catch { /* already gone */ }
}
process.exit(code);
