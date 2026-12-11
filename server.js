// FIT STEP 서버: dist 정적 파일 + NAF 업무 페이지 로그인
// 정적 파일은 기존 `serve dist`와 같은 라이브러리·설정(dist/serve.json)으로 내보냅니다.
// /naf, /admin, /motion-pro 는 로그인해야만 열립니다.
//
// Railway 환경변수
//   NAF_PASSWORD        로그인 비밀번호 (10자 이상). 없으면 잠긴 페이지는 모두 닫힌 상태로 둡니다.
//   NAF_SESSION_SECRET  (선택) 세션 서명 키. 없으면 서버가 켜질 때마다 새로 만들어 재시작 시 다시 로그인합니다.
import http from "node:http";
import https from "node:https";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import handler from "serve-handler";
import compression from "compression";
import { NAF_GROUPS, NAF_SNIPPETS } from "./naf-links.js";

const PORT = parseInt(process.env.PORT || "3000", 10);
const DIST = path.resolve("dist");
const PROTECTED = ["/naf", "/admin", "/motion-pro"];
const SESSION_MS = 12 * 60 * 60 * 1000;
const MAX_FAILS = 5, LOCK_MS = 15 * 60 * 1000;
const GLOBAL_MAX_FAILS = 30;   // IP를 바꿔 가며 시도하는 경우 대비: 1시간에 전체 30번 틀리면 모두 15분 잠금

let serveConfig = {};
try { serveConfig = JSON.parse(fs.readFileSync(path.join(DIST, "serve.json"), "utf8")); } catch { /* 설정 없으면 기본값 */ }
const config = { ...serveConfig, public: DIST, etag: true };
const compress = promisify(compression());

/* ── 비밀번호·세션 ── */
const RAW_PW = process.env.NAF_PASSWORD || "";
const PW_OK = RAW_PW.length >= 10;
const PW_SALT = crypto.randomBytes(16);
const PW_HASH = PW_OK ? crypto.scryptSync(RAW_PW, PW_SALT, 32) : null;
// 비밀번호를 바꾸면 기존 세션이 모두 무효가 되도록 서명 키에 비밀번호 지문을 섞습니다
const SECRET = crypto.createHash("sha256")
  .update((process.env.NAF_SESSION_SECRET || crypto.randomBytes(32).toString("hex")) + "|" + crypto.createHash("sha256").update(RAW_PW).digest("hex"))
  .digest();

const sign = (data) => crypto.createHmac("sha256", SECRET).update(data).digest("base64url");
function makeToken() {
  const exp = String(Date.now() + SESSION_MS);
  const nonce = crypto.randomBytes(9).toString("base64url");
  return `${exp}.${nonce}.${sign(exp + "." + nonce)}`;
}
function validToken(tok) {
  if (!PW_OK || typeof tok !== "string") return false;
  const parts = tok.split(".");
  if (parts.length !== 3) return false;
  const [exp, nonce, sig] = parts;
  const want = Buffer.from(sign(exp + "." + nonce)), got = Buffer.from(sig);
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return false;
  return Number(exp) > Date.now();
}
function checkPassword(input) {
  if (!PW_OK || typeof input !== "string" || input.length > 200) return false;
  const h = crypto.scryptSync(input, PW_SALT, 32);
  return crypto.timingSafeEqual(h, PW_HASH);
}
function cookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}
const isHttps = (req) => (req.headers["x-forwarded-proto"] || "").split(",")[0].trim() === "https";
const cookieFor = (req, value, maxAgeS) =>
  `naf_s=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeS}${isHttps(req) ? "; Secure" : ""}`;

/* ── 로그인 시도 제한 ── */
const fails = new Map();   // ip → { n, until }
let globalFails = [];      // 최근 1시간 실패 시각
// Railway 프록시가 실제 접속 IP를 X-Forwarded-For 맨 뒤에 붙입니다 (앞쪽은 접속자가 꾸밀 수 있음)
const ipOf = (req) => {
  const xf = (req.headers["x-forwarded-for"] || "").split(",").map((s) => s.trim()).filter(Boolean);
  return xf.length ? xf[xf.length - 1] : (req.socket.remoteAddress || "?");
};
function lockedFor(ip) {
  const now = Date.now();
  globalFails = globalFails.filter((t) => now - t < 60 * 60 * 1000);
  if (globalFails.length >= GLOBAL_MAX_FAILS) return Math.max(0, globalFails[globalFails.length - 1] + LOCK_MS - now);
  const f = fails.get(ip);
  return f && f.until > now ? f.until - now : 0;
}
function noteFail(ip) {
  const now = Date.now();
  globalFails.push(now);
  const f = fails.get(ip) || { n: 0, until: 0 };
  f.n += 1;
  if (f.n >= MAX_FAILS) { f.until = now + LOCK_MS; f.n = 0; }
  fails.set(ip, f);
  if (fails.size > 5000) for (const [k, v] of fails) if (v.until < now) fails.delete(k);
}

/* ── 경로 ── */
function normPath(url) {
  let p;
  try { p = decodeURIComponent((url || "/").split("?")[0]); } catch { return null; }
  p = path.posix.normalize("/" + p.replace(/\\/g, "/")).toLowerCase();
  return p;
}
const isProtected = (p) => PROTECTED.some((x) => p === x || p.startsWith(x + "/"));
const safeNext = (n) => {
  const p = typeof n === "string" ? normPath(n) : null;
  return p && isProtected(p) && !p.startsWith("/naf/log") ? p : "/naf";
};

