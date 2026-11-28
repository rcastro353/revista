// Service Worker mínimo para habilitar instalación PWA (Chrome / Edge / Android).
// No guarda caché offline porque el panel requiere conexión en tiempo real.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});
