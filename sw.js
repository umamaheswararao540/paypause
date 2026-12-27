// Receives content shared from other apps (Android, installed app).
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'POST' || !url.pathname.endsWith('/share')) return;
  e.respondWith((async () => {
    const form = await e.request.formData();
    await caches.delete('share');
    const cache = await caches.open('share');
    const text = ['title', 'text', 'url'].map((k) => form.get(k)).filter(Boolean).join('\n');
    if (text) await cache.put('shared-text', new Response(text));
    const file = form.get('file');
    if (file && file.size) await cache.put('shared-file', new Response(file, { headers: { 'Content-Type': file.type } }));
    return Response.redirect('./?shared=1', 303);
  })());
});
