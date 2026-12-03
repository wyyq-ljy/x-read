// xread v2 — X 公开帖子只读中继。
// 三种消费方式：
// 1) GET /?url=<X链接> → 纯文本全文（人/普通抓取器）
// 2) GET /api/read?url=<X链接> → 结构化 JSON（Custom GPT Actions 等）
// 3) POST /mcp → MCP（ChatGPT 开发者模式自定义连接器）
// 只读公开数据；不登录、不使用 Cookie、不执行任何社交操作。
// 服务端只会请求由「用户名/帖子ID」拼出的 fxtwitter / vxtwitter 地址，
// 绝不抓取调用方给的任意 URL，因此不是开放代理。

const USER_RE = /^[A-Za-z0-9_]{1,15}$/;
const ID_RE = /^\d{5,25}$/;
const UA = { 'user-agent': 'Mozilla/5.0 (compatible; xread/2.0)'};

function parseRef(rawUrl, u, i) {
let user = u || '', id = i || '';
if (rawUrl) {
const m = String(rawUrl).match(/(?:x\.com|twitter\.com)\/([A-Za-z0-9_]{1,15})\/status\/(\d+)/)
|| String(rawUrl).match(/^@?([A-Za-z0-9_]{1,15})[/:](\d{5,25})$/);
if (m) { user = m[1]; id = m[2];}
}
if (USER_RE.test(user) && ID_RE.test(id)) return { user, id};
return null;
}

