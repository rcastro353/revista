// REVISTA API · Cloudflare Worker (Cuenta B)
// Lee clientes y productos desde Cloudflare D1 (revista-db) y enlaza fotos de R2 (revista-fotos).

const CACHE_TTL_MS = 2 * 60 * 1000; // 2 minutos en caché de borde para cambios rápidos
const CONSERVAR_SEGUNDOS = 7 * 24 * 60 * 60;

function normalizar(valor) {
  return String(valor ?? '').trim().normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ');
}

function parseJsonArray(texto) {
  if (Array.isArray(texto)) return texto;
  try {
    const parsed = JSON.parse(String(texto || '[]'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function resolverFoto(valor, r2PublicUrl) {
  const s = String(valor || '').trim();
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  const base = String(r2PublicUrl || '').trim().replace(/\/+$/, '');
  const limpia = s.replace(/^\/+/, '');
  const codificada = limpia.split('/').map(encodeURIComponent).join('/');
  return base ? `${base}/${codificada}` : limpia;
}

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  const permitidos = String(env.ALLOWED_ORIGINS || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);

  let allowOrigin = permitidos[0] || '*';
  if (origin && (permitidos.includes(origin) || origin.endsWith('.revista-oti.pages.dev'))) {
    allowOrigin = origin;
  }

  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Expose-Headers': 'X-Revista-Estado, X-Revista-Fecha, X-Revista-Cliente',
    'Vary': 'Origin'
  };
}

function jsonResp(datos, status, request, env, extra = {}) {
  return new Response(JSON.stringify(datos), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...corsHeaders(request, env),
      ...extra
    }
  });
}

async function handleListaClientes(request, env) {
  const { results } = await env.DB.prepare(
    'SELECT nombre, slug FROM clients WHERE activo = 1 ORDER BY nombre ASC'
  ).all();

  const clientes = (results || [])
    .filter(c => c && c.slug && c.nombre)
    .map(c => ({ nombre: String(c.nombre).trim(), slug: String(c.slug).trim() }));

  return jsonResp({ clientes }, 200, request, env);
}

async function handleCatalogoCliente(slug, nocache, request, env, ctx) {
  const claveCache = new Request(
    new URL('/__revista_d1_v1__?slug=' + encodeURIComponent(slug), request.url).toString()
  );

  let guardada = null;
  try { guardada = await caches.default.match(claveCache); }
  catch {}

  if (!nocache && guardada) {
    const fecha = Number(guardada.headers.get('X-Revista-Fecha'));
    if (fecha > 0 && Date.now() - fecha < CACHE_TTL_MS) {
      return new Response(guardada.body, {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          'X-Revista-Estado': 'CACHE',
          'X-Revista-Fecha': String(fecha),
          ...corsHeaders(request, env)
        }
      });
    }
  }

  try {
    const cliente = await env.DB.prepare(
      `SELECT id, slug, nombre, color_hex, whatsapp, logo_url, favicon_url, splash_url
       FROM clients
       WHERE lower(slug) = ? AND activo = 1
       LIMIT 1`
    ).bind(slug).first();

    if (!cliente) {
      return jsonResp({ error: 'Catálogo no encontrado o desactivado.' }, 404, request, env);
    }

    const { results: productosRaw } = await env.DB.prepare(
      `SELECT id, nombre, codigo, categorias, precio, promocion, precio_descuento, fotos
       FROM products
       WHERE client_id = ? AND activo = 1
       ORDER BY orden DESC, created_at DESC`
    ).bind(cliente.id).all();

    const r2Base = env.R2_PUBLIC_URL || '';
    const payload = {
      cliente: {
        nombre: String(cliente.nombre || cliente.slug).trim(),
        slug: String(cliente.slug).trim(),
        color: String(cliente.color_hex || '#77b6d4').trim(),
        whatsapp: String(cliente.whatsapp || '').trim(),
        logo: resolverFoto(cliente.logo_url, r2Base),
        favicon: resolverFoto(cliente.favicon_url, r2Base),
        splash: resolverFoto(cliente.splash_url, r2Base)
      },
      productos: (productosRaw || []).map(p => {
        const categorias = parseJsonArray(p.categorias)
          .map(c => String(c || '').trim())
          .filter(Boolean);
        const fotos = parseJsonArray(p.fotos)
          .map(f => resolverFoto(f, r2Base))
          .filter((u, i, arr) => u && arr.indexOf(u) === i);
        const descuento = p.precio_descuento != null ? String(p.precio_descuento) : '';
        return {
          nombre: String(p.nombre || '').trim(),
          codigo: String(p.codigo || '').trim(),
          precio: p.precio != null ? String(p.precio) : '',
          descuento,
          promocion: Boolean(p.promocion) && Number(p.precio_descuento) > 0,
          categorias,
          fotos
        };
      })
    };

    const ahora = String(Date.now());
    const cuerpo = JSON.stringify(payload);
    const paraCache = new Response(cuerpo, {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=' + CONSERVAR_SEGUNDOS,
        'X-Revista-Fecha': ahora
      }
    });
    if (ctx && typeof ctx.waitUntil === 'function') {
      ctx.waitUntil(caches.default.put(claveCache, paraCache.clone()).catch(() => {}));
    }

    return new Response(cuerpo, {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-Revista-Estado': 'ACTUALIZADO',
        'X-Revista-Fecha': ahora,
        'X-Revista-Cliente': encodeURIComponent(payload.cliente.nombre),
        ...corsHeaders(request, env)
      }
    });
  } catch (error) {
    if (guardada) {
      return new Response(guardada.body, {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          'X-Revista-Estado': 'RESPALDO',
          'X-Revista-Fecha': guardada.headers.get('X-Revista-Fecha') || '',
          ...corsHeaders(request, env)
        }
      });
    }
    throw error;
  }
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(request, env) });
    }

    try {
      const url = new URL(request.url);
      if (url.pathname === '/api/health') {
        return jsonResp({ ok: true }, 200, request, env);
      }

      if (url.pathname === '/api/catalog' && request.method === 'GET') {
        const slug = normalizar(url.searchParams.get('cliente') || '');
        const nocache = url.searchParams.get('nocache') === '1';
        if (!slug) {
          return await handleListaClientes(request, env);
        }
        return await handleCatalogoCliente(slug, nocache, request, env, ctx);
      }

      return jsonResp({ error: 'Ruta no encontrada.' }, 404, request, env);
    } catch (error) {
      console.error('REVISTA API error:', String(error));
      return jsonResp({ error: 'Error interno al consultar los datos.' }, 502, request, env);
    }
  }
};
