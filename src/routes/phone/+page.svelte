<script lang="ts">
 import { onMount } from 'svelte';
 import { fire } from './board.remote';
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
 let muted = $state(false);
 let sendError = $state(false);
 let pending = $state(0);
 const queue: { power: number; requestId: string }[] = [];
 let sessionId = $state('');
 let variant = $state(-1);
 let connected = $state(false);
 let sending = false;
 let alive = true;
 async function flush() {
  if (sending || !connected) return;
  sending = true; sendError = false;
  try {
   while (queue.length && alive) {
    const shot = queue[0];
    await fire({ angle: 0, power: shot.power, randomness: 0, requestId: shot.requestId, sessionId, variant });
    queue.shift(); pending = queue.length; sent++;
   }
  } catch { sendError = true; }
  finally { sending = false; }
 }
 let hint = $derived(phase === 'loading' ? 'ころがしています…' : phase === 'flying' ? '盤面へ' : phase === 'returning' ? '…' : phase === 'drawing' ? (loaded ? '押し上げるか、引いて離す' : '棒を下へ引いて、玉をひとつ') : loaded ? '押し上げるか、引いて離す' : remaining ? '木の棒を下へ引いて、玉をセット' : 'ストックが空になりました');
 onMount(() => {
  let disposed = false;
  sessionId = crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  let avoid = -1;
  try { avoid = Number(sessionStorage.getItem('bagatelle-variant') ?? -1); } catch { /* private storage */ }
  const source = new EventSource(`/api/phone-stream?sessionId=${sessionId}&avoid=${avoid}`);
  const seenRefills = new Set<number>();
  let earlyRefills = 0;
  let starting = false;
  const heartbeat = () => {
   void fetch('/api/phone-stream', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId }) }).catch(() => {});
  };
  const timer = setInterval(heartbeat, 10_000);
  const visibility = () => { if (document.visibilityState === 'visible') heartbeat(); };
  document.addEventListener('visibilitychange', visibility);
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
    onExit: power => { queue.push({ power, requestId: crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}` }); pending = queue.length; void flush(); }
   });
   (window as unknown as { __bagatellePhone?: PhoneRuntime }).__bagatellePhone = runtime;
   if (earlyRefills) { runtime.addStock(earlyRefills); earlyRefills = 0; }
   }).catch(error => failure = error instanceof Error ? error.message : String(error));
  });
  return () => { disposed = true; alive = false; source.close(); clearInterval(timer); document.removeEventListener('visibilitychange', visibility); runtime?.dispose(); runtime = null; };
 });
</script>

<svelte:head>
 <title>手もとの発射台 | bagatelle</title>
 <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
 <meta name="theme-color" content="#e6dfd3" />
</svelte:head>

<main class="phone" bind:this={host} data-ready={ready} data-phase={phase} data-loaded={loaded} data-pull={pull} data-remaining={remaining} data-sent={sent} data-session-id={sessionId} data-variant={variant} data-connected={connected}>
 <canvas bind:this={canvas} tabindex="0" aria-label="木製の発射台。右の四角い棒を下へ引くと玉が入り、素早く押し上げるか、さらに引いて離すと発射します。キーボードではスペースキーを押して離します。"></canvas>
 <header>
  <div><h1>手もとの発射台</h1><p aria-live="polite">ストック {remaining} <span>・</span> 盤面へ {sent}</p></div>
  <button class="sound" onclick={() => { muted = !muted; runtime?.setMuted(muted); }} aria-label={muted ? '音をオンにする' : '音をオフにする'} aria-pressed={!muted}>{muted ? '音 OFF' : '音 ON'}</button>
 </header>
 <footer>
  {#if failure}<p role="alert">読み込めませんでした: {failure}</p>
  {:else if !ready}<p>木の発射台を用意しています…</p>
  {:else}
   <p class="hint" aria-live="polite">{connected ? hint : '接続しています…'}</p>
   {#if remaining === 0 && !loaded && phase === 'ready'}<button onclick={() => runtime?.refill()}>玉を補充する</button>{/if}
   {#if sendError}<button class="retry" onclick={() => void flush()}>接続できませんでした · {pending}玉を再送する</button>
   {:else if pending}<p class="delivery" role="status">{pending}玉を送っています…</p>{/if}
  {/if}
 </footer>
</main>

<style>
 :global(html, body) { margin: 0; height: 100%; background: #d9d2c6; }
 .phone { position: fixed; inset: 0; width: min(100%, 520px); margin: auto; overflow: hidden; background: #e6dfd3; color: #69533d; font: 13px/1.6 system-ui, sans-serif; }
 canvas { display: block; width: 100%; height: 100%; touch-action: none; cursor: grab; outline-offset: -4px; }
 header { position: absolute; top: calc(20px + env(safe-area-inset-top)); left: 24px; right: 20px; display: flex; align-items: flex-start; justify-content: space-between; pointer-events: none; }
 h1 { margin: 0; font-size: 13px; font-weight: 600; letter-spacing: .12em; }
 header p { margin: 4px 0 0; font-size: 11px; color: #8b7258; font-variant-numeric: tabular-nums; }
 header span { margin: 0 5px; }
 button { pointer-events: auto; min-height: 44px; border: 1px solid #ac967a; border-radius: 6px; background: #eee5d6; color: #69533d; padding: 8px 14px; font: inherit; cursor: pointer; touch-action: manipulation; }
 .sound { min-width: 58px; margin-top: -9px; border-color: transparent; background: transparent; font-size: 11px; }
 footer { position: absolute; left: 16px; right: 16px; bottom: calc(12px + env(safe-area-inset-bottom)); display: flex; align-items: center; justify-content: center; gap: 8px; flex-wrap: wrap; pointer-events: none; }
 footer p { margin: 0; text-align: center; }
 .hint { font-size: 11px; letter-spacing: .06em; }
 .delivery { font-size: 11px; }
 .retry { font-size: 11px; }
</style>