async function fetchPostRaw(user, id) {
let t = null, src = '';
try {
const r = await fetch('https://api.fxtwitter.com/' + user + '/status/' + id, { headers: UA});
if (r.ok) { const j = await r.json(); if (j && j.tweet) { t = j.tweet; src = 'fxtwitter';}}
} catch (e) { /* fall through */}
let vx = null;
if (!t ||!t.article) {
try {
const r2 = await fetch('https://api.vxtwitter.com/' + user + '/status/' + id, { headers: UA});
if (r2.ok) vx = await r2.json();
} catch (e) { /* ignore */}
}
if (!t &&!vx) return null;
const post = {
user, id,
url: 'https://x.com/' + user + '/status/' + id,
author_screen_name: user, author_name: '', followers: null,
created_at: null, views: null, likes: null, bookmarks: null, replies: null, retweets: null,
is_article: false, title: null, paragraphs: [], partial: false, source: src || 'vxtwitter'
};
if (t && t.author) {
post.author_screen_name = t.author.screen_name || user;
post.author_name = t.author.name || '';
post.followers = (typeof t.author.followers === 'number')? t.author.followers: null;
} else if (vx) {
post.author_screen_name = vx.user_screen_name || user;
post.author_name = vx.user_name || '';
}
if (t) {
post.created_at = t.created_at || null;
post.views = (t.views!== undefined)? t.views: null;
post.likes = (t.likes!== undefined)? t.likes: null;
post.bookmarks = (t.bookmarks!== undefined)? t.bookmarks: null;
post.replies = (t.replies!== undefined)? t.replies: null;
post.retweets = (t.retweets!== undefined)? t.retweets: null;
} else if (vx) {
post.likes = (vx.likes!== undefined)? vx.likes: null;
post.replies = (vx.replies!== undefined)? vx.replies: null;
post.retweets = (vx.retweets!== undefined)? vx.retweets: null;
}
if (t && t.article && t.article.content && Array.isArray(t.article.content.blocks)) {
post.is_article = true;
post.title = t.article.title || null;
for (const b of t.article.content.blocks) {
const s = (b && b.text? String(b.text): '').trim();
if (s) post.paragraphs.push({ type: (b && b.type) || 'unstyled', text: s});
}
} else if (t && t.text &&!/^https:\/\/x\.com\/i\/article\//.test(t.text)) {
post.paragraphs.push({ type: 'unstyled', text: t.text});
} else if (vx) {
if (vx.article && vx.article.title) { post.is_article = true; post.title = vx.article.title; post.partial = true;}
if (vx.text &&!/^https:\/\/x\.com\/i\/article\//.test(vx.text)) post.paragraphs.push({ type: 'unstyled', text: vx.text});
if (vx.article && vx.article.preview_text) post.paragraphs.push({ type: 'preview', text: vx.article.preview_text});
if (post.is_article) post.partial = true;
}
post.text = composeText(post);
return post;
}

function composeText(post) {
const lines = [];
const author = '@' + post.author_screen_name + '（' + post.author_name + (post.followers!== null? '，粉丝 ' + post.followers: '') + '）';
lines.push('原帖：' + post.url);
lines.push('作者：' + author);
if (post.created_at) lines.push('发帖时间：' + post.created_at);
if (post.views!== null) lines.push('数据：浏览 ' + post.views + ' · 点赞 ' + post.likes + ' · 收藏 ' + post.bookmarks + ' · 回复 ' + post.replies + ' · 转发 ' + post.retweets);
else if (post.likes!== null) lines.push('数据：点赞 ' + post.likes + ' · 回复 ' + post.replies + ' · 转发 ' + post.retweets);
lines.push('');
if (post.is_article && post.title) { lines.push('' + post.title); lines.push('');}
for (const p of post.paragraphs) {
if (p.type === 'preview') { lines.push('（备用接口仅提供预览）'); lines.push(p.text);}
else lines.push(p.text, '');
}
lines.push('（来源：' + post.source + ' 公开只读接口，经 xread 中继整理；数据为抓取时点值）');
return lines.join('\n');
}

// Post cache via Cache API (600s) — cuts upstream calls and latency.
async function getPost(user, id) {
const key = new Request('https://cache.xread.internal/post/' + user + '/' + id);
try {
const hit = await caches.default.match(key);
if (hit) return await hit.json();
} catch (e) { /* cache optional */}
const post = await fetchPostRaw(user, id);
if (post) {
try {
const resp = new Response(JSON.stringify(post), { headers: { 'content-type': 'application/json', 'cache-control': 'max-age=600'}});
await caches.default.put(key, resp);
} catch (e) { /* ignore */}
}
return post;
}

// Best-effort per-IP fixed-window rate limit (per isolate): 120 req / 10 min.
const rlMap = new Map();
function rateLimited(request) {
const ip = request.headers.get('cf-connecting-ip') || 'unknown';
const now = Date.now();
const win = Math.floor(now / 600000);
const k = ip + ':' + win;
const n = (rlMap.get(k) || 0) + 1;
rlMap.set(k, n);
if (rlMap.size > 5000) rlMap.clear();
return n > 120;
}

const json = (obj, status) => new Response(JSON.stringify(obj), {
status: status || 200,
headers: { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*'}
});

// ---------------- MCP (stateless Streamable HTTP, JSON-RPC 2.0) ----------------
const TOOLS = [
{
name: 'read_x_post',
title: 'Read X post (full text)',
description: '读取一条公开 X（Twitter）帖子或 X 长文的完整全文。给出 url（帖子链接），或 user + id。返回作者、标题、正文全文与互动数据。Use whenever the user shares an X/Twitter post link and wants its content read, summarized or commented on. Read-only, public posts only.',
inputSchema: {
type: 'object',
properties: {
url: { type: 'string', description: 'X post URL, e.g. https://x.com/<user>/status/<id>'},
user: { type: 'string', description: 'Author screen name (without @). Alternative to url.'},
id: { type: 'string', description: 'Numeric post/status id. Alternative to url.'}
}
},
annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true}
},
{
name: 'search',
title: 'Find an X post by link',
description: 'Deep-research style search: pass an X post URL (or @user/status id) as the query; returns the matching post as a fetchable result with id, title and url.',
inputSchema: { type: 'object', properties: { query: { type: 'string'}}, required: ['query']},
annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true}
},
{
name: 'fetch',
title: 'Fetch an X post document',
description: 'Fetch the full document of a public X post. id is the canonical post URL returned by search (or any x.com/<user>/status/<id> URL). Returns id, title, full text, url and metadata.',
inputSchema: { type: 'object', properties: { id: { type: 'string'}}, required: ['id']},
annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true}
}
];