const SEC_HEADERS = {
  "Cache-Control": "no-store",
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow",
  "Referrer-Policy": "no-referrer",
};
const BASE_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'";
// nonce를 준 페이지에서만 그 스크립트 한 덩이가 돌아갑니다. 외부 스크립트는 여전히 전부 막힙니다.
const pageCsp = (nonce) => nonce ? `${BASE_CSP}; script-src 'nonce-${nonce}'; connect-src 'self'` : BASE_CSP;
function send(res, status, html, extra = {}, nonce = null) {
  res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": pageCsp(nonce), ...SEC_HEADERS, ...extra });
  res.end(html);
}
function redirect(res, to, extra = {}) {
  res.writeHead(303, { Location: to, ...SEC_HEADERS, ...extra });
  res.end();
}
function readBody(req, limit = 2048) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on("data", (c) => { size += c.length; if (size > limit) { req.removeAllListeners("data"); req.resume(); reject(new Error("too large")); } else chunks.push(c); });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/* ── 화면 ── */
const BASE_CSS = `
:root{--navy:#0b1f44;--navy2:#132d5e;--ink:#0f172a;--muted:#5b6b86;--line:#dbe3f0;--bg:#f3f6fb;--card:#fff;--accent:#3b6fd8}
@media (prefers-color-scheme:dark){:root{--ink:#e7edf7;--muted:#9fb0cc;--line:#24365c;--bg:#08142c;--card:#0f2147;--accent:#7ea6ff}}
*{box-sizing:border-box}html,body{margin:0}body{background:var(--bg);color:var(--ink);font-family:-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Noto Sans KR","Malgun Gothic",sans-serif;-webkit-font-smoothing:antialiased}
button,input{font:inherit}`;

