/* Load the real unpacked extension, open a real Weibo post, right-click a photo
   and drive the real RESOLVE_MEDIA message path through the background worker. */
import { spawn } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";

const ROOT = "E:/browser-image-downloader";
const PROFILE = `${ROOT}/tools/.live-wb/profile`;
const PORT = 9346;
const POST = process.argv[2]?.startsWith("http") ? process.argv[2] : "https://weibo.com/5586261196/RttwMlh0O";

rmSync(`${ROOT}/tools/.live-wb`, { recursive: true, force: true });
mkdirSync(PROFILE, { recursive: true });

const chrome = spawn("C:/Program Files/Google/Chrome/Application/chrome.exe", [
  "--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROFILE}`,
  "--user-agent=Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0.0.0 Safari/537.36",
  "--enable-unsafe-extension-debugging", "--no-first-run", "--disable-gpu",
  "--window-size=1400,1400", "about:blank"
], { stdio: "ignore" });

let version = null;
for (let i = 0; i < 120; i++) {
  try { version = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); break; } catch { await new Promise(r => setTimeout(r, 100)); }
}
const ws = new WebSocket(version.webSocketDebuggerUrl);
await new Promise(r => ws.addEventListener("open", r));
let id = 0;
const pending = new Map();
const exceptions = [];
const send = (method, params = {}, sessionId) => new Promise(res => {
  const mid = ++id; pending.set(mid, res);
  ws.send(JSON.stringify({ id: mid, method, params, sessionId }));
});
ws.addEventListener("message", e => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result ?? { error: m.error }); pending.delete(m.id); return; }
  if (m.method === "Runtime.exceptionThrown") {
    const d = m.params.exceptionDetails;
    exceptions.push(`${d.exception?.description || d.text} @ ${(d.url || "").split("/").pop()}:${d.lineNumber}`);
  }
});
const sleep = ms => new Promise(r => setTimeout(r, ms));

const loaded = await send("Extensions.loadUnpacked", { path: ROOT.replace(/\//g, "\\") });
const extId = loaded.id;
console.log("EXT", extId);

const { targetId } = await send("Target.createTarget", { url: POST });
const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
await send("Runtime.enable", {}, sessionId);
await send("Page.enable", {}, sessionId);
for (let i = 0; i < 60; i++) {
  const r = await send("Runtime.evaluate", {
    expression: `document.readyState === "complete" && document.images.length > 5`,
    returnByValue: true }, sessionId);
  if (r.result?.value) break;
  await sleep(500);
}
await sleep(3000);

const page = await send("Runtime.evaluate", {
  expression: `JSON.stringify({
    href: location.href,
    articles: document.querySelectorAll("article").length,
    feedItem: document.querySelectorAll('div[action-type="feed_list_item"]').length,
    picture: document.querySelectorAll(".woo-picture-main img").length,
    first: (document.querySelector(".woo-picture-main img") || {}).src
  })`, returnByValue: true }, sessionId);
console.log("PAGE", page.result?.value);

let swTarget = null;
for (let i = 0; i < 40 && !swTarget; i++) {
  const t = await send("Target.getTargets");
  swTarget = t.targetInfos?.find(x => x.type === "service_worker" && x.url.includes(extId));
  if (!swTarget) await sleep(250);
}
if (!swTarget) throw new Error(`no service worker for ${extId}`);
const sw = await send("Target.attachToTarget", { targetId: swTarget.targetId, flatten: true });
await send("Runtime.enable", {}, sw.sessionId);

const clicked = await send("Runtime.evaluate", {
  expression: `(() => {
    const node = document.querySelector(".woo-picture-main img") || document.querySelector("img[src*='sinaimg']");
    if (!node) return "no photo";
    const r = node.getBoundingClientRect();
    const x = Math.round(r.left + r.width / 2), y = Math.round(r.top + r.height / 2);
    node.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: x, clientY: y }));
    node.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: x, clientY: y }));
    return "right-clicked " + x + "," + y;
  })()`, returnByValue: true }, sessionId);
console.log("CLICK", clicked.result?.value);

const result = await send("Runtime.evaluate", {
  expression: `chrome.tabs.query({}).then(tabs => {
    const tab = tabs.find(t => t.url && t.url.includes("weibo.com")) || tabs[0];
    return chrome.tabs.sendMessage(tab.id, { type: "RESOLVE_MEDIA" })
      .then(r => JSON.stringify(r)).catch(e => "SEND-MESSAGE ERR " + e.message);
  })`, returnByValue: true, awaitPromise: true }, sw.sessionId);
console.log("RESOLVE", result.result?.value);

console.log("EXCEPTIONS", exceptions.length ? "" : "(none)");
for (const x of exceptions.slice(0, 10)) console.log("  ", x);

chrome.kill();
ws.close();
process.exit(0);
