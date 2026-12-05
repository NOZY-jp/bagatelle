/** HTTP cancellation across an external DO binding is best-effort; close explicitly too. */
export function trackConnection(source: EventSource, role: 'phone' | 'screen' | 'viewer') {
 let id = '';
 let closed = false;
 const control = (connectionId: string, action: 'touch' | 'close') => fetch(`/api/connection/${role}`, {
  method: 'POST', keepalive: true, headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ connectionId, action })
 }).catch(() => {});
 const registered = (event: MessageEvent<string>) => {
  const next = (JSON.parse(event.data) as { connectionId: string }).connectionId;
  if (id && id !== next) void control(id, 'close');
  id = next;
  if (closed) void control(id, 'close');
 };
 source.addEventListener('connection', registered);
 const timer = role === 'viewer' ? setInterval(() => { if (id) void control(id, 'touch'); }, 10_000) : undefined;
 return () => {
  if (closed) return;
  closed = true;
  if (timer !== undefined) clearInterval(timer);
  source.close();
  if (id) void control(id, 'close');
 };
}