function loginPage({ error = "", next = "/naf", lockedMin = 0, setup = false } = {}) {
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex,nofollow"><title>NAF 코퍼레이션 · 로그인</title><style>${BASE_CSS}
body{min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px 16px;background:linear-gradient(160deg,var(--navy) 0%,var(--navy2) 100%)}
.box{width:100%;max-width:360px;background:var(--card);border-radius:18px;padding:28px 22px;box-shadow:0 20px 50px rgba(0,0,0,.35)}
.brand{font-size:11px;letter-spacing:.2em;font-weight:800;color:var(--accent);margin:0 0 6px}
h1{font-size:21px;margin:0 0 4px}p.sub{font-size:13px;color:var(--muted);margin:0 0 20px}
label{display:block;font-size:13px;font-weight:700;margin-bottom:6px}
input{width:100%;padding:14px;border-radius:11px;border:1px solid var(--line);background:transparent;color:var(--ink);font-size:16px}
input:focus{outline:2px solid var(--accent);outline-offset:1px}
button{margin-top:14px;width:100%;padding:14px;border:0;border-radius:11px;background:var(--navy);color:#fff;font-size:16px;font-weight:700;cursor:pointer}
@media (prefers-color-scheme:dark){button{background:var(--accent);color:#08142c}}
.err{background:#fef2f2;color:#991b1b;border-radius:10px;padding:10px 12px;font-size:13px;margin:0 0 14px;line-height:1.5}
</style></head><body><main class="box">
<p class="brand">NAF CORPORATION</p><h1>업무 페이지</h1><p class="sub">관리자 전용입니다.</p>
${setup ? `<p class="err">비밀번호가 아직 설정되지 않아 잠겨 있습니다. Railway 환경변수 <b>NAF_PASSWORD</b>(10자 이상)를 설정해 주세요.</p>`
    : lockedMin ? `<p class="err">로그인을 너무 많이 실패했습니다. ${lockedMin}분 뒤 다시 시도해 주세요.</p>`
    : error ? `<p class="err">${esc(error)}</p>` : ""}
${setup ? "" : `<form method="post" action="/naf/login" autocomplete="on">
<input type="hidden" name="next" value="${esc(next)}">
<label for="pw">비밀번호</label><input id="pw" name="password" type="password" autocomplete="current-password" required autofocus${lockedMin ? " disabled" : ""}>
<button type="submit"${lockedMin ? " disabled" : ""}>로그인</button></form>`}
</main></body></html>`;
}

function nafPage(nonce) {
  const G = NAF_GROUPS;
  // 스크립트 없이(CSP 차단) 라디오 + 라벨로 그룹을 펼칩니다. gx = 전부 닫힘.
  const sw = `<input type="radio" name="g" id="gx" class="sw" checked>` +
    G.map((_, i) => `<input type="radio" name="g" id="g${i}" class="sw">`).join("");

  const cards = G.map((g, i) => {
    const lock = g.items.filter((it) => it.lock).length;
    const ext = g.items.filter((it) => /^https?:\/\//.test(it.href)).length;
    const stat = [`업무 ${g.items.length}개`, lock ? `잠김 ${lock}` : "", ext ? `외부 ${ext}` : ""].filter(Boolean).join(" · ");
    // 닫힌 카드에서도 안에 뭐가 들었는지 보이도록 업무 이름을 그대로 적습니다.
    const SHOW = 5;
    const tiles = g.items.slice(0, SHOW).map((it) => `<span class="tile">${esc(it.name)}</span>`).join("") +
      (g.items.length > SHOW ? `<span class="tile more">+${g.items.length - SHOW}</span>` : "");
    const items = g.items.map((it) => {
      const e = /^https?:\/\//.test(it.href);
      return `<a class="btn" href="${esc(it.href)}"${e ? ' target="_blank" rel="noopener noreferrer"' : ""}><b>${esc(it.name)}</b><span>${esc(it.desc)}</span>${e ? '<i aria-label="새 창">↗</i>' : it.lock ? '<i aria-label="잠김">●</i>' : ""}</a>`;
    }).join("");
    return `<article class="card c${i}"><label class="hit" for="g${i}" aria-label="${esc(g.title)} 열기"></label>` +
      `<div class="chead"><h2>${esc(g.title)}</h2><label class="x" for="gx">닫기</label></div>` +
      `<div class="prev">${tiles}</div><div class="items">${items}</div>` +
      `<p class="stat"><span class="dot"></span>${esc(stat)}</p></article>`;
  }).join("");

  const snips = NAF_SNIPPETS.map((sn) =>
    `<button type="button" class="cp" data-body="${esc(sn.body)}"><b>${esc(sn.name)}</b><span>${esc(sn.desc)}</span></button>`
  ).join("");

  const anyPrev = G.map((_, i) => `#g${i}:checked ~ .grid .prev`).join(",");
  const openCss = G.map((_, i) => `#g${i}:checked ~ .grid .c${i}{grid-column:1/-1;border-color:var(--accent)}
#g${i}:checked ~ .grid .c${i} .items{display:grid}
#g${i}:checked ~ .grid .c${i} .hit{display:none}
#g${i}:checked ~ .grid .c${i} .x{display:block}
#g${i}:focus-visible ~ .grid .c${i}{outline:2px solid var(--accent);outline-offset:2px}`).join("\n");

  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex,nofollow"><title>NAF 코퍼레이션 · 업무</title><style>${BASE_CSS}
header{background:var(--navy);color:#fff;padding:calc(18px + env(safe-area-inset-top,0px)) 16px 18px}
.hw{max-width:1000px;margin:0 auto;display:flex;align-items:center;gap:12px}
.mark{width:40px;height:40px;border-radius:10px;background:#fff;color:var(--navy);display:flex;align-items:center;justify-content:center;font-weight:900;font-size:13px;letter-spacing:.02em;flex-shrink:0}
.ht p{margin:0;font-size:10.5px;letter-spacing:.2em;font-weight:800;color:#9db9f2}.ht h1{margin:2px 0 0;font-size:18px}
header form{margin-left:auto}header button{background:transparent;border:1px solid rgba(255,255,255,.35);color:#fff;border-radius:9px;padding:8px 12px;font-size:13px;font-weight:700;cursor:pointer}
main{max-width:1000px;margin:0 auto;padding:20px 16px calc(40px + env(safe-area-inset-bottom,0px));display:flex;flex-direction:column;gap:14px}
.hint{margin:0;font-size:12.5px;color:var(--muted)}
.sw{position:absolute;width:1px;height:1px;opacity:0;margin:0;pointer-events:none}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(258px,1fr));gap:12px;align-items:start}
.card{position:relative;display:flex;flex-direction:column;gap:12px;padding:14px;border:1px solid var(--line);border-radius:16px;background:var(--card);transition:border-color .15s}
.card:hover{border-color:var(--accent)}
.hit{position:absolute;inset:0;border-radius:16px;cursor:pointer;z-index:2}
.chead{display:flex;align-items:center;gap:8px;min-height:26px}
.chead h2{margin:0;font-size:15.5px;font-weight:800;color:var(--navy)}
@media (prefers-color-scheme:dark){.chead h2{color:#dbe6ff}}
.x{display:none;margin-left:auto;position:relative;z-index:3;cursor:pointer;border:1px solid var(--line);border-radius:8px;padding:4px 10px;font-size:12px;font-weight:700;color:var(--muted)}
.x:hover{border-color:var(--accent);color:var(--accent)}
.prev{min-height:120px;padding:14px;border:1px solid var(--line);border-radius:12px;background-image:radial-gradient(var(--line) 1px,transparent 1px);background-size:13px 13px;display:flex;flex-wrap:wrap;align-content:center;justify-content:center;gap:7px}
.tile{max-width:100%;padding:6px 11px;border-radius:9px;background:var(--bg);border:1px solid var(--line);font-size:12px;font-weight:600;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tile.more{font-weight:800;color:var(--accent);border-style:dashed}
.stat{margin:0;display:flex;align-items:center;gap:6px;font-size:11.5px;color:var(--muted)}
.dot{width:7px;height:7px;border-radius:50%;background:#22c55e}
.items{display:none;grid-template-columns:repeat(auto-fill,minmax(212px,1fr));gap:10px;position:relative;z-index:3}
.btn{position:relative;display:flex;flex-direction:column;gap:4px;min-height:84px;padding:16px;border-radius:14px;background:var(--bg);border:1px solid var(--line);color:var(--ink);text-decoration:none;transition:border-color .15s,transform .15s}
.btn:hover{border-color:var(--accent);transform:translateY(-1px)}.btn:active{transform:none}
.btn b{font-size:15.5px;color:var(--navy)}@media (prefers-color-scheme:dark){.btn b{color:#dbe6ff}}
.btn span{font-size:12.5px;color:var(--muted);line-height:1.45}
.btn i{position:absolute;top:12px;right:14px;font-style:normal;font-size:12px;color:var(--accent)}
${anyPrev}{display:none}
${openCss}
.sum{display:flex;align-items:center;flex-wrap:wrap;gap:8px 14px;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:11px 14px}
.sum .sl{font-size:10.5px;font-weight:800;letter-spacing:.14em;color:var(--muted)}
.sum .si{display:flex;align-items:baseline;gap:5px;font-size:12.5px;color:var(--muted)}
.sum .si b{font-size:17px;font-weight:800;color:var(--accent);font-variant-numeric:tabular-nums}
.sum .sre{margin-left:auto;background:transparent;border:1px solid var(--line);color:var(--muted);border-radius:8px;padding:5px 11px;font-size:12px;font-weight:700;cursor:pointer}
.sum .sre:hover:not(:disabled){border-color:var(--accent);color:var(--accent)}
.sum .sre:disabled{opacity:.5;cursor:default}
.pane{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px}
.pane h3{margin:0 0 12px;font-size:13px;letter-spacing:.04em;color:var(--navy);font-weight:800}
@media (prefers-color-scheme:dark){.pane h3{color:#dbe6ff}}
.pane h3 .tc{font-weight:600;color:var(--muted);font-size:11.5px;margin-left:6px}
.cps{display:grid;grid-template-columns:repeat(auto-fill,minmax(205px,1fr));gap:9px}
.cp{display:flex;flex-direction:column;gap:3px;text-align:left;padding:12px 14px;border-radius:11px;background:var(--bg);border:1px solid var(--line);cursor:pointer;font-family:inherit;transition:border-color .15s}
.cp:hover{border-color:var(--accent)}
.cp b{font-size:13.5px;color:var(--ink)}
.cp span{font-size:11.5px;color:var(--muted)}
.cp.okc{border-color:#22c55e}.cp.okc b{color:#22c55e}
.tf{display:flex;gap:8px;margin-bottom:12px}
.tf input{flex:1;min-width:0;font:inherit;font-size:14px;color:var(--ink);background:var(--bg);border:1px solid var(--line);border-radius:9px;padding:10px 12px}
.tf input:focus{outline:2px solid var(--accent);outline-offset:1px;border-color:transparent}
.tf button{flex:0 0 auto;font:inherit;font-size:13.5px;font-weight:700;background:var(--accent);color:#fff;border:0;border-radius:9px;padding:10px 16px;cursor:pointer}
.tl{list-style:none;margin:0;padding:0;display:grid;gap:7px}
.tl li{display:flex;align-items:center;gap:10px;background:var(--bg);border:1px solid var(--line);border-radius:10px;padding:9px 11px}
.tl .tk{flex:0 0 auto;width:21px;height:21px;border-radius:6px;border:1.5px solid var(--line);background:transparent;color:#fff;font-size:12px;font-weight:800;cursor:pointer;line-height:1}
.tl li.done .tk{background:#22c55e;border-color:#22c55e}
.tl .tt{flex:1;min-width:0;font-size:14px;color:var(--ink);word-break:break-word}
.tl li.done .tt{color:var(--muted);text-decoration:line-through}
.tl .td{flex:0 0 auto;background:transparent;border:0;color:var(--muted);font:inherit;font-size:11.5px;cursor:pointer;padding:3px 5px}
.tl .td:hover{color:#ef4444}
.tmsg{margin:10px 0 0;font-size:12px;color:var(--muted)}
footer{font-size:11.5px;color:var(--muted);text-align:center;margin-top:8px}
</style></head><body>
<header><div class="hw"><div class="mark">NAF</div><div class="ht"><p>NAF CORPORATION</p><h1>업무 페이지</h1></div>
<form method="post" action="/naf/logout"><button type="submit">로그아웃</button></form></div></header>
<main>
<section class="sum" id="sum">
  <span class="sl">오늘 확인</span>
  <span class="si"><b id="s-sub">-</b>구독 신청 대기</span>
  <span class="si"><b id="s-con">-</b>컨설팅 신규</span>
  <button type="button" class="sre" id="s-re">새로고침</button>
</section>
<p class="hint">사각형을 누르면 그 안의 업무가 펼쳐집니다.</p>
${sw}<div class="grid">${cards}</div>
<section class="pane">
  <h3>자주 쓰는 복사</h3>
  <div class="cps">${snips}</div>
</section>
<section class="pane">
  <h3>할일 <span class="tc" id="t-c"></span></h3>
  <form class="tf" id="t-form" autocomplete="off">
    <input id="t-in" type="text" maxlength="60" placeholder="할일을 적고 추가를 누르세요">
    <button type="submit">추가</button>
  </form>
  <ul class="tl" id="t-list"></ul>
  <p class="tmsg" id="t-msg">불러오는 중…</p>
</section>
<footer>● 표시는 로그인한 상태에서만 열리는 페이지 · ↗ 표시는 다른 사이트(새 창)</footer></main>
<script nonce="${nonce}">
"use strict";
(function () {
  var $ = function (id) { return document.getElementById(id); };

  /* ── 오늘 확인할 숫자 ── */
  var reBtn = $("s-re");
  function loadSum(fresh) {
    reBtn.disabled = true;
    fetch("/naf/api/summary" + (fresh ? "?fresh=1" : ""), { cache: "no-store" })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        var ok = d && d.ok && d.stats;
        $("s-sub").textContent = ok ? d.stats.subWaiting : "-";
        $("s-con").textContent = ok ? d.stats.consultNew : "-";
      })
      .catch(function () { $("s-sub").textContent = "-"; $("s-con").textContent = "-"; })
      .then(function () { reBtn.disabled = false; });
  }
  reBtn.addEventListener("click", function () { loadSum(true); });
  loadSum(false);

  /* ── 원클릭 복사 ── */
  document.querySelectorAll(".cp").forEach(function (b) {
    var label = b.querySelector("b").textContent;
    b.addEventListener("click", function () {
      var text = b.dataset.body;
      function done(msg) {
        b.querySelector("b").textContent = msg;
        b.classList.add("okc");
        setTimeout(function () { b.querySelector("b").textContent = label; b.classList.remove("okc"); }, 1500);
      }
      try {
        navigator.clipboard.writeText(text).then(function () { done("복사됨 ✓"); }, function () { done("복사 실패"); });
      } catch (e) { done("복사 실패"); }
    });
  });

  /* ── 할일 (최대 7개) ── */
  var MAX = 7, list = $("t-list"), msg = $("t-msg"), form = $("t-form"), input = $("t-in"), cnt = $("t-c");
  function say(m) { msg.textContent = m; msg.hidden = !m; }
  function render(items) {
    list.textContent = "";
    items.forEach(function (t) {
      var li = document.createElement("li");
      if (t.done) li.className = "done";
      var chk = document.createElement("button");
      chk.type = "button"; chk.className = "tk"; chk.textContent = t.done ? "✓" : "";
      chk.setAttribute("aria-label", t.done ? "완료 취소" : "완료");
      chk.addEventListener("click", function () { call("PATCH", { id: t.id }); });
      var sp = document.createElement("span");
      sp.className = "tt"; sp.textContent = t.text;
      var del = document.createElement("button");
      del.type = "button"; del.className = "td"; del.textContent = "삭제";
      del.addEventListener("click", function () { call("DELETE", { id: t.id }); });
      li.appendChild(chk); li.appendChild(sp); li.appendChild(del);
      list.appendChild(li);
    });
    cnt.textContent = items.length ? items.length + " / " + MAX : "";
    say(items.length ? "" : "아직 없습니다.");
  }
  function call(method, body) {
    say("저장 중…");
    var opt = { method: method, cache: "no-store" };
    if (method !== "GET") {
      opt.headers = { "Content-Type": "application/json" };
      opt.body = JSON.stringify(body || {});
    }
    return fetch("/naf/api/todos", opt)
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (d && d.ok) { render(d.todos || []); return; }
        say(d && d.reason === "setup" ? "시트 연결이 아직 안 돼 있습니다."
          : d && d.reason === "full" ? "최대 " + MAX + "개까지만 됩니다."
          : "저장하지 못했습니다. 잠시 후 다시 시도해 주세요.");
      })
      .catch(function () { say("연결하지 못했습니다."); });
  }
  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var v = input.value.trim();
    if (!v) return;
    input.value = "";
    call("POST", { text: v });
  });
  call("GET");
})();
</script>
</body></html>`;
}

/* ── 신청 시트(Apps Script) 연결 ──
   /naf 의 '오늘 확인할 숫자'와 '할일'을 구글 시트에서 읽고 씁니다.
   주소와 토큰은 코드에 적지 않고 Railway 환경변수에서 읽습니다.
     NAF_SHEET_API    Apps Script 웹 앱 /exec 주소
     NAF_SHEET_TOKEN  Apps Script 스크립트 속성 NAF_TOKEN 과 같은 값
   둘 중 하나라도 없으면 기능이 조용히 꺼지고 화면에는 '-' 로 나옵니다. */
const SHEET_API = (() => {
  const v = (process.env.NAF_SHEET_API || "").trim();
  return /^https:\/\/script\.google\.com\/[^\s"'<>]+$/.test(v) ? v : null;
})();
const SHEET_TOKEN = (process.env.NAF_SHEET_TOKEN || "").trim();
const SHEET_ON = Boolean(SHEET_API && SHEET_TOKEN.length >= 8);

async function sheetCall(action, extra = {}, timeoutMs = 12000) {
  if (!SHEET_ON) throw new Error("sheet off");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(SHEET_API, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ kind: "naf", token: SHEET_TOKEN, action, ...extra }),
      signal: ctrl.signal,
    });
    if (!r.ok) throw new Error("status " + r.status);
    const j = await r.json();
    if (!j || j.ok !== true) throw new Error(j && j.error ? String(j.error) : "not ok");
    return j;
  } finally { clearTimeout(timer); }
}

// 숫자는 자주 바뀌지 않으니 60초만 캐시합니다. 새로고침 버튼은 캐시를 건너뜁니다.
let sumCache = { at: 0, data: null };
async function getSummary(fresh = false) {
  if (!fresh && sumCache.data && Date.now() - sumCache.at < 60000) return sumCache.data;
  const j = await sheetCall("stats");
  sumCache = { at: Date.now(), data: j.stats };
  return j.stats;
}

function sendJson(res, status, obj) {
  res.writeHead(status, { ...SEC_HEADERS, "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(obj));
}

/* ── 피트니스경영신문 최신 기사 ──
   /subscribe 랜딩페이지에 띄울 기사 목록입니다. 브라우저에서 직접 부르면 CORS에 막히고,
   부를 때마다 신문사 서버를 때리게 되므로 여기서 30분 캐시해 두고 JSON으로만 내보냅니다.
   전체 피드가 2MB 남짓이라 필요한 기사 수만 받으면 연결을 바로 끊습니다. */
const NEWS_URL = "https://ifk.co.kr/rss/";
const NEWS_MAX = 2;
const NEWS_TTL = 30 * 60 * 1000;  // 성공 시 다음 갱신까지
const NEWS_RETRY = 5 * 60 * 1000; // 실패 시 재시도 간격
let news = { items: [], nextTry: 0 };
let newsJob = null;

function fetchFeed(url, hop = 0) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: { "User-Agent": "FitnessNewsLanding/1.0", Accept: "application/rss+xml, text/xml" },
      timeout: 10000,
    }, (res) => {
      const loc = res.headers.location;
      if (res.statusCode >= 300 && res.statusCode < 400 && loc && hop < 2) {
        res.resume();
        const next = new URL(loc, url);
        if (next.protocol !== "https:") return reject(new Error("insecure redirect"));
        return resolve(fetchFeed(next.href, hop + 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error("status " + res.statusCode)); }
      let buf = "", stopped = false;
      res.setEncoding("utf8");
      res.on("data", (c) => {
        if (stopped) return;
        buf += c;
        // 필요한 개수를 다 받았으면 나머지는 받지 않습니다.
        if (buf.split("</item>").length > NEWS_MAX + 1 || buf.length > 1500000) {
          stopped = true; resolve(buf); req.destroy();
        }
      });
      res.on("end", () => { if (!stopped) resolve(buf); });
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject); // 위에서 resolve한 뒤의 destroy는 무시됩니다.
  });
}

function unent(s) {
  return s
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;|&ldquo;|&rdquo;/g, '"').replace(/&apos;|&lsquo;|&rsquo;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(\d{1,6});/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/\s+/g, " ").trim();
}

function parseFeed(xml) {
  const out = [];
  for (const block of xml.split("<item>").slice(1)) {
    const b = block.split("</item>")[0];
    const pick = (t) => {
      const m = b.match(new RegExp("<" + t + "[^>]*>([\\s\\S]*?)</" + t + ">"));
      return m ? unent(m[1].replace(/<!\[CDATA\[/g, "").replace(/\]\]>/g, "")) : "";
    };
    const link = pick("link");
    const image = pick("image");
    if (!/^https:\/\/ifk\.co\.kr\//.test(link)) continue;
    const d = new Date(pick("pubDate"));
    out.push({
      title: pick("title").slice(0, 140),
      link,
      image: /^https:\/\/ifk\.co\.kr\//.test(image) ? image : "",
      // 기자 이름만 남기고 이메일은 버립니다.
      author: pick("author").replace(/\S+@\S+/g, "").trim().slice(0, 20),
      date: isNaN(d) ? "" : `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, "0")}.${String(d.getDate()).padStart(2, "0")}`,
      summary: pick("description").replace(/<[^>]*>/g, " ").replace(/^이미지=\S+\s*/, "").replace(/\s+/g, " ").trim().slice(0, 160),
    });
    if (out.length >= NEWS_MAX) break;
  }
  return out;
}

function refreshNews() {
  if (!newsJob) {
    newsJob = fetchFeed(NEWS_URL)
      .then(parseFeed)
      .then((items) => {
        news = items.length
          ? { items, nextTry: Date.now() + NEWS_TTL }
          : { items: news.items, nextTry: Date.now() + NEWS_RETRY };
      })
      .catch(() => { news = { items: news.items, nextTry: Date.now() + NEWS_RETRY }; })
      .then(() => { newsJob = null; return news.items; });
  }
  return newsJob;
}

// 캐시가 있으면 묵었더라도 바로 주고 뒤에서 갱신합니다. 아예 없을 때만 기다립니다.
function getNews() {
  if (Date.now() < news.nextTry) return Promise.resolve(news.items);
  const job = refreshNews();
  return news.items.length ? Promise.resolve(news.items) : job;
}

/* ── 평생구독자 인증 (/posture, /contract 잠금) ──
   '평생구독 신청' 시트의 이메일·휴대폰과 대조합니다. 시트는 60초 캐시합니다.
   대표님·운영자 계정은 시트에 없어도 통과하며, 추가 계정은 Railway 환경변수로 넣습니다.
     SUBSCRIBER_OPERATOR_CONTACTS  쉼표로 구분한 이메일·전화 (선택) */
const SUB_SHEET_ID = "1WtyWTBaVzkZCLEGYMhjlXTJdkacyRNul33N02XcN2M4";
const SUB_SHEET_GID = "254239194";          // 탭 '평생구독 신청'
const SUB_TTL = 60 * 1000;                   // 성공 후 다음 갱신까지
const SUB_MAX_TRIES = 30, SUB_LOCK_MS = 10 * 60 * 1000;

const normEmail = (s) => String(s || "").trim().toLowerCase();
function normPhone(s) {
  let d = String(s || "").replace(/\D/g, "");
  if (!d) return "";
  if (d.startsWith("82")) d = "0" + d.slice(2);      // +82 10-1234-5678
  if (d.length === 10 && d.startsWith("10")) d = "0" + d;
  return d;
}
function parseContact(raw) {
  const s = String(raw || "").trim();
  if (!s || s.length > 120) return null;
  if (s.includes("@")) {
    const e = s.toLowerCase();
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? { email: e, phone: "" } : null;
  }
  const phone = normPhone(s);
  return phone.length >= 9 && phone.length <= 12 ? { email: "", phone } : null;
}

// 구글 gviz CSV를 그대로 읽습니다. 헤더 이름으로 열을 찾고, 없으면 기본 순서(이름·연락처·이메일)를 씁니다.
function parseCsv(text) {
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else if (c !== "\r") cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
function parseSubRows(csv) {
  const rows = parseCsv(csv);
  if (!rows.length) return [];
  const head = rows[0].map((h) => String(h).trim());
  const find = (...names) => head.findIndex((h) => names.some((n) => h.includes(n)));
  let iName = find("이름", "성함"), iPhone = find("휴대폰", "연락처", "전화"), iEmail = find("이메일", "메일");
  if (iEmail < 0 && iPhone < 0) { iName = 1; iPhone = 2; iEmail = 3; }
  const out = [];
  for (const r of rows.slice(1)) {
    const at = (i) => (i >= 0 && r[i] ? String(r[i]) : "");
    const name = at(iName).trim().slice(0, 30);
    const email = normEmail(at(iEmail));
    const phone = normPhone(at(iPhone));
    if (!email && !phone) continue;                 // 빈 행·안내 행은 건너뜁니다
    out.push({ name, email, phone });
  }
  return out;
}
function fetchSubCsv(url = `https://docs.google.com/spreadsheets/d/${SUB_SHEET_ID}/gviz/tq?tqx=out:csv&gid=${SUB_SHEET_GID}`, hop = 0) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { "User-Agent": "FitnessNewsSubscriber/1.0" }, timeout: 8000 }, (res) => {
      const loc = res.headers.location;
      if (res.statusCode >= 300 && res.statusCode < 400 && loc && hop < 2) {
        res.resume();
        const next = new URL(loc, url);
        if (next.protocol !== "https:") return reject(new Error("insecure redirect"));
        return resolve(fetchSubCsv(next.href, hop + 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error("status " + res.statusCode)); }
      // 시트가 비공개·과부하일 때는 HTML 오류 페이지가 오므로 CSV일 때만 받습니다.
      if (!/text\/csv/i.test(res.headers["content-type"] || "")) { res.resume(); return reject(new Error("not csv")); }
      let buf = "";
      res.setEncoding("utf8");
      res.on("data", (c) => { if (buf.length < 400000) buf += c; });
      res.on("end", () => resolve(buf));
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
  });
}
let subCache = { rows: [], at: 0 };   // at = 마지막 성공 시각
let subJob = null;
function refreshSubRows() {
  if (!subJob) {
    subJob = fetchSubCsv()
      .then(parseSubRows)
      .then((rows) => { subCache = { rows, at: Date.now() }; return rows; })
      .catch(() => null)            // 실패하면 마지막 성공 명단을 그대로 씁니다
      .then(() => { subJob = null; });
  }
  return subJob;
}
async function getSubRows() {
  if (!subCache.at || Date.now() - subCache.at >= SUB_TTL) await refreshSubRows();
  if (!subCache.at) throw new Error("subscriber sheet unavailable");
  return subCache.rows;
}
function operatorContacts() {
  const base = ["junsan0828@gmail.com", "dreamfitt@naver.com", "01075593111"];
  const extra = (process.env.SUBSCRIBER_OPERATOR_CONTACTS || "").split(/[,;\s]+/).filter(Boolean);
  const mail = [], tel = [];
  for (const c of [...base, ...extra]) {
    const v = parseContact(c);
    if (v && v.email) mail.push(v.email);
    if (v && v.phone) tel.push(v.phone);
  }
  return { mail, tel };
}
// 명단을 훑어보는 대량 조회를 막기 위한 가벼운 제한 (IP당 10분에 30번)
const subTries = new Map();
const subWaitMs = (ip) => { const f = subTries.get(ip); return f && f.until > Date.now() ? f.until - Date.now() : 0; };
function noteSubMiss(ip) {
  const now = Date.now();
  const f = subTries.get(ip) || { n: 0, until: 0 };
  f.n += 1;
  if (f.n >= SUB_MAX_TRIES) { f.until = now + SUB_LOCK_MS; f.n = 0; }
  subTries.set(ip, f);
  if (subTries.size > 5000) for (const [k, v] of subTries) if (v.until < now) subTries.delete(k);
}

/* ── 요청 처리 ── */
async function route(req, res) {
  const p = normPath(req.url);
  if (p === null) { res.writeHead(400); res.end(); return; }

  if (p === "/api/ifk-news") {
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { Allow: "GET", ...SEC_HEADERS }); res.end(); return;
    }
    let items = [];
    try { items = await getNews(); } catch { items = []; }
    res.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=600",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(req.method === "HEAD" ? undefined : JSON.stringify({ items }));
    return;
  }

  if (p === "/api/verify-subscriber") {
    if (req.method !== "POST") {
      res.writeHead(405, { Allow: "POST", ...SEC_HEADERS }); res.end(); return;
    }
    const ip = ipOf(req);
    const wait = subWaitMs(ip);
    if (wait) return sendJson(res, 429, { ok: false, message: `시도가 너무 많습니다. ${Math.ceil(wait / 60000)}분 뒤에 다시 시도해 주세요.` });
    let body = {};
    try { body = JSON.parse((await readBody(req, 1024)) || "{}"); }
    catch (e) { return sendJson(res, String(e.message) === "too large" ? 413 : 400, { ok: false, message: "요청을 읽지 못했습니다. 다시 시도해 주세요." }); }
    const v = parseContact(body && (body.contact ?? body.email ?? body.phone));
    if (!v) return sendJson(res, 200, { ok: false, code: "input", message: "평생구독 신청 시 입력한 이메일 또는 연락처를 정확히 입력해 주세요." });

    const op = operatorContacts();
    if ((v.email && op.mail.includes(v.email)) || (v.phone && op.tel.includes(v.phone))) {
      return sendJson(res, 200, { ok: true, name: "이준산", operator: true });
    }

    let rows;
    try { rows = await getSubRows(); }
    catch { return sendJson(res, 200, { ok: false, code: "sheet", message: "신청 명단을 잠시 불러오지 못했습니다. 잠시 후 다시 시도해 주세요." }); }

    const hit = rows.find((r) => (v.email && r.email === v.email) || (v.phone && r.phone === v.phone));
    if (hit) {
      subTries.delete(ip);
      return sendJson(res, 200, { ok: true, name: hit.name || "", operator: false });
    }
    noteSubMiss(ip);
    return sendJson(res, 200, { ok: false, code: "not_found", message: "평생구독 신청 내역을 찾을 수 없습니다. 먼저 무료 평생구독을 신청해 주세요." });
  }

  if (p === "/naf/login") {
    const ip = ipOf(req);
    if (!PW_OK) return send(res, 503, loginPage({ setup: true }));
    if (req.method === "POST") {
      const wait = lockedFor(ip);
      if (wait) return send(res, 429, loginPage({ lockedMin: Math.ceil(wait / 60000) }));
      let body = "";
      try { body = await readBody(req); } catch { return send(res, 413, loginPage({ error: "요청이 너무 큽니다." })); }
      const form = new URLSearchParams(body);
      const next = safeNext(form.get("next"));
      if (checkPassword(form.get("password") || "")) {
        fails.delete(ip);
        return redirect(res, next, { "Set-Cookie": cookieFor(req, makeToken(), SESSION_MS / 1000) });
      }
      noteFail(ip);
      const w2 = lockedFor(ip);
      return send(res, w2 ? 429 : 401, w2 ? loginPage({ lockedMin: Math.ceil(w2 / 60000) }) : loginPage({ error: "비밀번호가 맞지 않습니다.", next }));
    }
    const next = safeNext(new URL(req.url, "http://x").searchParams.get("next"));
    if (validToken(cookies(req).naf_s)) return redirect(res, next);
    const wait = lockedFor(ip);
    return send(res, 200, loginPage({ next, lockedMin: wait ? Math.ceil(wait / 60000) : 0 }));
  }
  if (p === "/naf/logout") {
    if (req.method !== "POST") { res.writeHead(405, { Allow: "POST", ...SEC_HEADERS }); res.end(); return; }
    return redirect(res, "/naf/login", { "Set-Cookie": cookieFor(req, "", 0) });
  }

  if (isProtected(p)) {
    if (!validToken(cookies(req).naf_s)) {
      if (!PW_OK) return send(res, 503, loginPage({ setup: true }));
      return redirect(res, "/naf/login?next=" + encodeURIComponent(p));
    }
    if (p === "/naf" || p === "/naf/") {
      const nonce = crypto.randomBytes(16).toString("base64");
      return send(res, 200, nafPage(nonce), {}, nonce);
    }

    // ── /naf 전용 API (여기까지 왔다는 건 이미 로그인된 상태) ──
    if (p === "/naf/api/summary") {
      if (req.method !== "GET") { res.writeHead(405, { Allow: "GET", ...SEC_HEADERS }); res.end(); return; }
      if (!SHEET_ON) return sendJson(res, 200, { ok: false, reason: "setup" });
      try {
        const fresh = /[?&]fresh=1(&|$)/.test(req.url || "");
        return sendJson(res, 200, { ok: true, stats: await getSummary(fresh) });
      } catch { return sendJson(res, 200, { ok: false, reason: "fail" }); }
    }

    if (p === "/naf/api/todos") {
      if (!SHEET_ON) return sendJson(res, 200, { ok: false, reason: "setup" });
      const M = req.method;
      if (!["GET", "POST", "PATCH", "DELETE"].includes(M)) {
        res.writeHead(405, { Allow: "GET, POST, PATCH, DELETE", ...SEC_HEADERS }); res.end(); return;
      }
      let body = {};
      if (M !== "GET") {
        let raw = "";
        try { raw = await readBody(req); } catch { return sendJson(res, 413, { ok: false, reason: "too_big" }); }
        try { body = JSON.parse(raw || "{}"); } catch { return sendJson(res, 400, { ok: false, reason: "bad_json" }); }
      }
      const action = M === "GET" ? "todos"
                   : M === "POST" ? "todo_add"
                   : M === "PATCH" ? "todo_toggle" : "todo_delete";
      const extra = M === "POST" ? { text: String(body.text ?? "").slice(0, 60) }
                  : M === "GET" ? {} : { id: String(body.id ?? "").slice(0, 32) };
      try {
        const j = await sheetCall(action, extra);
        return sendJson(res, 200, { ok: true, todos: j.todos || [] });
      } catch (e) {
        return sendJson(res, 200, { ok: false, reason: String(e.message) === "full" ? "full" : "fail" });
      }
    }

    if (p.startsWith("/naf/")) { res.writeHead(404, SEC_HEADERS); res.end(); return; }
    for (const [k, v] of Object.entries(SEC_HEADERS)) res.setHeader(k, v);
  }

  await compress(req, res);
  await handler(req, res, config);
}

http.createServer((req, res) => {
  route(req, res).catch((e) => {
    console.error(e);
    if (!res.headersSent) { res.writeHead(500); }
    res.end();
  });
}).listen(PORT, () => {
  console.log(`FIT STEP server on :${PORT} · NAF 로그인 ${PW_OK ? "켜짐" : "비밀번호 미설정 → 잠긴 페이지 닫힘"}`);
});