async function toolCall(name, args) {
args = args || {};
if (name === 'read_x_post') {
const ref = parseRef(args.url, args.user, args.id);
if (!ref) return { isError: true, text: '参数无效：请提供帖子链接 url，或 user + id。'};
const post = await getPost(ref.user, ref.id);
if (!post) return { isError: true, text: '读取失败：公开接口暂时不可用，或帖子不存在/不可见。'};
return {
text: post.text,
structured: {
id: post.url, url: post.url, title: post.title || '',
author: '@' + post.author_screen_name + (post.author_name? '（' + post.author_name + '）': ''),
created_at: post.created_at, is_article: post.is_article, partial: post.partial,
stats: { views: post.views, likes: post.likes, bookmarks: post.bookmarks, replies: post.replies, retweets: post.retweets},
paragraphs: post.paragraphs, text: post.text
}
};
}
if (name === 'search') {
const ref = parseRef(args.query, '', '');
if (!ref) return { structured: { results: []}, text: JSON.stringify({ results: []})};
const post = await getPost(ref.user, ref.id);
if (!post) return { structured: { results: []}, text: JSON.stringify({ results: []})};
const title = post.title || ('@' + post.author_screen_name + ' 的帖子 ' + post.id);
const results = [{ id: post.url, title, url: post.url}];
return { structured: { results}, text: JSON.stringify({ results})};
}
if (name === 'fetch') {
const ref = parseRef(args.id, '', '');
if (!ref) return { isError: true, text: 'id 无效：应为帖子链接（含 /<user>/status/<id>）。'};
const post = await getPost(ref.user, ref.id);
if (!post) return { isError: true, text: '读取失败：公开接口暂时不可用，或帖子不存在/不可见。'};
const doc = {
id: post.url, title: post.title || ('@' + post.author_screen_name + ' 的帖子'), text: post.text, url: post.url,
metadata: {
author: '@' + post.author_screen_name, author_name: post.author_name, followers: post.followers,
created_at: post.created_at, is_article: post.is_article, partial: post.partial,
views: post.views, likes: post.likes, bookmarks: post.bookmarks, replies: post.replies, retweets: post.retweets,
source: post.source
}
};
return { structured: doc, text: JSON.stringify(doc)};
}
return null; // unknown tool
}

