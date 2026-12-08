// REVISTA · Vista previa enriquecida (Open Graph) para bots de WhatsApp, Facebook, Instagram, Telegram y buscadores.
// Para visitantes humanos no consulta nada y entrega directo el sitio estático (0 impacto).

const API_BASE = 'https://revista-api.revista-backend.workers.dev';
const BOT_RE = /WhatsApp|facebookexternalhit|Facebot|meta-externalagent|Instagram|TelegramBot|Twitterbot|Discordbot|Slackbot|LinkedInBot|Applebot|Pinterest|Googlebot|Embedly|SkypeUriPreview/i;

function esc(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

const BASE_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'strict-origin-when-cross-origin'
};

export async function onRequestGet({ request, next }) {
  const ua = request.headers.get('User-Agent') || '';
  if (!BOT_RE.test(ua)) {
    return next();
  }

  const url = new URL(request.url);
  const partes = url.pathname.split('/').filter(Boolean);
  if (partes.length !== 1) return next();

  const slug = partes[0].toLowerCase();
  if (!slug || slug === 'admin' || slug.includes('.')) return next();

  try {
    const resp = await fetch(`${API_BASE}/api/brand?slug=${encodeURIComponent(slug)}`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(4000)
    });
    if (resp.status === 404) {
      const html404 = `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <title>Tienda no encontrada · REVISTA</title>
  <meta name="robots" content="noindex, nofollow">
</head>
<body><h1>Tienda no encontrada</h1><p>Este enlace no corresponde a una tienda activa en REVISTA.</p></body>
</html>`;
      return new Response(html404, {
        status: 404,
        headers: { ...BASE_HEADERS, 'Cache-Control': 'public, max-age=60' }
      });
    }
    if (!resp.ok) return next();

    const brand = await resp.json();
    const activo = brand.activo !== false;
    const nombre = esc(brand.nombre || 'Catálogo digital');
    const desc = esc(activo ? 'Explora nuestro catálogo digital' : 'En mantenimiento · Volveremos pronto');
    const slugCanon = encodeURIComponent(String(brand.slug || slug).toLowerCase());
    const canonical = esc(`${url.origin}/${slugCanon}`);
    const imgRaw = String(brand.logo || brand.favicon || `${url.origin}/admin/icon-512.png`).trim();
    const imagen = /^https:\/\//i.test(imgRaw) ? esc(imgRaw) : '';

    const html = `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <title>${nombre} · REVISTA</title>
  <meta name="description" content="${desc}">
  <link rel="canonical" href="${canonical}">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="${nombre}">
  <meta property="og:title" content="${nombre}">
  <meta property="og:description" content="${desc}">
  <meta property="og:url" content="${canonical}">
  ${imagen ? `<meta property="og:image" content="${imagen}">\n  <meta property="og:image:alt" content="Logo de ${nombre}">` : ''}
  <meta name="twitter:card" content="summary">
  <meta name="twitter:title" content="${nombre}">
  <meta name="twitter:description" content="${desc}">
  ${imagen ? `<meta name="twitter:image" content="${imagen}">` : ''}
</head>
<body><h1>${nombre}</h1><p>${desc}</p></body>
</html>`;

    return new Response(html, {
      status: 200,
      headers: {
        ...BASE_HEADERS,
        'Cache-Control': 'public, max-age=300'
      }
    });
  } catch {
    return next();
  }
}
