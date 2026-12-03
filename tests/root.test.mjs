import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const source=readFileSync(new URL('../_worker.js',import.meta.url),'utf8');
const {default:worker}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const request=(path,options={})=>worker.fetch(new Request('https://xread.madebyyong.com'+path,options));
test('browser-only root, explicit Accept and no cached variant leak',async()=>{
 const r=await request('/',{headers:{accept:'text/html,application/xhtml+xml,*/*;q=0.8'}});
 assert.equal(r.status,200);assert.match(r.headers.get('content-type'),/text\/html/);assert.equal(r.headers.get('vary'),'Accept');
 assert.match(await r.text(),/Made by <b>Yong<\/b>/);
 for(const accept of ['*/*','text/plain','text/html;q=0,text/plain','text/html;q=0.5,text/plain;q=1','']){
  const p=await request('/',{headers:{accept}});assert.match(p.headers.get('content-type'),/text\/plain/);
  assert.match(await p.text(),/^xread — X 公开帖子全文读取（只读）/);
 }
});
test('query reader and JSON API preserve invalid-ref contract',async()=>{
 const r=await request('/?url=https://example.com/',{headers:{accept:'text/html'}});
 assert.equal(r.status,400);assert.match(r.headers.get('content-type'),/text\/plain/);
 const j=await request('/api/read?url=https://example.com/');
 assert.equal(j.status,400);assert.equal((await j.json()).error,'invalid_ref');
});
test('OpenAPI and MCP endpoints preserve machine contract',async()=>{
 const d=await request('/openapi.json');assert.equal(d.status,200);assert.equal((await d.json()).paths['/api/read'].get.operationId,'readXPost');
 const method=await request('/mcp');assert.equal(method.status,405);
 const rpc=await request('/mcp',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list'})});
 assert.equal(rpc.status,200);assert.deepEqual((await rpc.json()).result.tools.map(t=>t.name),['read_x_post','search','fetch']);
});