async function handleMcp(request) {
let body;
try { body = await request.json();} catch (e) {
return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error'}}, 400);
}
const single = async (msg) => {
if (!msg || msg.jsonrpc!== '2.0' || typeof msg.method!== 'string') {
return { jsonrpc: '2.0', id: (msg && msg.id)?? null, error: { code: -32600, message: 'Invalid Request'}};
}
const isNotification = msg.id === undefined || msg.id === null;
switch (msg.method) {
case 'initialize': {
const pv = (msg.params && typeof msg.params.protocolVersion === 'string')? msg.params.protocolVersion: '2025-03-26';
return { jsonrpc: '2.0', id: msg.id, result: {
protocolVersion: pv,
capabilities: { tools: { listChanged: false}},
serverInfo: { name: 'xread', title: 'X Read — X 公开帖子全文读取', version: '2.0.0'},
instructions: '当用户给出 X（Twitter）帖子链接并希望阅读、总结、分析或评论时，调用 read_x_post 取得全文（长文含完整正文与段落结构），不要凭标题或预览臆测内容。'
}};
}
case 'ping': return { jsonrpc: '2.0', id: msg.id, result: {}};
case 'tools/list': return { jsonrpc: '2.0', id: msg.id, result: { tools: TOOLS}};
case 'tools/call': {
const name = msg.params && msg.params.name;
const out = await toolCall(name, msg.params && msg.params.arguments);
if (out === null) return { jsonrpc: '2.0', id: msg.id, error: { code: -32602, message: 'Unknown tool: ' + name}};
const content = [{ type: 'text', text: out.text}];
const result = { content, isError:!!out.isError};
if (out.structured) result.structuredContent = out.structured;
return { jsonrpc: '2.0', id: msg.id, result};
}
default:
if (isNotification || msg.method.startsWith('notifications/')) return null;
return { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Method not found: ' + msg.method}};
}
};
if (Array.isArray(body)) {
const outs = [];
for (const m of body) { const o = await single(m); if (o) outs.push(o);}
if (!outs.length) return new Response(null, { status: 202});
return json(outs);
}
const out = await single(body);
if (out === null) return new Response(null, { status: 202});
return json(out);
}

// ---------------- OpenAPI (for Custom GPT Actions fallback) ----------------
function openapiDoc(origin) {
return {
openapi: '3.1.0',
info: { title: 'X Read — X 公开帖子全文读取', version: '2.0.0', description: '读取公开 X 帖子/长文全文。只读，无需登录。'},
servers: [{ url: origin}],
paths: {
'/api/read': {
get: {
operationId: 'readXPost',
summary: '按链接读取一条公开 X 帖子全文',
parameters: [
{ name: 'url', in: 'query', required: false, schema: { type: 'string'}, description: 'X 帖子链接，如 https://x.com/<user>/status/<id>'},
{ name: 'u', in: 'query', required: false, schema: { type: 'string'}, description: '作者用户名（与 id 二选一于 url）'},
{ name: 'id', in: 'query', required: false, schema: { type: 'string'}, description: '帖子数字 ID'}
],
responses: {
'200': { description: '帖子全文与元数据', content: { 'application/json': { schema: { type: 'object'}}}},
'400': { description: '参数无效'},
'502': { description: '上游公开接口不可用'}
}
}
}
}
};
}

// Browser help only. Text readers (including */*) keep the original response.
const BROWSER_HELP = "<!doctype html><html lang=\"zh-CN\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><meta name=\"theme-color\" content=\"#0a0a0c\"><title>xread · Made by Yong</title><meta name=\"description\" content=\"读取公开 X 帖子与长文。只读，无需登录；支持纯文本、JSON 和 MCP。\"><style>:root{color-scheme:dark;--bg:#0a0a0c;--panel:#141417;--line:#26262b;--text:#f4f4f5;--muted:#a1a1aa;--accent:#f5a623}*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:16px/1.75 Inter,-apple-system,BlinkMacSystemFont,\"Segoe UI\",\"PingFang SC\",\"Microsoft YaHei\",sans-serif}a{color:var(--accent);text-underline-offset:3px}header,main,footer{max-width:920px;margin:auto;padding:24px}header{display:flex;justify-content:space-between;align-items:center;gap:12px;border-bottom:1px solid var(--line);flex-wrap:wrap}.brand{font-weight:800;letter-spacing:-.03em;font-size:19px;color:var(--text);text-decoration:none}.brand b{color:var(--accent)}.muted{color:var(--muted);font-size:13px}.kicker{font-size:11px;letter-spacing:.12em;font-weight:700;color:var(--accent)}h1{font-size:clamp(32px,6vw,50px);line-height:1.2;letter-spacing:-.03em;margin:16px 0}main{padding-top:56px;padding-bottom:64px}.lead{color:var(--muted);max-width:650px;margin:10px 0 24px}.card{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:22px;margin-top:18px;min-width:0}label{display:block;font-size:14px;font-weight:700;margin-bottom:9px}.row{display:flex;gap:10px}input{flex:1;min-width:0;padding:12px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--text);font:inherit}button{font:inherit;font-weight:700;background:var(--accent);color:var(--bg);border:0;border-radius:8px;padding:10px 18px;cursor:pointer;white-space:nowrap}a:focus-visible,button:focus-visible,input:focus-visible{outline:2px solid var(--accent);outline-offset:3px}h2{font-size:18px;letter-spacing:-.02em;margin:0 0 12px}dl{display:grid;grid-template-columns:110px 1fr;gap:8px;margin:0}dt{font-weight:700}dd{margin:0;color:var(--muted);overflow-wrap:anywhere}code{font:13px/1.6 ui-monospace,SFMono-Regular,Consolas,monospace;color:var(--accent);overflow-wrap:anywhere}footer{border-top:1px solid var(--line);color:var(--muted);font-size:13px}@media(max-width:550px){header,main,footer{padding:18px}main{padding-top:38px;padding-bottom:40px}.row{flex-direction:column}.card{padding:16px}dl{grid-template-columns:1fr}dd{margin-bottom:8px}}</style></head><body><header><a class=\"brand\" href=\"/\">xread · Made by <b>Yong</b></a><a class=\"muted\" href=\"https://madebyyong.com/\">More by Yong</a></header><main><p class=\"kicker\">READ-ONLY · PUBLIC POSTS</p><h1>读取 X 公开帖子与长文</h1><p class=\"lead\">粘贴公开帖子链接，以纯文本读取正文与可用的互动数据。无需登录，也不会代替你发布内容；上游只返回预览时会如实标明。</p><section class=\"card\"><form action=\"/\" method=\"get\"><label for=\"url\">X 帖子链接</label><div class=\"row\"><input id=\"url\" name=\"url\" type=\"url\" required placeholder=\"https://x.com/username/status/123…\" autocomplete=\"off\"><button type=\"submit\">读取正文</button></div></form><p class=\"muted\">示例格式：<a href=\"/?u=jack&amp;id=20\">/?u=jack&amp;id=20</a>（是否可读取取决于公开接口）</p></section><section class=\"card\"><h2>机器接口</h2><dl><dt>纯文本</dt><dd><code>GET /?url=&lt;X 帖子链接&gt;</code></dd><dt>JSON API</dt><dd><code>GET /api/read?url=&lt;X 帖子链接&gt;</code></dd><dt>MCP</dt><dd><code>POST /mcp</code> · ChatGPT 连接器</dd><dt>OpenAPI</dt><dd><a href=\"/openapi.json\"><code>GET /openapi.json</code></a></dd></dl></section><p class=\"muted\">仅转发公开接口数据。帖子可能删除、限制访问或只提供预览；互动数据为获取时点值。</p></main><footer><a href=\"https://madebyyong.com/\">Made by Yong</a> · Independent tools · <a href=\"https://madebyyong.com/privacy\">Privacy</a></footer></body></html>";
function prefersHtml(request) {
  const accept = request.headers.get('accept') || '';
  let html=0, plain=0;
  for (const token of accept.split(',')) {
    const [type,...params]=token.trim().toLowerCase().split(';');
    const qParam=params.find(p=>p.trim().startsWith('q='));
    const q=qParam?Number(qParam.trim().slice(2)):1;
    if(!Number.isFinite(q)||q<=0||q>1) continue;
    if(type.trim()==='text/html')html=Math.max(html,q);
    if(type.trim()==='text/plain')plain=Math.max(plain,q);
  }
  return html>0&&html>plain;
}

// ---------------- Routes ----------------
export default {
async fetch(request) {
const url = new URL(request.url);
const path = url.pathname;

if (path === '/mcp') {
if (request.method === 'POST') {
if (rateLimited(request)) return json({ error: 'rate_limited'}, 429);
return handleMcp(request);
}
return json({ error: 'method_not_allowed', detail: 'MCP endpoint: POST JSON-RPC here. Tools: read_x_post, search, fetch.'}, 405);
}

if (path === '/openapi.json') return json(openapiDoc(url.origin));

if (path === '/api/read') {
if (rateLimited(request)) return json({ ok: false, error: 'rate_limited'}, 429);
const ref = parseRef(url.searchParams.get('url'), url.searchParams.get('u'), url.searchParams.get('id'));
if (!ref) return json({ ok: false, error: 'invalid_ref', detail: 'Provide?url=<x post link> or?u=<user>&id=<status id>.'}, 400);
const post = await getPost(ref.user, ref.id);
if (!post) return json({ ok: false, error: 'upstream_unavailable'}, 502);
return new Response(JSON.stringify({
ok: true, id: post.id, url: post.url,
author: { screen_name: post.author_screen_name, name: post.author_name, followers: post.followers},
created_at: post.created_at,
stats: { views: post.views, likes: post.likes, bookmarks: post.bookmarks, replies: post.replies, retweets: post.retweets},
is_article: post.is_article, title: post.title, partial: post.partial, source: post.source,
paragraphs: post.paragraphs, text: post.text
}), { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=300', 'access-control-allow-origin': '*'}});
}

if (path === '/') {
const help = [
'xread — X 公开帖子全文读取（只读）',
'用法一：' + url.origin + '/?url=<X帖子链接>',
'用法二：' + url.origin + '/?u=<用户名>&id=<帖子ID>',
'返回纯文本：普通帖返回正文；长文返回标题 + 全文。',
'机器接口：POST /mcp（MCP，ChatGPT 连接器）；GET /api/read（JSON）；GET /openapi.json（Actions 模式）'
].join('\n');
const text = (body, status) => new Response(body, { status: status || 200, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=300'}});
const hasParams = url.searchParams.has('url') || url.searchParams.has('u') || url.searchParams.has('id');
if (request.method === 'GET' && !hasParams && prefersHtml(request)) return new Response(BROWSER_HELP, {headers:{'content-type':'text/html; charset=utf-8','cache-control':'no-store','vary':'Accept','x-content-type-options':'nosniff'}});
if (request.method === 'GET' && !hasParams) return new Response(help,{headers:{'content-type':'text/plain; charset=utf-8','cache-control':'public, max-age=300','vary':'Accept'}});
const ref = parseRef(url.searchParams.get('url'), url.searchParams.get('u'), url.searchParams.get('id'));
if (!ref) return text(help, hasParams? 400: 200);
if (rateLimited(request)) return text('请求过于频繁，请稍后再试。', 429);
const post = await getPost(ref.user, ref.id);
if (!post) return text('读取失败：两个公开接口暂时都不可用，请稍后再试。', 502);
return text(post.text);
}

return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8'}});
}
};
