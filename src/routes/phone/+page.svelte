<script lang="ts">
 import { onMount } from 'svelte';
 import { fire } from './board.remote';
 import { trackConnection } from '../../lib/realtime/connection';
 import type { PhoneRuntime } from '../../lib/phone/runtime';
 let canvas: HTMLCanvasElement;
 let host: HTMLElement;
 let runtime: PhoneRuntime | null = null;
 let ready = $state(false);
 let failure = $state('');
 let phase = $state('ready');
 let remaining = $state(8);
 let pull = $state(0);
 let loaded = $state(false);
 let sent = $state(0);
 const queue: { power: number; requestId: string }[] = [];
 let sessionId = $state('');
 let variant = $state(-1);
 let connected = $state(false);
 let sending = false;
 let alive = true;
 async function flush() {
  if (sending || !connected) return;
  sending = true;
  try {
   while (queue.length && alive) {
    const shot = queue[0];
    await fire({ angle: 0, power: shot.power, randomness: 0, requestId: shot.requestId, sessionId, variant });
    queue.shift(); sent++; failure = '';
   }
  } catch (error) {
   const status = (error as { status?: number }).status;
   if (status === 410 || status === 409) {
    queue.shift(); failure = '投球の期限が切れました。次の玉を発射できます。';
   } else failure = '盤面への接続を待っています';
   // Unknown outcomes retain the same request ID on automatic retry.
  }
  finally { sending = false; }
 }
 onMount(() => {
  let disposed = false;
  let source: EventSource | null = null;
  let releaseStream = () => {};
  let avoid = -1;
  try { avoid = Number(sessionStorage.getItem('bagatelle-variant') ?? -1); } catch { /* private storage */ }
  const joined = fetch('/api/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ role: 'phone' }) });
  const seenRefills = new Set<number>();
  let earlyRefills = 0;
  let starting = false;
  const heartbeat = () => {
   void fetch('/api/phone-stream', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId }) }).catch(() => {});
  };
  const timer = setInterval(heartbeat, 10_000);
  const retryTimer = setInterval(() => { if (queue.length) void flush(); }, 2_000);
  const visibility = () => { if (document.visibilityState === 'visible') heartbeat(); };
  document.addEventListener('visibilitychange', visibility);
  void joined.then(async response => {
  if (!response.ok) throw new Error('参加セッションを作成できませんでした');
  const identity = await response.json() as { sessionId: string };
  if (disposed) return;
  sessionId = identity.sessionId;
  source = new EventSource(`/api/phone-stream?avoid=${avoid}`);
  releaseStream = trackConnection(source, 'phone');
  source.onerror = () => { connected = false; };
  source.addEventListener('refill', (event) => {
   const refill = JSON.parse((event as MessageEvent).data) as { id: number; count: number };
   if (seenRefills.has(refill.id)) return;
   seenRefills.add(refill.id);
   if (runtime) runtime.addStock(refill.count); else earlyRefills += refill.count;
  });
  source.addEventListener('assignment', (event) => {
   const identity = JSON.parse((event as MessageEvent).data) as { variant: number };
   variant = identity.variant;
   connected = true;
   heartbeat();
   void flush();
   try { sessionStorage.setItem('bagatelle-variant', String(variant)); } catch { /* private storage */ }
   if (runtime || starting) return;
   starting = true;
   void import('../../lib/phone/runtime').then(({ createPhoneRuntime }) => {
   if (disposed) return;
   runtime = createPhoneRuntime({ canvas, host, variant,
    onReady: () => ready = true,
    onState: state => { phase = state.phase; remaining = state.remaining; pull = state.pull; loaded = state.loaded; },
    onExit: power => { queue.push({ power, requestId: crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}` }); void flush(); }
   });
   (window as unknown as { __bagatellePhone?: PhoneRuntime }).__bagatellePhone = runtime;
   if (earlyRefills) { runtime.addStock(earlyRefills); earlyRefills = 0; }
   }).catch(error => failure = error instanceof Error ? error.message : String(error));
  });
  }).catch(error => failure = error instanceof Error ? error.message : String(error));
  return () => { disposed = true; alive = false; releaseStream(); clearInterval(timer); clearInterval(retryTimer); document.removeEventListener('visibilitychange', visibility); runtime?.dispose(); runtime = null; };
 });
</script>

<svelte:head>
 <title>手もとの発射台 | bagatelle</title>
 <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
 <meta name="theme-color" content="#e6dfd3" />
</svelte:head>

<main class="phone" bind:this={host} data-ready={ready} data-phase={phase} data-loaded={loaded} data-pull={pull} data-remaining={remaining} data-sent={sent} data-session-id={sessionId} data-variant={variant} data-connected={connected}>
 <canvas bind:this={canvas} tabindex="0" aria-label="木製の発射台。右の四角い棒を下へ引くと玉が入り、素早く押し上げるか、さらに引いて離すと発射します。キーボードではスペースキーを押して離します。"></canvas>
 {#if failure}<p class="connection-status" role="status">{failure}</p>{/if}
</main>

<style>
 :global(html, body) { margin: 0; height: 100%; background: #d9d2c6; }
 .phone { position: fixed; inset: 0; width: min(100%, 520px); margin: auto; overflow: hidden; background: #e6dfd3; }
 canvas { display: block; width: 100%; height: 100%; touch-action: none; cursor: grab; outline-offset: -4px; }
 .connection-status { position: absolute; bottom: 12px; left: 16px; right: 16px; color: #513e2d; font: 14px sans-serif; }
</style>
