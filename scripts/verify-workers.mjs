import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { verifyBrowser } from './verify-workers-browser.mjs';

// Real workerd, generated Static Assets Worker and external DO namespace. No Cloudflare account.
const probe = createServer();
await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
const port = Number(process.env.WORKERS_TEST_PORT || probe.address().port);
await new Promise(resolve => probe.close(resolve));
const base = `http://localhost:${port}`;
const persist = await mkdtemp(`${tmpdir()}/bagatelle-workers-`);
const redirect = JSON.parse(await readFile('.wrangler/deploy/config.json', 'utf8'));
const webConfig = resolve('.wrangler/deploy', redirect.configPath);
let server;
let logs = '';
const streams = new Set();
async function start() {
 logs = '';
 server = spawn(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'dev', '--config', webConfig, '--config', 'workers/realtime/wrangler.jsonc', '--port', String(port), '--inspector-port', '0', '--persist-to', persist, '--var', 'AUTH_SECRET:integration-test-only-secret', '--var', 'SCREEN_TOKEN:integration-test-operator'], {
  detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false' }
 });
 for (const pipe of [server.stdout, server.stderr]) pipe.on('data', b => { logs = (logs+b).slice(-30000); });
 for (let i=0; i<300; i++) {
  if (server.exitCode !== null) throw new Error(logs);
  try { if ((await fetch(base+'/phone')).ok) return; } catch {}
  await delay(100);
 }
 throw new Error('Workers did not start\n'+logs);
}
async function stop() {
 await Promise.all([...streams].map(s=>s.close()));
 streams.clear();
 if (!server || server.exitCode !== null) return;
 const child = server;
 const ended = new Promise(r => child.once('exit',r));
 try { process.kill(-child.pid, 'SIGTERM'); } catch { return; }
 let killer;
 try { await Promise.race([ended, new Promise(resolve => { killer=setTimeout(() => { try { process.kill(-child.pid,'SIGKILL'); } catch {} resolve(); },5000); })]); }
 finally { clearTimeout(killer); }
}
class Client {
 cookie = '';
 async fetch(path, data, extra = {}) {
  const response = await fetch(base+path, { ...extra, method: data === undefined ? 'GET' : 'POST', headers: { cookie: this.cookie, origin: base, ...(data === undefined ? {} : { 'content-type':'application/json' }), ...extra.headers }, body: data === undefined ? undefined : JSON.stringify(data) });
  const cookies = response.headers.getSetCookie();
  if (cookies.length) this.cookie = cookies.map(v=>v.split(';')[0]).join('; ');
  return response;
 }
 async post(path, data, status = 200) {
  const response = await this.fetch(path,data);
  const text = await response.text();
  assert.equal(response.status,status, `${path}: ${text}`);
  return text ? JSON.parse(text) : undefined;
 }
 async join(role='phone') { return this.post('/api/session',{role, ...(role==='screen'?{token:'integration-test-operator'}:{})}); }
 async stream(path, headers={}) {
  const abort = new AbortController();
  const response = await this.fetch(path,undefined,{signal:abort.signal,headers});
  assert.equal(response.status,200, await (response.ok ? Promise.resolve('') : response.text()));
  assert.match(response.headers.get('cache-control'),/no-store/);
  const events=[];
  const reader = response.body.getReader();
  let buffer=''; let ended=false;
  void (async()=>{
   try {
    while (true) {
     const {done,value}=await reader.read(); if(done) break;
     buffer+=new TextDecoder().decode(value);
     let index;
     while((index=buffer.indexOf('\n\n'))!==-1) {
      const frame=buffer.slice(0,index);buffer=buffer.slice(index+2);
      const event=frame.match(/^event: (.+)$/m)?.[1];
      const data=frame.match(/^data: (.+)$/m)?.[1];
      if(event&&data) events.push({event,data:JSON.parse(data),id:frame.match(/^id: (.+)$/m)?.[1]});
     }
    }
   } catch(error) { if(!abort.signal.aborted) console.error(error.message); }
   finally { ended=true; }
  })();
  const role=path.startsWith('/api/phone-stream')?'phone':path.startsWith('/api/likes-stream')?'viewer':'screen';
  const connectionId=response.headers.get('x-realtime-connection');
  const result={events, close:async()=>{
   try { await this.fetch('/api/connection/'+role,{connectionId,action:'close'},{signal:AbortSignal.timeout(5000)}).then(r=>r.text()); }
   catch { /* The process may already be stopped. Lease cleanup is the fallback. */ }
   finally { abort.abort(); }
  }, ended:()=>ended, async wait(event,count=1) {
   for(let i=0;i<200;i++) { const found=events.filter(e=>e.event===event); if(found.length>=count) return found; await delay(25); }
   throw new Error(`Timeout waiting for ${count} ${event} events; got ${events.length}`);
  }};
  streams.add(result); return result;
 }
}
let timer;
try {
 await start();
 for(const path of ['/phone','/screen','/likes','/lab/corinth','/lab/ring']) assert.equal((await fetch(base+path)).status,200,path);
 const unauthorized = new Client();await unauthorized.post('/api/session',{role:'screen',token:'incorrect'},403);
 const screen = new Client(); const operator=await screen.join('screen');
 assert.equal((await screen.post('/api/session',{role:'screen'})).sessionId,operator.sessionId,'operator Cookie survives token removal');
 let generation=crypto.randomUUID(); let progress=0;
 const registration=generation;
 generation=(await screen.post('/api/screen/register',{generation:registration})).generation;
 assert.notEqual(generation,registration,'server allocates the physical-world generation');
 assert.equal((await screen.post('/api/screen/register',{generation:registration})).generation,generation,'registration retry keeps the physical world');
 let throws = await screen.stream('/api/stream?generation='+generation);
 const beat=()=>screen.post('/api/screen/heartbeat',{generation,ready:true,visible:true,progress:++progress});
 await beat(); timer=setInterval(()=>void beat().catch(()=>{}),1000);
 const viewer=new Client(); await viewer.join('viewer');
 const likes=await viewer.stream('/api/likes-stream');
 const phones=[]; const assignments=[]; const subscriptions=[];
 for(let i=0;i<36;i++) {
  const phone=new Client();await phone.join();const subscription=await phone.stream('/api/phone-stream');
  assignments.push((await subscription.wait('assignment'))[0].data); phones.push(phone);subscriptions.push(subscription);
 }
 assert.equal(new Set(assignments.map(a=>a.variant)).size,36,'36 distinct active variants');
 const replaced=await phones[0].stream('/api/phone-stream');
 assert.deepEqual((await replaced.wait('assignment'))[0].data,assignments[0]);
 for(let i=0;i<100&&!subscriptions[0].ended();i++) await delay(10);
 assert.ok(subscriptions[0].ended(),'same participant replaces old stream');
 subscriptions[0]=replaced;
 const inputs=Array.from({length:50},(_,i)=>({requestId:crypto.randomUUID(),angle:0,power:(i+1)/51,randomness:0}));
 const results=await Promise.all(inputs.map((input,i)=>phones[i%10].post('/api/throw',input)));
 const events=await throws.wait('throw',50);
 assert.equal(new Set(events.map(e=>e.data.throwId)).size,50);
 assert.deepEqual(events.map(e=>e.data.sequence),events.map(e=>e.data.sequence).toSorted((a,b)=>a-b));
 assert.ok(events.every(e=>String(e.data.sequence)===e.id),'SSE id fields');
 assert.equal((await phones[0].post('/api/throw',inputs[0])).throwId,results[0].throwId,'lost response retry');
 await phones[0].post('/api/throw',{...inputs[0],power:0.999},409);
 await phones[1].post('/api/throw/ack',{generation,throwId:results[0].throwId},401);
 assert.equal((await phones[1].fetch('/api/throw/'+results[0].throwId)).status,404);
 throws.close(); throws=await screen.stream('/api/stream?generation='+generation,{'last-event-id':String(events.at(-1).data.sequence)});
 assert.equal((await throws.wait('throw',50)).length,50,'pending replay does not confuse cursor with ACK');
 for(const result of results) await screen.post('/api/throw/ack',{generation,throwId:result.throwId});
 await screen.post('/api/throw/ack',{generation,throwId:results[0].throwId});
 assert.equal((await phones[0].fetch('/api/throw/'+results[0].throwId)).status,200);
 await screen.post('/api/pocket',{generation,throwId:results[0].id,count:2},204);
 await screen.post('/api/pocket',{generation,throwId:results[0].id,count:2},204);
 assert.equal((await subscriptions[0].wait('refill'))[0].data.count,2);
 assert.equal(subscriptions[1].events.filter(e=>e.event==='refill').length,0,'refill stays with owner');
 await screen.post('/api/pocket',{generation,throwId:results[0].id,count:3},409);
 const op={generation,operationId:crypto.randomUUID(),count:4,likes:400};
 const drop=await screen.post('/api/likes',op);assert.equal((await screen.post('/api/likes',op)).id,drop.id);
 await likes.wait('likes');assert.equal(likes.events.filter(e=>e.event==='likes').length,1);
 const replay=await phones[0].stream('/api/phone-stream');
 await replay.wait('refill'); assert.equal(replay.events.filter(e=>e.event==='refill').length,1);
 await screen.post('/api/screen/heartbeat',{generation,ready:true,visible:false,progress:++progress});
 await phones[0].post('/api/throw',{...inputs[0],requestId:crypto.randomUUID()},503);
 await beat(); await delay(1100);
 const unackedInput={requestId:crypto.randomUUID(),angle:0,power:0.4};
 const unacked=await phones[0].post('/api/throw',unackedInput);
 // Actual workerd process restart retains SQLite storage and the same physical-world generation.
 clearInterval(timer); await stop(); await start();
 throws=await screen.stream('/api/stream?generation='+generation);
 assert.equal((await throws.wait('throw'))[0].data.throwId,unacked.throwId);
 await beat();
 assert.equal((await phones[0].post('/api/throw',inputs[0])).throwId,results[0].throwId,'idempotency survives restart');
 await screen.post('/api/pocket',{generation,throwId:results[0].id,count:2},204);
 await screen.post('/api/throw/ack',{generation,throwId:unacked.throwId});
 const previous=generation; generation=(await screen.post('/api/screen/register',{generation:crypto.randomUUID()})).generation;
 await screen.post('/api/throw/ack',{generation:previous,throwId:unacked.throwId},409);
 throws=await screen.stream('/api/stream?generation='+generation);await beat();
 const staleInput={requestId:crypto.randomUUID(),angle:0,power:0.3};const stale=await phones[0].post('/api/throw',staleInput);
 generation=(await screen.post('/api/screen/register',{generation:crypto.randomUUID()})).generation;
 await phones[0].post('/api/throw',staleInput,410);
 await screen.post('/api/throw/ack',{generation,throwId:stale.throwId},410);
 // Public authority headers cannot forge operator access; Origin and size checks run at web entry.
 const forgery=await phones[0].fetch('/api/likes',op,{headers:{'x-room-role':'screen','x-room-subject':assignments[0].sessionId}});assert.equal(forgery.status,401);
 const cross=await screen.fetch('/api/likes',op,{headers:{origin:'https://other.invalid'}});assert.equal(cross.status,403);
 const oversized=await phones[0].fetch('/api/throw',{padding:'x'.repeat(9000)});assert.equal(oversized.status,413);
 // Deadline expiry rejects both a late ACK and the original request ID.
 throws=await screen.stream('/api/stream?generation='+generation);await beat();
 const expiredInput={requestId:crypto.randomUUID(),angle:0,power:0.2};
 const expired=await phones[0].post('/api/throw',expiredInput);
 await delay(10_100);
 await screen.post('/api/throw/ack',{generation,throwId:expired.throwId},410);
 await phones[0].post('/api/throw',expiredInput,410);
 await Promise.all([...streams].map(stream=>stream.close()));
 streams.clear();
 const capped=[];
 for(let i=0;i<256;i++) capped.push(await viewer.stream('/api/likes-stream'));
 const excess=await viewer.fetch('/api/likes-stream');assert.equal(excess.status,503,'room connection limit');await excess.text();
 await Promise.all(capped.map(stream=>stream.close()));
 const recovered=await viewer.stream('/api/likes-stream');recovered.close();
 console.log('Workers integration passed: 3 SSE streams, 36 variants, 50 ordered throws, response loss, replay, ACK, refill ownership, deduplication, process restart, generations, expiry, auth, 256-connection cap and explicit disconnect cleanup.');
 await verifyBrowser(base, 'integration-test-operator');
} catch(error) { console.error(logs); throw error; }
finally { clearInterval(timer);await stop();await rm(persist,{recursive:true,force:true}); }
