import assert from 'node:assert/strict';
import { chromium } from 'playwright';

/** Browser smoke test against the running pair, including Kit's real remote command. */
export async function verifyBrowser(base, screenToken) {
 const browser=await chromium.launch({headless:true,args:['--enable-unsafe-swiftshader','--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows']});
 const errors=[];
 let screen;
 try {
  screen=await browser.newPage({viewport:{width:600,height:450}});
  const phone=await browser.newPage({viewport:{width:390,height:640}});
  const likes=await browser.newPage({viewport:{width:400,height:400}});
  for(const page of [screen,phone,likes]) {
   page.setDefaultTimeout(60_000);
   page.setDefaultNavigationTimeout(60_000);
   page.on('pageerror',error=>errors.push(error.message));
   await page.addInitScript(()=>{
    window.relayEvents=[];
    window.relaySources=[];
    // Server expiry and replay must work even when the operator's wall clock is wrong.
    const originalNow=Date.now.bind(Date);
    Date.now=()=>originalNow()+86_400_000;
    const Native=window.EventSource;
    window.EventSource=class extends Native {
     constructor(...args) { super(...args); window.relaySources.push(this); for(const type of ['throw','likes','refill','assignment']) this.addEventListener(type,event=>window.relayEvents.push({type,data:JSON.parse(event.data)})); }
    };
   });
  }
  console.log('Browser: initializing screen');
  await screen.goto(base+'/screen?stage=funnel-nails'+(screenToken?'&token='+encodeURIComponent(screenToken):''));
  await screen.waitForFunction(()=>window.__bagatelleScreen?.runtime,undefined,{timeout:60_000});
  console.log('Browser: initializing phone');
  await phone.goto(base+'/phone');
  await phone.waitForSelector('[data-ready="true"]',{timeout:60_000});
  console.log('Browser: initializing likes');
  await likes.goto(base+'/likes');
  await likes.waitForFunction(()=>window.relayEvents !== undefined);
  await screen.bringToFront();
  console.log('Browser: remote fire');
  // The phone runtime's exit callback is the same remote command used by physical shots.
  await phone.evaluate(()=>window.__bagatellePhone.session.onExit(0.6));
  await phone.waitForSelector('[data-sent="1"]');
  await screen.waitForFunction(()=>window.relayEvents.some(e=>e.type==='throw'));
  const shot=await screen.evaluate(()=>window.relayEvents.find(e=>e.type==='throw').data);
  await screen.waitForFunction(id=>window.__bagatelleScreen.runtime.debugBalls().balls.some(b=>b.throwId===id),shot.id);
  await phone.waitForFunction(async id=>(await fetch('/api/throw/'+id).then(r=>r.json())).state==='generated',shot.throwId,{polling:100});
  await screen.evaluate(shot=>window.relaySources.at(-1).dispatchEvent(new MessageEvent('throw',{data:JSON.stringify(shot)})),shot);
  assert.equal(await screen.evaluate(id=>window.__bagatelleScreen.runtime.debugBalls().balls.filter(b=>b.throwId===id).length,shot.id),1,'same-world replay must not create a second physical marble');
  console.log('Browser: switching stage');
  // Moving to a new physical world registers a new generation before accepting again.
  const changed=screen.waitForResponse(r=>r.url().endsWith('/api/screen/register')&&r.status()===200,{timeout:90_000});
  await Promise.all([changed, screen.evaluate(()=>window.dispatchEvent(new KeyboardEvent('keydown',{key:'s'})))]);
  await phone.evaluate(()=>window.__bagatellePhone.session.onExit(0.5));
  await phone.waitForSelector('[data-sent="2"]');
  await screen.waitForFunction(()=>window.relayEvents.filter(e=>e.type==='throw').length===3);
  const next=await screen.evaluate(()=>window.relayEvents.filter(e=>e.type==='throw').at(-1).data);
  assert.notEqual(next.screenGeneration,shot.screenGeneration);
  // Match this actual clear's response ID, ignoring earlier replayable likes from the API tests.
  const escaped=screen.waitForResponse(r=>r.url().endsWith('/api/likes')&&r.request().method()==='POST'&&r.status()===200).then(response=>response.json());
  await Promise.all([escaped, screen.evaluate(()=>{const rt=window.__bagatelleScreen.runtime;for(let i=0;i<rt.state().holes;i++)rt.dropIntoHole(i);})]);
  console.log('Browser: waiting for clear');
  const drop=await escaped;
  await likes.waitForFunction(id=>window.relayEvents.some(e=>e.type==='likes'&&e.data.id===id),drop.id,{polling:100});
  assert.deepEqual(errors,[]);
  console.log('Browser smoke passed: /phone remote fire -> physical marble + ACK, hole clear -> /likes, new-world generation.');
 } catch (error) {
  console.error('Browser page errors:', errors);
  console.error('Screen failure:', await screen?.locator('.failure').allTextContents().catch(()=>[]));
  throw error;
 } finally {await browser.close();}
}
