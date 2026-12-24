// What the page view of the preview may still hold.   node --test test/still.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { still } from "../server/setup/still.mjs";
const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=/x"><link rel="icon" href="data:,"><style>.a>b{color:red}@font-face{src:url("/shared/fonts/r.woff2")}</style></head><body onload="go()"><a class="rd-skip" href="#main">Skip</a><header class="top"><nav><a href="/#/home">Home</a></nav><div class="rd-ask" data-ask="/r/x?ask"><button>Ask AI</button></div></header>
<main id="main"><!-- <a href="/c">c</a> --><div class="rd-what"><p>Draft: Review. SMC 2026</p></div><h1>Belepim reached 89.6%</h1><div class="rd-do"><a class="rd-button rd-main" data-edit href="/?report=r_1&#38;do=send">Send</a><a href="/?report=r_1">Change</a><details class="rd-get"><summary>Download</summary><form method="post" action="/r/r_1?download"><button name="format" value="pdf">PDF</button></form></details></div>
<div class="rd-chips" hidden><span>Ask AI:</span><button data-q="Why?">Why?</button></div><p class="rd-sent">Shared on 23 December</p><ul><li><a href="/r/r_1?place=Z/B/Belozu" title="5 > 3">Belozu</a> <b style="width:80%">80.6%</b></li></ul><svg viewBox="0 0 1 1"><use href="#pin"/><a xlink:href="/r/t_x"><path d="M0 0"/></a></svg><details><summary>How is this counted?</summary><p>Treated ÷ target</p></details><img src="/count.gif" onerror='go()'><form action="/x"><div><form></form>in</div></form><p>After</p></main>
<div class="rd-file" data-file><p></p></div><nav class="nav-low"><a href="/#/ask">Ask</a></nav><script nonce="x">const s = "</div><b>no</b>"; fetch("/r/inbox/unread")</script><SCRIPT>go()</SCRIPT></body></html>`, out = still(page);
test("nothing is left that sends, changes, asks, downloads, loads or leads away", () => {
  for (const no of [/<script/i, /<form/i, /<button/i, /<input/i, /<nav/, /<header/, /<link/, /http-equiv/, /\son\w+=/i, /\ssrc=/, /action=/, /href="(?!#)/, /fetch\(/, /Draft:|Ask AI|Why\?|Send|Change|Edit this report|Download|Shared on|Home|Skip/, /data-(edit|ask|q)\b/, /go\(\)/]) assert.doesNotMatch(out, no);
});
test("the report itself stays, with its look and what opens in place", () => {
  for (const yes of [/<h1>Belepim reached 89\.6%<\/h1>/, />Belozu<\/a>/, /<b style="width:80%">80\.6%<\/b>/, /<use href="#pin"\/>/, /<summary>How is this counted\?<\/summary>/, /\.a>b\{color:red\}/, /<p>After<\/p>/, /<\/main>/, /<\/html>/]) assert.match(out, yes);
});
test("an unfinished page doesn't let anything through", () => { for (const bad of ["<p>a</p><form action=/x><button>Send", "<p>a</p><script>go()", '<p>a</p><div class="rd-do"><a href="/s">Send</a>']) assert.equal(still(bad), "<p>a</p>"); });
