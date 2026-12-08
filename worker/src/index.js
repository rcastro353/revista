// REVISTA API · Cloudflare Worker (Cuenta B)
// Maneja: Catálogo público (D1 + R2), Visitas, Auth por WhatsApp, PWA Admin,
// Papelera 7 días, Configuración de tienda, Super Admin y Cron diario (limpieza + respaldo).

const CACHE_TTL_MS = 2 * 60 * 1000;
const CONSERVAR_SEGUNDOS = 7 * 24 * 60 * 60;
const JWT_EXP_SEC = 180 * 24 * 60 * 60; // 6 meses (180 días) de sesión en iPhone / tablets / PC
const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
const ALLOWED_MIME = new Map([
  ['image/jpeg', 'jpg'],
  ['image/jpg', 'jpg'],
  ['image/png', 'png']
]);
const ALLOWED_UPLOAD_KINDS = new Set(['product', 'logo', 'favicon', 'splash']);
const SLUGS_RESERVADOS = new Set([
  'admin', 'api', 'assets', 'functions', 'demo', 'index', 'style', 'engine',
  'static', 'public', 'login', 'logout', 'super', 'superadmin', 'revista',
  'manifest', 'sw', 'robots', 'sitemap', 'favicon', '_backups', '_redirects', '_routes', '_headers'
]);

// --- Utilidades generales ---
function normalizar(valor) {
  return String(valor ?? '').trim().normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ');
}

function normalizarWhatsApp(valor) {
  const digitos = String(valor ?? '').replace(/\D/g, '');
  if (/^\d{8}$/.test(digitos)) return '505' + digitos;
  if (/^\d{10,15}$/.test(digitos)) return digitos;
  return '';
}

function limpiarSlug(valor) {
  return String(valor || '')
    .trim()
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9_-]/g, '');
}

function detectarImagenReal(buffer) {
  const b = new Uint8Array(buffer);
  if (b.length >= 3 && b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return 'jpg';
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47 &&
      b[4] === 0x0D && b[5] === 0x0A && b[6] === 0x1A && b[7] === 0x0A) return 'png';
  return '';
}

function claveR2PerteneceATienda(key, slug) {
  const k = String(key || '').trim();
  const s = limpiarSlug(slug);
  if (!k || !s) return false;
  if (/^https?:\/\//i.test(k) || k.startsWith('/') || k.includes('..') || k.includes('\\')) return false;
  return k.startsWith(`${s}/`) && k.length > s.length + 1;
}

function parseJsonArray(texto) {
  if (Array.isArray(texto)) return texto;
  try {
    const parsed = JSON.parse(String(texto || '[]'));
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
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

function extraerClaveR2(valor, r2PublicUrl) {
  const s = String(valor || '').trim();
  if (!s) return '';
  const base = String(r2PublicUrl || '').trim().replace(/\/+$/, '');
  if (base && s.startsWith(base + '/')) {
    try { return decodeURIComponent(s.slice(base.length + 1)); } catch { return ''; }
  }
  if (!/^https?:\/\//i.test(s) && s.includes('/')) return s.replace(/^\/+/, '');
  return '';
}

function fechaNicaraguaISO() {
  // GMT-6 (Nicaragua) para conteo exacto de visitas diarias
  const ms = Date.now() - 6 * 60 * 60 * 1000;
  return new Date(ms).toISOString().slice(0, 10);
}

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  const permitidos = String(env.ALLOWED_ORIGINS || '')
    .split(',').map(s => s.trim()).filter(Boolean);
  let allowOrigin = permitidos[0] || 'https://revista-oti.pages.dev';
  if (origin && (permitidos.includes(origin) || /^https:\/\/[a-z0-9-]+\.revista-oti\.pages\.dev$/i.test(origin))) {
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

// --- Criptografía (AES-GCM para contraseñas + HMAC-SHA256 para JWT + comparación en tiempo constante) ---
function hexToBytes(hex) {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function bytesToBase64(bytes) {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function b64urlEncode(bytes) {
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlDecode(str) {
  const pad = str.length % 4 === 0 ? '' : '='.repeat(4 - (str.length % 4));
  return base64ToBytes(str.replace(/-/g, '+').replace(/_/g, '/') + pad);
}

async function compararTiempoConstante(a, b) {
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(String(a ?? ''))),
    crypto.subtle.digest('SHA-256', enc.encode(String(b ?? '')))
  ]);
  if (typeof crypto.subtle.timingSafeEqual === 'function') {
    return crypto.subtle.timingSafeEqual(ha, hb);
  }
  const va = new Uint8Array(ha), vb = new Uint8Array(hb);
  let diff = 0;
  for (let i = 0; i < va.length; i++) diff |= va[i] ^ vb[i];
  return diff === 0;
}

async function verificarRateLimit(request, clave, maxIntentos, ventanaSeg) {
  try {
    const ip = request.headers.get('CF-Connecting-IP') || 'local';
    const urlKey = new Request(
      new URL('/__revista_rl_v1__?k=' + encodeURIComponent(`${ip}:${clave}`), request.url).toString()
    );
    const hit = await caches.default.match(urlKey);
    const count = hit ? Number(await hit.text()) || 0 : 0;
    if (count >= maxIntentos) return true;
    await caches.default.put(urlKey, new Response(String(count + 1), {
      headers: { 'Cache-Control': `max-age=${ventanaSeg}` }
    }));
  } catch {}
  return false;
}

async function encryptPassword(plain, secretHex) {
  const key = await crypto.subtle.importKey('raw', hexToBytes(secretHex), { name: 'AES-GCM' }, false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plain));
  return `${bytesToBase64(iv)}.${bytesToBase64(new Uint8Array(ct))}`;
}

async function decryptPassword(encoded, secretHex) {
  const [ivB64, ctB64] = String(encoded || '').split('.');
  if (!ivB64 || !ctB64) return '';
  const key = await crypto.subtle.importKey('raw', hexToBytes(secretHex), { name: 'AES-GCM' }, false, ['decrypt']);
  const plainBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: base64ToBytes(ivB64) },
    key,
    base64ToBytes(ctB64)
  );
  return new TextDecoder().decode(plainBuf);
}

async function signJwt(payload, secretHex) {
  const header = b64urlEncode(new TextEncoder().encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const body = b64urlEncode(new TextEncoder().encode(JSON.stringify({
    ...payload,
    exp: Math.floor(Date.now() / 1000) + JWT_EXP_SEC
  })));
  const data = `${header}.${body}`;
  const key = await crypto.subtle.importKey('raw', hexToBytes(secretHex), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data));
  return `${data}.${b64urlEncode(new Uint8Array(sig))}`;
}

async function verifyJwt(token, secretHex) {
  try {
    const parts = String(token || '').split('.');
    if (parts.length !== 3) return null;
    const [header, body, sigB64] = parts;
    const key = await crypto.subtle.importKey('raw', hexToBytes(secretHex), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
    const ok = await crypto.subtle.verify(
      'HMAC',
      key,
      b64urlDecode(sigB64),
      new TextEncoder().encode(`${header}.${body}`)
    );
    if (!ok) return null;
    const payload = JSON.parse(new TextDecoder().decode(b64urlDecode(body)));
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

async function autenticar(request, env) {
  const auth = request.headers.get('Authorization') || '';
  const match = auth.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const claims = await verifyJwt(match[1].trim(), env.AUTH_SECRET);
  if (!claims?.uid || !claims?.sid) return null;
  const ses = await env.DB.prepare(
    "SELECT id FROM sessions WHERE id = ? AND expires_at > datetime('now') LIMIT 1"
  ).bind(claims.sid).first();
  if (!ses) return null;
  const user = await env.DB.prepare(
    'SELECT id, whatsapp, role, client_id, activo FROM users WHERE id = ? AND activo = 1 LIMIT 1'
  ).bind(claims.uid).first();
  if (!user) return null;
  return { ...user, sid: claims.sid };
}

async function purgarCacheCatalogo(slug, request) {
  try {
    const clave = new Request(new URL('/__revista_d1_v1__?slug=' + encodeURIComponent(normalizar(slug)), request.url).toString());
    await caches.default.delete(clave);
  } catch {}
}

async function purgarCacheAlmacenamiento(slug, request) {
  try {
    const clave = new Request(new URL('/__revista_storage_v1__?slug=' + encodeURIComponent(slug), request.url).toString());
    await caches.default.delete(clave);
  } catch {}
}

// --- Validación estricta de unicidad entre tiendas (nombre, slug y WhatsApp login/público) ---
async function validarUnicidadTienda(env, { excludeClientId = '', nombre = '', slug = '', loginWhatsapp = '', publicWhatsapp = '' }) {
  const [clientsRes, usersRes] = await Promise.all([
    env.DB.prepare('SELECT id, slug, nombre, whatsapp FROM clients').all(),
    env.DB.prepare('SELECT id, whatsapp, role, client_id FROM users').all()
  ]);
  const nomNorm = nombre ? normalizar(nombre) : '';
  const slugLow = slug ? limpiarSlug(slug) : '';
  const wpps = [...new Set([normalizarWhatsApp(loginWhatsapp), normalizarWhatsApp(publicWhatsapp)].filter(Boolean))];

  if (slugLow && SLUGS_RESERVADOS.has(slugLow)) {
    return 'Ese enlace está reservado por el sistema. Elegí otro nombre de enlace.';
  }

  for (const c of (clientsRes.results || [])) {
    if (excludeClientId && c.id === excludeClientId) continue;
    if (nomNorm && normalizar(c.nombre) === nomNorm) {
      return `Ya existe otra tienda llamada "${c.nombre}". Elegí un nombre distinto.`;
    }
    if (slugLow && limpiarSlug(c.slug) === slugLow) {
      return `El enlace "/${c.slug}" ya está en uso por otra tienda.`;
    }
    const cWpp = normalizarWhatsApp(c.whatsapp);
    if (cWpp && wpps.includes(cWpp)) {
      return 'Ese número de WhatsApp ya está registrado en otra tienda.';
    }
  }

  for (const u of (usersRes.results || [])) {
    if (excludeClientId && u.client_id && u.client_id === excludeClientId) continue;
    const uWpp = normalizarWhatsApp(u.whatsapp);
    if (uWpp && wpps.includes(uWpp)) {
      return 'Ese número de WhatsApp ya está registrado en otra cuenta.';
    }
  }
  return '';
}

function categoriasProducto(row) {
  const c1 = String(row.categoria_1 || '').trim();
  const c2 = String(row.categoria_2 || '').trim();
  const res = [];
  if (c1) res.push(c1);
  if (c2 && normalizar(c2) !== normalizar(c1)) res.push(c2);
  if (res.length) return res;
  return parseJsonArray(row.categorias).map(x => String(x || '').trim()).filter(Boolean).slice(0, 2);
}

// --- Handlers públicos ---
async function handleListaClientes(request, env) {
  const { results } = await env.DB.prepare(
    'SELECT nombre, slug FROM clients WHERE activo = 1 ORDER BY nombre ASC'
  ).all();
  const clientes = (results || [])
    .filter(c => c && c.slug && c.nombre)
    .map(c => ({ nombre: String(c.nombre).trim(), slug: String(c.slug).trim() }));
  return jsonResp({ clientes }, 200, request, env);
}

async function handleBrand(slug, request, env) {
  const c = await env.DB.prepare(
    'SELECT slug, nombre, activo, color_hex, logo_url, logo_circular, favicon_url, splash_url FROM clients WHERE lower(slug) = ? LIMIT 1'
  ).bind(slug).first();
  if (!c) return jsonResp({ error: 'Tienda no encontrada.' }, 404, request, env);
  const r2 = env.R2_PUBLIC_URL || '';
  return jsonResp({
    slug: c.slug,
    nombre: c.nombre,
    activo: Boolean(c.activo),
    color: c.color_hex || '#77b6d4',
    logo: resolverFoto(c.logo_url, r2),
    logo_circular: c.logo_circular !== 0,
    favicon: resolverFoto(c.favicon_url, r2),
    splash: resolverFoto(c.splash_url, r2)
  }, 200, request, env);
}

async function handleManifest(slug, request, env) {
  const originBase = 'https://revista-oti.pages.dev';
  let nombre = 'REVISTA Control';
  let color = '#77b6d4';
  let iconUrl = `${originBase}/admin/icon-512.png`;
  let startUrl = `${originBase}/admin/`;
  let id = `${originBase}/admin/`;

  if (slug) {
    const c = await env.DB.prepare(
      'SELECT slug, nombre, color_hex, logo_url, favicon_url FROM clients WHERE lower(slug) = ? LIMIT 1'
    ).bind(slug).first();
    if (c) {
      const r2 = env.R2_PUBLIC_URL || '';
      nombre = String(c.nombre || c.slug).trim();
      color = /^#[a-f\d]{3}(?:[a-f\d]{3})?$/i.test(c.color_hex || '') ? c.color_hex : '#77b6d4';
      const customIcon = resolverFoto(c.favicon_url || c.logo_url, r2);
      if (customIcon) iconUrl = customIcon;
      startUrl = `${originBase}/admin/?tienda=${encodeURIComponent(c.slug)}`;
      id = startUrl;
    }
  }

  const manifest = {
    id,
    name: nombre,
    short_name: nombre.slice(0, 14),
    start_url: startUrl,
    scope: `${originBase}/admin/`,
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#ffffff',
    theme_color: color,
    icons: [
      { src: iconUrl, sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: iconUrl, sizes: '512x512', type: 'image/png', purpose: 'any' }
    ]
  };

  return new Response(JSON.stringify(manifest), {
    status: 200,
    headers: {
      'Content-Type': 'application/manifest+json; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
      ...corsHeaders(request, env)
    }
  });
}

async function registrarVisita(env, clientId) {
  const dia = fechaNicaraguaISO();
  await env.DB.prepare(
    `INSERT INTO visits (client_id, dia, total) VALUES (?, ?, 1)
     ON CONFLICT(client_id, dia) DO UPDATE SET total = total + 1`
  ).bind(clientId, dia).run();
}

async function handleCatalogoCliente(slug, nocache, isPing, request, env, ctx) {
  const claveCache = new Request(
    new URL('/__revista_d1_v1__?slug=' + encodeURIComponent(slug), request.url).toString()
  );

  let guardada = null;
  try { guardada = await caches.default.match(claveCache); } catch {}

  if (!nocache && guardada) {
    const fecha = Number(guardada.headers.get('X-Revista-Fecha'));
    const cid = guardada.headers.get('X-Revista-Client-Id');
    if (fecha > 0 && Date.now() - fecha < CACHE_TTL_MS) {
      if (!isPing && cid && ctx?.waitUntil) {
        ctx.waitUntil(registrarVisita(env, cid).catch(() => {}));
      }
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
      `SELECT id, slug, nombre, activo, color_hex, whatsapp, logo_url, logo_circular, favicon_url, splash_url, proteger_fotos
       FROM clients WHERE lower(slug) = ? LIMIT 1`
    ).bind(slug).first();

    if (!cliente) {
      return jsonResp({ error: 'Catálogo no encontrado.' }, 404, request, env);
    }

    const r2Base = env.R2_PUBLIC_URL || '';
    if (!cliente.activo) {
      return jsonResp({
        mantenimiento: true,
        cliente: {
          nombre: String(cliente.nombre || cliente.slug).trim(),
          slug: String(cliente.slug).trim(),
          color: String(cliente.color_hex || '#77b6d4').trim(),
          logo: resolverFoto(cliente.logo_url, r2Base),
          logo_circular: cliente.logo_circular !== 0,
          favicon: resolverFoto(cliente.favicon_url, r2Base)
        }
      }, 503, request, env);
    }

    if (!isPing && ctx?.waitUntil) {
      ctx.waitUntil(registrarVisita(env, cliente.id).catch(() => {}));
    }

    const { results: productosRaw } = await env.DB.prepare(
      `SELECT id, nombre, codigo, categorias, categoria_1, categoria_2, precio, promocion, precio_descuento, fotos
       FROM products
       WHERE client_id = ? AND activo = 1 AND deleted_at IS NULL
       ORDER BY orden DESC, created_at DESC`
    ).bind(cliente.id).all();

    const payload = {
      cliente: {
        nombre: String(cliente.nombre || cliente.slug).trim(),
        slug: String(cliente.slug).trim(),
        color: String(cliente.color_hex || '#77b6d4').trim(),
        whatsapp: String(cliente.whatsapp || '').trim(),
        logo: resolverFoto(cliente.logo_url, r2Base),
        logo_circular: cliente.logo_circular !== 0,
        proteger_fotos: Boolean(cliente.proteger_fotos),
        favicon: resolverFoto(cliente.favicon_url, r2Base),
        splash: resolverFoto(cliente.splash_url, r2Base)
      },
      productos: (productosRaw || []).map(p => {
        const categorias = categoriasProducto(p);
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
        'X-Revista-Fecha': ahora,
        'X-Revista-Client-Id': cliente.id
      }
    });
    if (ctx?.waitUntil) {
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

// --- Auth ---
async function handleLogin(request, env) {
  const body = await request.json().catch(() => ({}));
  const wpp = normalizarWhatsApp(body.whatsapp);
  const password = String(body.password || '');
  if (!wpp || !password) {
    return jsonResp({ error: 'Ingresá tu WhatsApp y contraseña.' }, 400, request, env);
  }

  if (await verificarRateLimit(request, `login:${wpp}`, 12, 300)) {
    return jsonResp({ error: 'Demasiados intentos. Esperá unos minutos antes de volver a intentar.' }, 429, request, env);
  }

  const user = await env.DB.prepare(
    'SELECT id, whatsapp, password_enc, role, client_id, activo FROM users WHERE whatsapp = ? AND activo = 1 LIMIT 1'
  ).bind(wpp).first();

  if (!user) {
    return jsonResp({ error: 'WhatsApp o contraseña incorrectos.' }, 401, request, env);
  }

  const realPass = await decryptPassword(user.password_enc, env.AUTH_SECRET);
  if (!(await compararTiempoConstante(realPass, password))) {
    return jsonResp({ error: 'WhatsApp o contraseña incorrectos.' }, 401, request, env);
  }

  const sid = 'ses_' + crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  const expIso = new Date(Date.now() + JWT_EXP_SEC * 1000).toISOString().replace('T', ' ').slice(0, 19);
  await env.DB.prepare(
    'INSERT INTO sessions (id, user_id, client_id, expires_at) VALUES (?, ?, ?, ?)'
  ).bind(sid, user.id, user.client_id || null, expIso).run();

  const token = await signJwt({ uid: user.id, role: user.role, cid: user.client_id, sid }, env.AUTH_SECRET);
  let slug = '';
  if (user.client_id) {
    const c = await env.DB.prepare('SELECT slug FROM clients WHERE id = ?').bind(user.client_id).first();
    slug = c?.slug || '';
  }
  return jsonResp({
    token,
    user: { id: user.id, whatsapp: user.whatsapp, role: user.role, client_id: user.client_id, slug }
  }, 200, request, env);
}

async function handleLogout(user, request, env) {
  if (user?.sid) {
    await env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(user.sid).run();
  }
  return jsonResp({ ok: true }, 200, request, env);
}

async function handleCheckWhatsApp(request, env) {
  if (await verificarRateLimit(request, 'checkwpp', 20, 300)) {
    return jsonResp({ error: 'Demasiados intentos. Esperá unos minutos.' }, 429, request, env);
  }
  const body = await request.json().catch(() => ({}));
  const wpp = normalizarWhatsApp(body.whatsapp);
  const supportWhatsapp = env.SUPERADMIN_WHATSAPP || '50581536640';
  if (!wpp) {
    return jsonResp({ exists: false, supportWhatsapp }, 200, request, env);
  }
  const row = await env.DB.prepare(
    `SELECT u.id, u.whatsapp, c.nombre AS negocio
     FROM users u
     LEFT JOIN clients c ON c.id = u.client_id
     WHERE u.whatsapp = ? AND u.activo = 1 AND u.role != 'superadmin' LIMIT 1`
  ).bind(wpp).first();
  if (!row) {
    return jsonResp({ exists: false, supportWhatsapp }, 200, request, env);
  }
  return jsonResp({
    exists: true,
    whatsapp: row.whatsapp,
    negocio: row.negocio || 'Mi tienda',
    supportWhatsapp
  }, 200, request, env);
}

// --- Helper de permiso de tienda ---
async function resolverTiendaPermitida(user, slugSolicitado, env) {
  if (user.role === 'superadmin') {
    if (slugSolicitado) {
      return await env.DB.prepare('SELECT * FROM clients WHERE lower(slug) = ? LIMIT 1')
        .bind(normalizar(slugSolicitado)).first();
    }
    return await env.DB.prepare('SELECT * FROM clients ORDER BY nombre ASC LIMIT 1').first();
  }
  if (!user.client_id) return null;
  return await env.DB.prepare('SELECT * FROM clients WHERE id = ? LIMIT 1').bind(user.client_id).first();
}

function parseLogoHistory(raw, fallbackKey = '', fallbackCircular = true) {
  const arr = parseJsonArray(raw);
  const out = [];
  for (const item of arr) {
    if (typeof item === 'string' && item.trim()) {
      out.push({ key: item.trim(), circular: true });
    } else if (item && typeof item === 'object' && String(item.key || '').trim()) {
      out.push({ key: String(item.key).trim(), circular: item.circular !== false });
    }
  }
  const fb = String(fallbackKey || '').trim();
  if (!out.length && fb) {
    out.push({ key: fb, circular: Boolean(fallbackCircular) });
  }
  return out;
}

function mapClientAdmin(c, r2Base) {
  const hist = parseLogoHistory(c.logo_history, c.logo_url, c.logo_circular !== 0);
  return {
    id: c.id,
    slug: c.slug,
    nombre: c.nombre,
    activo: Boolean(c.activo),
    color_hex: c.color_hex || '#77b6d4',
    whatsapp: c.whatsapp || '',
    logo_key: c.logo_url || '',
    logo_url: resolverFoto(c.logo_url, r2Base),
    logo_circular: c.logo_circular !== 0,
    logo_history: hist.map(h => ({ key: h.key, url: resolverFoto(h.key, r2Base), circular: h.circular })),
    can_restore_logo: hist.length > 1,
    favicon_key: c.favicon_url || '',
    favicon_url: resolverFoto(c.favicon_url, r2Base),
    splash_key: c.splash_url || '',
    splash_url: resolverFoto(c.splash_url, r2Base),
    limite_mb: Number(c.limite_mb ?? 2048),
    limite_productos: Number(c.limite_productos ?? 0),
    limite_fotos: Number(c.limite_fotos ?? 0),
    proteger_fotos: Boolean(c.proteger_fotos),
    categorias_sugeridas: parseJsonArray(c.categorias_sugeridas),
    enlaces: parseJsonArray(c.enlaces)
  };
}

function mapProductAdmin(p, r2Base) {
  const cats = categoriasProducto(p);
  const keys = parseJsonArray(p.fotos).map(f => String(f || '').trim()).filter(Boolean);
  return {
    id: p.id,
    client_id: p.client_id,
    nombre: p.nombre,
    codigo: p.codigo || '',
    categoria_1: cats[0] || '',
    categoria_2: cats[1] || '',
    precio: p.precio,
    promocion: Boolean(p.promocion),
    precio_descuento: p.precio_descuento,
    tallas: p.tallas || '',
    colores: p.colores || '',
    descripcion: p.descripcion || '',
    fotos: keys.map(k => ({ key: k, url: resolverFoto(k, r2Base) })),
    activo: Boolean(p.activo),
    orden: p.orden || 0,
    deleted_at: p.deleted_at || null,
    created_at: p.created_at,
    updated_at: p.updated_at
  };
}

// --- Renombrar fotos nuevas a <slug>/<categoria>_<codigo>_<n>.jpg ---
function slugParte(v) {
  return String(v || '')
    .trim()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

async function renombrarFotosProducto(env, slug, categoria1, codigo, fotosKeys) {
  const baseCat = slugParte(categoria1) || 'catalogo';
  const baseCod = slugParte(codigo) || 'item';
  const prefijoBase = `${slug}/${baseCat}_${baseCod}_`;
  const resultado = [];
  const usadasEnLote = new Set(fotosKeys);

  for (const key of fotosKeys) {
    if (!claveR2PerteneceATienda(key, slug)) continue;
    const nombreArchivo = key.split('/').pop() || '';
    // Solo renombrar fotos recién subidas (formato temporal <timestamp>-<rand>.jpg)
    if (!/^\d{13}-[a-f0-9]{10}\.jpg$/i.test(nombreArchivo)) {
      resultado.push(key);
      continue;
    }
    try {
      const obj = await env.FOTOS.get(key);
      if (!obj) { resultado.push(key); continue; }
      let seq = 1;
      let nuevaClave = `${prefijoBase}${seq}.jpg`;
      while (usadasEnLote.has(nuevaClave) || (await env.FOTOS.head(nuevaClave))) {
        seq++;
        nuevaClave = `${prefijoBase}${seq}.jpg`;
      }
      usadasEnLote.add(nuevaClave);
      const buf = await obj.arrayBuffer();
      await env.FOTOS.put(nuevaClave, buf, {
        httpMetadata: {
          contentType: 'image/jpeg',
          cacheControl: 'public, max-age=31536000, immutable'
        }
      });
      await env.FOTOS.delete(key).catch(() => {});
      resultado.push(nuevaClave);
    } catch {
      resultado.push(key);
    }
  }
  return resultado;
}

// --- Endpoints autenticados de tienda ---
async function handleBootstrap(user, url, request, env) {
  const slugParam = url.searchParams.get('slug') || '';
  const tienda = await resolverTiendaPermitida(user, slugParam, env);
  if (!tienda) return jsonResp({ error: 'No tenés una tienda asignada.' }, 404, request, env);

  const r2Base = env.R2_PUBLIC_URL || '';
  const hoy = fechaNicaraguaISO();

  const [prodsRes, trashRes, trashPhotosRes, visHoyRes, visMesRes] = await Promise.all([
    env.DB.prepare(
      `SELECT * FROM products WHERE client_id = ? AND deleted_at IS NULL ORDER BY orden DESC, created_at DESC`
    ).bind(tienda.id).all(),
    env.DB.prepare(
      `SELECT * FROM products WHERE client_id = ? AND deleted_at IS NOT NULL ORDER BY deleted_at DESC`
    ).bind(tienda.id).all(),
    env.DB.prepare(
      `SELECT tp.id, tp.product_id, tp.r2_key, tp.deleted_at, p.nombre AS producto_nombre, p.codigo AS producto_codigo
       FROM trash_photos tp
       LEFT JOIN products p ON p.id = tp.product_id
       WHERE tp.client_id = ?
       ORDER BY tp.deleted_at DESC`
    ).bind(tienda.id).all(),
    env.DB.prepare('SELECT total FROM visits WHERE client_id = ? AND dia = ?').bind(tienda.id, hoy).first(),
    env.DB.prepare('SELECT COALESCE(SUM(total), 0) AS total FROM visits WHERE client_id = ?').bind(tienda.id).first()
  ]);

  let todasTiendas = [];
  if (user.role === 'superadmin') {
    const r = await env.DB.prepare('SELECT id, slug, nombre, activo FROM clients ORDER BY nombre ASC').all();
    todasTiendas = (r.results || []).map(x => ({ id: x.id, slug: x.slug, nombre: x.nombre, activo: Boolean(x.activo) }));
  }

  const visitasHoy = Number(visHoyRes?.total || 0);
  const visitasTotales = Number(tienda.visitas_acumuladas || 0) + Number(visMesRes?.total || 0);

  return jsonResp({
    user: { id: user.id, whatsapp: user.whatsapp, role: user.role },
    cliente: mapClientAdmin(tienda, r2Base),
    tiendas: todasTiendas,
    visitas: {
      hoy: visitasHoy,
      totales: visitasTotales,
      mes: visitasTotales
    },
    productos: (prodsRes.results || []).map(p => mapProductAdmin(p, r2Base)),
    papelera: (trashRes.results || []).map(p => mapProductAdmin(p, r2Base)),
    papelera_fotos: (trashPhotosRes.results || []).map(f => ({
      id: f.id,
      product_id: f.product_id || '',
      producto_nombre: f.producto_nombre || 'Producto',
      producto_codigo: f.producto_codigo || '',
      key: f.r2_key,
      url: resolverFoto(f.r2_key, r2Base),
      deleted_at: f.deleted_at
    }))
  }, 200, request, env);
}

async function handleRestoreTrashPhoto(user, trashPhotoId, request, env) {
  const row = await env.DB.prepare('SELECT * FROM trash_photos WHERE id = ? LIMIT 1').bind(trashPhotoId).first();
  if (!row) return jsonResp({ error: 'Foto no encontrada en papelera.' }, 404, request, env);
  if (user.role !== 'superadmin' && row.client_id !== user.client_id) {
    return jsonResp({ error: 'Sin permiso.' }, 403, request, env);
  }
  const prod = await env.DB.prepare('SELECT id, client_id, fotos, deleted_at FROM products WHERE id = ? LIMIT 1').bind(row.product_id).first();
  if (!prod) {
    await env.DB.prepare('DELETE FROM trash_photos WHERE id = ?').bind(trashPhotoId).run().catch(() => {});
    return jsonResp({ error: 'El producto original ya no existe.' }, 404, request, env);
  }
  if (prod.deleted_at) {
    return jsonResp({ error: 'Ese producto está en la Papelera. Restauralo primero antes de restaurar esta foto.' }, 400, request, env);
  }

  const tienda = await env.DB.prepare('SELECT slug FROM clients WHERE id = ?').bind(row.client_id).first();
  if (!tienda?.slug || !claveR2PerteneceATienda(row.r2_key, tienda.slug)) {
    return jsonResp({ error: 'Clave de imagen inválida para esta tienda.' }, 403, request, env);
  }

  const fotos = parseJsonArray(prod.fotos).filter(Boolean);
  if (fotos.length >= 3 && !fotos.includes(row.r2_key)) {
    return jsonResp({ error: 'Esa prenda ya tiene 3 fotos. Quitá una primero para restaurar esta.' }, 400, request, env);
  }
  if (!fotos.includes(row.r2_key)) fotos.push(row.r2_key);

  await env.DB.batch([
    env.DB.prepare("UPDATE products SET fotos = ?, updated_at = datetime('now') WHERE id = ?").bind(JSON.stringify(fotos), prod.id),
    env.DB.prepare('DELETE FROM trash_photos WHERE id = ?').bind(trashPhotoId)
  ]);

  await Promise.all([
    purgarCacheCatalogo(tienda.slug, request),
    purgarCacheAlmacenamiento(tienda.slug, request)
  ]);
  return jsonResp({ ok: true }, 200, request, env);
}

async function handleCreateProduct(user, request, env) {
  const body = await request.json().catch(() => ({}));
  const tienda = await resolverTiendaPermitida(user, body.slug || '', env);
  if (!tienda) return jsonResp({ error: 'Sin permiso para esta tienda.' }, 403, request, env);

  const limProds = Number(tienda.limite_productos || 0);
  if (limProds > 0) {
    const cntRow = await env.DB.prepare(
      'SELECT COUNT(*) AS n FROM products WHERE client_id = ? AND deleted_at IS NULL'
    ).bind(tienda.id).first();
    if (Number(cntRow?.n || 0) >= limProds) {
      return jsonResp({ error: `Alcanzaste el límite de ${limProds} productos de tu plan.` }, 403, request, env);
    }
  }

  const nombre = String(body.nombre || '').trim().slice(0, 140);
  const codigo = String(body.codigo || '').trim().slice(0, 60);
  const cat1 = String(body.categoria_1 || '').trim().slice(0, 60);
  const cat2 = String(body.categoria_2 || '').trim().slice(0, 60);
  const precio = body.precio !== '' && body.precio != null ? Number(body.precio) : NaN;
  if (!nombre) return jsonResp({ error: 'Escribí el nombre del producto.' }, 400, request, env);
  if (!codigo) return jsonResp({ error: 'Escribí el código del producto.' }, 400, request, env);
  if (!Number.isFinite(precio) || precio <= 0) return jsonResp({ error: 'Indicá un precio válido.' }, 400, request, env);
  if (!cat1) return jsonResp({ error: 'Elegí al menos 1 categoría.' }, 400, request, env);

  const promocion = body.promocion ? 1 : 0;
  const descuento = promocion && body.precio_descuento !== '' && body.precio_descuento != null
    ? Number(body.precio_descuento) : null;
  if (promocion && !(descuento > 0)) {
    return jsonResp({ error: 'Indicá el precio con descuento.' }, 400, request, env);
  }
  if (promocion && descuento >= precio) {
    return jsonResp({ error: 'El precio con descuento debe ser menor al precio normal.' }, 400, request, env);
  }

  const cats = cat2 && normalizar(cat2) !== normalizar(cat1) ? [cat1, cat2] : [cat1];
  const r2Base = env.R2_PUBLIC_URL || '';
  let fotos = (Array.isArray(body.fotos) ? body.fotos : [])
    .map(f => typeof f === 'string' ? extraerClaveR2(f, r2Base) || f : f?.key || '')
    .filter(Boolean).slice(0, 3);
  for (const fk of fotos) {
    if (!claveR2PerteneceATienda(fk, tienda.slug)) {
      return jsonResp({ error: 'Una de las fotos no pertenece a esta tienda.' }, 403, request, env);
    }
  }
  fotos = await renombrarFotosProducto(env, tienda.slug, cat1, codigo, fotos);

  const maxRow = await env.DB.prepare('SELECT COALESCE(MAX(orden), 0) AS m FROM products WHERE client_id = ?')
    .bind(tienda.id).first();
  const orden = Number(maxRow?.m || 0) + 1;
  const id = 'p_' + crypto.randomUUID().replace(/-/g, '').slice(0, 14);

  await env.DB.prepare(
    `INSERT INTO products
      (id, client_id, nombre, codigo, categorias, categoria_1, categoria_2, precio, promocion, precio_descuento, tallas, colores, descripcion, fotos, activo, orden)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    id, tienda.id, nombre, codigo,
    JSON.stringify(cats), cat1, cats[1] || '',
    precio,
    promocion,
    Number.isFinite(descuento) ? descuento : null,
    String(body.tallas || '').trim().slice(0, 200),
    String(body.colores || '').trim().slice(0, 200),
    String(body.descripcion || '').trim().slice(0, 1500),
    JSON.stringify(fotos),
    body.activo === false ? 0 : 1,
    orden
  ).run();

  await Promise.all([
    purgarCacheCatalogo(tienda.slug, request),
    purgarCacheAlmacenamiento(tienda.slug, request)
  ]);
  const creado = await env.DB.prepare('SELECT * FROM products WHERE id = ?').bind(id).first();
  return jsonResp({ ok: true, producto: mapProductAdmin(creado, r2Base) }, 201, request, env);
}

async function handleUpdateProduct(user, prodId, request, env) {
  const existente = await env.DB.prepare('SELECT * FROM products WHERE id = ? LIMIT 1').bind(prodId).first();
  if (!existente) return jsonResp({ error: 'Producto no encontrado.' }, 404, request, env);
  if (user.role !== 'superadmin' && existente.client_id !== user.client_id) {
    return jsonResp({ error: 'Sin permiso.' }, 403, request, env);
  }
  const tienda = await env.DB.prepare('SELECT slug FROM clients WHERE id = ?').bind(existente.client_id).first();
  if (!tienda?.slug) return jsonResp({ error: 'Tienda no encontrada.' }, 404, request, env);
  const body = await request.json().catch(() => ({}));
  const r2Base = env.R2_PUBLIC_URL || '';

  // Toggle rápido de visibilidad (ojito)
  if (Object.keys(body).length === 1 && typeof body.activo === 'boolean') {
    await env.DB.prepare("UPDATE products SET activo = ?, updated_at = datetime('now') WHERE id = ?")
      .bind(body.activo ? 1 : 0, prodId).run();
    await purgarCacheCatalogo(tienda.slug, request);
    return jsonResp({ ok: true, activo: body.activo }, 200, request, env);
  }

  const nombre = String(body.nombre ?? existente.nombre).trim().slice(0, 140);
  const codigo = String(body.codigo ?? existente.codigo).trim().slice(0, 60);
  const cat1 = String(body.categoria_1 ?? existente.categoria_1).trim().slice(0, 60);
  const cat2 = String(body.categoria_2 ?? existente.categoria_2).trim().slice(0, 60);
  const precio = body.precio !== '' && body.precio != null ? Number(body.precio) : NaN;
  if (!nombre) return jsonResp({ error: 'Escribí el nombre del producto.' }, 400, request, env);
  if (!codigo) return jsonResp({ error: 'Escribí el código del producto.' }, 400, request, env);
  if (!Number.isFinite(precio) || precio <= 0) return jsonResp({ error: 'Indicá un precio válido.' }, 400, request, env);
  if (!cat1) return jsonResp({ error: 'Elegí al menos 1 categoría.' }, 400, request, env);

  const promocion = body.promocion ? 1 : 0;
  const descuento = promocion && body.precio_descuento !== '' && body.precio_descuento != null
    ? Number(body.precio_descuento) : null;
  if (promocion && !(descuento > 0)) {
    return jsonResp({ error: 'Indicá el precio con descuento.' }, 400, request, env);
  }
  if (promocion && descuento >= precio) {
    return jsonResp({ error: 'El precio con descuento debe ser menor al precio normal.' }, 400, request, env);
  }

  const cats = cat2 && normalizar(cat2) !== normalizar(cat1) ? [cat1, cat2] : [cat1];
  let fotosNuevas = Array.isArray(body.fotos)
    ? body.fotos.map(f => typeof f === 'string' ? extraerClaveR2(f, r2Base) || f : f?.key || '').filter(Boolean).slice(0, 3)
    : parseJsonArray(existente.fotos);

  for (const fk of fotosNuevas) {
    if (!claveR2PerteneceATienda(fk, tienda.slug)) {
      return jsonResp({ error: 'Una de las fotos no pertenece a esta tienda.' }, 403, request, env);
    }
  }

  // Enviar fotos quitadas/reemplazadas a trash_photos (se borran de R2 en 7 días)
  const fotosViejas = parseJsonArray(existente.fotos);
  for (const vieja of fotosViejas) {
    if (vieja && !fotosNuevas.includes(vieja) && claveR2PerteneceATienda(vieja, tienda.slug)) {
      const tid = 'tp_' + crypto.randomUUID().replace(/-/g, '').slice(0, 14);
      await env.DB.prepare(
        'INSERT INTO trash_photos (id, client_id, product_id, r2_key) VALUES (?, ?, ?, ?)'
      ).bind(tid, existente.client_id, prodId, vieja).run();
    }
  }

  fotosNuevas = await renombrarFotosProducto(env, tienda.slug, cat1, codigo, fotosNuevas);

  await env.DB.prepare(
    `UPDATE products SET
      nombre = ?, codigo = ?, categorias = ?, categoria_1 = ?, categoria_2 = ?,
      precio = ?, promocion = ?, precio_descuento = ?,
      tallas = ?, colores = ?, descripcion = ?, fotos = ?,
      activo = ?, updated_at = datetime('now')
     WHERE id = ?`
  ).bind(
    nombre,
    codigo,
    JSON.stringify(cats),
    cat1,
    cats[1] || '',
    precio,
    promocion,
    Number.isFinite(descuento) ? descuento : null,
    String(body.tallas ?? existente.tallas).trim().slice(0, 200),
    String(body.colores ?? existente.colores).trim().slice(0, 200),
    String(body.descripcion ?? existente.descripcion).trim().slice(0, 1500),
    JSON.stringify(fotosNuevas),
    body.activo === false ? 0 : 1,
    prodId
  ).run();

  await Promise.all([
    purgarCacheCatalogo(tienda.slug, request),
    purgarCacheAlmacenamiento(tienda.slug, request)
  ]);
  const actualizado = await env.DB.prepare('SELECT * FROM products WHERE id = ?').bind(prodId).first();
  return jsonResp({ ok: true, producto: mapProductAdmin(actualizado, r2Base) }, 200, request, env);
}

async function handleSoftDeleteProduct(user, prodId, request, env) {
  const existente = await env.DB.prepare('SELECT id, client_id FROM products WHERE id = ? LIMIT 1').bind(prodId).first();
  if (!existente) return jsonResp({ error: 'Producto no encontrado.' }, 404, request, env);
  if (user.role !== 'superadmin' && existente.client_id !== user.client_id) {
    return jsonResp({ error: 'Sin permiso.' }, 403, request, env);
  }
  const tienda = await env.DB.prepare('SELECT slug FROM clients WHERE id = ?').bind(existente.client_id).first();
  await env.DB.prepare("UPDATE products SET deleted_at = datetime('now'), updated_at = datetime('now') WHERE id = ?")
    .bind(prodId).run();
  if (tienda?.slug) {
    await Promise.all([
      purgarCacheCatalogo(tienda.slug, request),
      purgarCacheAlmacenamiento(tienda.slug, request)
    ]);
  }
  return jsonResp({ ok: true }, 200, request, env);
}

async function handleRestoreProduct(user, prodId, request, env) {
  const existente = await env.DB.prepare('SELECT id, client_id, deleted_at FROM products WHERE id = ? LIMIT 1').bind(prodId).first();
  if (!existente) return jsonResp({ error: 'Producto no encontrado.' }, 404, request, env);
  if (user.role !== 'superadmin' && existente.client_id !== user.client_id) {
    return jsonResp({ error: 'Sin permiso.' }, 403, request, env);
  }
  const tienda = await env.DB.prepare('SELECT id, slug, limite_productos FROM clients WHERE id = ?').bind(existente.client_id).first();
  const limProds = Number(tienda?.limite_productos || 0);
  if (existente.deleted_at && limProds > 0) {
    const cntRow = await env.DB.prepare(
      'SELECT COUNT(*) AS n FROM products WHERE client_id = ? AND deleted_at IS NULL'
    ).bind(existente.client_id).first();
    if (Number(cntRow?.n || 0) >= limProds) {
      return jsonResp({ error: `Alcanzaste el límite de ${limProds} productos de tu plan. Eliminá otro antes de restaurar.` }, 403, request, env);
    }
  }
  await env.DB.prepare("UPDATE products SET deleted_at = NULL, updated_at = datetime('now') WHERE id = ?")
    .bind(prodId).run();
  if (tienda?.slug) {
    await Promise.all([
      purgarCacheCatalogo(tienda.slug, request),
      purgarCacheAlmacenamiento(tienda.slug, request)
    ]);
  }
  return jsonResp({ ok: true }, 200, request, env);
}

async function handleUpload(user, request, env) {
  const form = await request.formData();
  const slugInput = limpiarSlug(form.get('slug'));
  const kind = String(form.get('kind') || 'product').trim().toLowerCase();
  if (!ALLOWED_UPLOAD_KINDS.has(kind)) {
    return jsonResp({ error: 'Tipo de imagen no permitido.' }, 400, request, env);
  }

  const file = form.get('file');
  if (!file || typeof file.arrayBuffer !== 'function') {
    return jsonResp({ error: 'No se recibió ninguna imagen.' }, 400, request, env);
  }

  const tienda = await resolverTiendaPermitida(user, slugInput, env);
  if (!tienda) return jsonResp({ error: 'Sin permiso para esta tienda.' }, 403, request, env);

  const mime = (file.type || 'image/jpeg').toLowerCase().split(';')[0].trim();
  const extMime = ALLOWED_MIME.get(mime);
  if (!extMime) return jsonResp({ error: 'Formato no permitido. Usá JPG o PNG.' }, 400, request, env);

  if (['favicon', 'splash'].includes(kind) && user.role !== 'superadmin') {
    return jsonResp({ error: 'Solo el Super Admin puede cambiar el ícono o la pantalla de carga.' }, 403, request, env);
  }

  const buffer = await file.arrayBuffer();
  if (!buffer.byteLength || buffer.byteLength > MAX_UPLOAD_BYTES) {
    return jsonResp({ error: 'Imagen vacía o mayor a 8 MB.' }, 413, request, env);
  }

  const extReal = detectarImagenReal(buffer);
  if (!extReal) {
    return jsonResp({ error: 'El archivo no es una imagen JPG o PNG válida.' }, 400, request, env);
  }
  if (kind === 'product' && extReal !== 'jpg') {
    return jsonResp({ error: 'Las fotos de productos deben estar en formato JPG.' }, 400, request, env);
  }

  if (kind === 'product') {
    const limMb = Number(tienda.limite_mb || 0);
    const limFotos = Number(tienda.limite_fotos || 0);
    if (limFotos > 0) {
      const fRow = await env.DB.prepare(
        'SELECT COALESCE(SUM(json_array_length(fotos)), 0) AS n FROM products WHERE client_id = ? AND deleted_at IS NULL'
      ).bind(tienda.id).first();
      if (Number(fRow?.n || 0) >= limFotos) {
        return jsonResp({ error: `Alcanzaste el límite de ${limFotos} fotos de tu plan.` }, 403, request, env);
      }
    }
    if (limMb > 0) {
      const uso = await obtenerAlmacenamientoCacheado(env, tienda.id, tienda.slug, request);
      if ((uso.total_mb + (buffer.byteLength / 1048576)) > limMb) {
        return jsonResp({ error: `Alcanzaste el límite de ${limMb} MB de espacio de tu plan.` }, 403, request, env);
      }
    }
  }

  const rand = crypto.randomUUID().replace(/-/g, '').slice(0, 10);
  const prefijo = ['logo', 'favicon', 'splash'].includes(kind) ? `brand-${kind}-${Date.now()}` : `${Date.now()}-${rand}`;
  const finalExt = kind === 'product' ? 'jpg' : extReal;
  const key = `${tienda.slug}/${prefijo}.${finalExt}`;

  await env.FOTOS.put(key, buffer, {
    httpMetadata: {
      contentType: finalExt === 'jpg' ? 'image/jpeg' : 'image/png',
      cacheControl: 'public, max-age=31536000, immutable'
    }
  });
  await purgarCacheAlmacenamiento(tienda.slug, request);

  return jsonResp({
    ok: true,
    key,
    url: resolverFoto(key, env.R2_PUBLIC_URL || ''),
    size: buffer.byteLength
  }, 200, request, env);
}

async function handleUpdateSettings(user, request, env) {
  const body = await request.json().catch(() => ({}));
  const tienda = await resolverTiendaPermitida(user, body.slug || '', env);
  if (!tienda) return jsonResp({ error: 'Sin permiso.' }, 403, request, env);

  const esSuper = user.role === 'superadmin';
  const r2Base = env.R2_PUBLIC_URL || '';
  const color = /^#[a-f\d]{3}(?:[a-f\d]{3})?$/i.test(String(body.color_hex || '').trim())
    ? String(body.color_hex).trim() : tienda.color_hex;
  const whatsapp = body.whatsapp !== undefined ? normalizarWhatsApp(body.whatsapp) : tienda.whatsapp;
  if (body.whatsapp !== undefined && String(body.whatsapp).trim() && !whatsapp) {
    return jsonResp({ error: 'Ingresá un número de WhatsApp válido.' }, 400, request, env);
  }
  if (whatsapp && whatsapp !== normalizarWhatsApp(tienda.whatsapp)) {
    const errUnic = await validarUnicidadTienda(env, { excludeClientId: tienda.id, publicWhatsapp: whatsapp });
    if (errUnic) return jsonResp({ error: errUnic }, 409, request, env);
  }

  const logoKey = body.logo_key !== undefined ? String(body.logo_key || '').trim() : tienda.logo_url;
  const logoCircular = body.logo_circular !== undefined ? (body.logo_circular ? 1 : 0) : (tienda.logo_circular !== 0 ? 1 : 0);
  const faviconKey = esSuper && body.favicon_key !== undefined ? String(body.favicon_key || '').trim() : tienda.favicon_url;
  const splashKey = esSuper && body.splash_key !== undefined ? String(body.splash_key || '').trim() : tienda.splash_url;

  for (const [k, prev] of [[logoKey, tienda.logo_url], [faviconKey, tienda.favicon_url], [splashKey, tienda.splash_url]]) {
    if (k && k !== prev && !claveR2PerteneceATienda(k, tienda.slug)) {
      return jsonResp({ error: 'La imagen de marca no pertenece a esta tienda.' }, 403, request, env);
    }
  }

  const cats = esSuper && Array.isArray(body.categorias_sugeridas)
    ? JSON.stringify(body.categorias_sugeridas.map(c => String(c || '').trim()).filter(Boolean))
    : tienda.categorias_sugeridas;

  // Historial máximo de 3 logos (si entra un 4to, borra el más antiguo de R2)
  let hist = parseLogoHistory(tienda.logo_history, tienda.logo_url, tienda.logo_circular !== 0);
  if (logoKey && logoKey !== tienda.logo_url) {
    hist = hist.filter(h => h.key !== logoKey);
    hist.push({ key: logoKey, circular: Boolean(logoCircular) });
    while (hist.length > 3) {
      const viejo = hist.shift();
      if (viejo?.key && viejo.key !== logoKey && viejo.key !== faviconKey && viejo.key !== splashKey && claveR2PerteneceATienda(viejo.key, tienda.slug)) {
        try { await env.FOTOS.delete(viejo.key); } catch {}
      }
    }
  } else if (logoKey && hist.length && hist[hist.length - 1].key === logoKey) {
    hist[hist.length - 1].circular = Boolean(logoCircular);
  }

  // Limpiar favicon o splash anterior en R2 si fue reemplazado por Super Admin
  const clavesEnUso = new Set([logoKey, faviconKey, splashKey, ...hist.map(h => h.key)].filter(Boolean));
  for (const viejaClave of [tienda.favicon_url, tienda.splash_url]) {
    if (viejaClave && !clavesEnUso.has(viejaClave) && claveR2PerteneceATienda(viejaClave, tienda.slug)) {
      try { await env.FOTOS.delete(viejaClave); } catch {}
    }
  }

  await env.DB.prepare(
    `UPDATE clients SET
      color_hex = ?, whatsapp = ?, logo_url = ?, logo_circular = ?, logo_history = ?,
      favicon_url = ?, splash_url = ?,
      categorias_sugeridas = ?, updated_at = datetime('now')
     WHERE id = ?`
  ).bind(color, whatsapp, logoKey, logoCircular, JSON.stringify(hist), faviconKey, splashKey, cats, tienda.id).run();

  await Promise.all([
    purgarCacheCatalogo(tienda.slug, request),
    purgarCacheAlmacenamiento(tienda.slug, request)
  ]);
  const actualizada = await env.DB.prepare('SELECT * FROM clients WHERE id = ?').bind(tienda.id).first();
  return jsonResp({ ok: true, cliente: mapClientAdmin(actualizada, r2Base) }, 200, request, env);
}

async function handleRenameCategory(user, request, env) {
  const body = await request.json().catch(() => ({}));
  const tienda = await resolverTiendaPermitida(user, body.slug || '', env);
  if (!tienda) return jsonResp({ error: 'Sin permiso.' }, 403, request, env);

  const from = String(body.from || '').trim();
  const to = String(body.to || '').trim().slice(0, 60);
  if (!from || !to) {
    return jsonResp({ error: 'Escribí el nuevo nombre de la categoría.' }, 400, request, env);
  }
  const fromNorm = normalizar(from);
  const toNorm = normalizar(to);
  if (!fromNorm || !toNorm) {
    return jsonResp({ error: 'Nombre de categoría inválido.' }, 400, request, env);
  }

  const sugeridas = parseJsonArray(tienda.categorias_sugeridas).map(c => String(c || '').trim()).filter(Boolean);
  const existeEnSugeridas = sugeridas.some(c => normalizar(c) === fromNorm);
  if (!existeEnSugeridas) {
    return jsonResp({ error: 'Esa categoría no existe en tu tienda.' }, 404, request, env);
  }

  // Reemplazar en categorias_sugeridas y deduplicar si se renombra hacia una existente
  const nuevasSugeridas = [];
  const vistas = new Set();
  for (const c of sugeridas) {
    const val = normalizar(c) === fromNorm ? to : c;
    const n = normalizar(val);
    if (!vistas.has(n)) {
      vistas.add(n);
      nuevasSugeridas.push(val);
    }
  }

  // Actualizar en cascada todos los productos de la tienda que tengan esa categoría
  const { results: prods } = await env.DB.prepare(
    'SELECT id, categoria_1, categoria_2, categorias FROM products WHERE client_id = ?'
  ).bind(tienda.id).all();

  const stmts = [
    env.DB.prepare("UPDATE clients SET categorias_sugeridas = ?, updated_at = datetime('now') WHERE id = ?")
      .bind(JSON.stringify(nuevasSugeridas), tienda.id)
  ];

  let actualizados = 0;
  for (const p of (prods || [])) {
    const origCats = categoriasProducto(p);
    if (!origCats.some(c => normalizar(c) === fromNorm)) continue;

    const nuevasCats = [];
    const seen = new Set();
    for (const c of origCats) {
      const val = normalizar(c) === fromNorm ? to : c;
      const n = normalizar(val);
      if (n && !seen.has(n)) {
        seen.add(n);
        nuevasCats.push(val);
      }
    }
    const c1 = nuevasCats[0] || '';
    const c2 = nuevasCats[1] || '';
    stmts.push(
      env.DB.prepare(
        "UPDATE products SET categoria_1 = ?, categoria_2 = ?, categorias = ?, updated_at = datetime('now') WHERE id = ?"
      ).bind(c1, c2, JSON.stringify(nuevasCats), p.id)
    );
    actualizados++;
  }

  // Ejecutar por lotes seguros en D1
  for (let i = 0; i < stmts.length; i += 80) {
    await env.DB.batch(stmts.slice(i, i + 80));
  }

  await purgarCacheCatalogo(tienda.slug, request);
  const actualizada = await env.DB.prepare('SELECT * FROM clients WHERE id = ?').bind(tienda.id).first();
  return jsonResp({
    ok: true,
    actualizados,
    cliente: mapClientAdmin(actualizada, env.R2_PUBLIC_URL || '')
  }, 200, request, env);
}

async function handleRestoreLogo(user, request, env) {
  const body = await request.json().catch(() => ({}));
  const tienda = await resolverTiendaPermitida(user, body.slug || '', env);
  if (!tienda) return jsonResp({ error: 'Sin permiso.' }, 403, request, env);

  const r2Base = env.R2_PUBLIC_URL || '';
  const hist = parseLogoHistory(tienda.logo_history, tienda.logo_url, tienda.logo_circular !== 0);
  if (hist.length <= 1) {
    return jsonResp({ error: 'No hay un logo anterior guardado para restablecer.' }, 400, request, env);
  }

  const descartado = hist.pop();
  const anterior = hist[hist.length - 1];

  if (descartado?.key && descartado.key !== anterior.key && descartado.key !== tienda.favicon_url && descartado.key !== tienda.splash_url && claveR2PerteneceATienda(descartado.key, tienda.slug)) {
    try { await env.FOTOS.delete(descartado.key); } catch {}
  }

  await env.DB.prepare(
    `UPDATE clients SET logo_url = ?, logo_circular = ?, logo_history = ?, updated_at = datetime('now') WHERE id = ?`
  ).bind(anterior.key, anterior.circular ? 1 : 0, JSON.stringify(hist), tienda.id).run();

  await Promise.all([
    purgarCacheCatalogo(tienda.slug, request),
    purgarCacheAlmacenamiento(tienda.slug, request)
  ]);
  const actualizada = await env.DB.prepare('SELECT * FROM clients WHERE id = ?').bind(tienda.id).first();
  return jsonResp({ ok: true, cliente: mapClientAdmin(actualizada, r2Base) }, 200, request, env);
}

// --- Almacenamiento por tienda (fotos en R2 + datos en D1) ---
async function calcularAlmacenamientoTienda(env, clientId, slug) {
  let bytesFotos = 0;
  let objetosR2 = 0;
  let cursor = undefined;
  const prefix = `${slug}/`;
  do {
    const listado = await env.FOTOS.list({ prefix, cursor, limit: 1000 });
    for (const obj of (listado.objects || [])) {
      objetosR2++;
      bytesFotos += Number(obj.size || 0);
    }
    cursor = listado.truncated ? listado.cursor : undefined;
  } while (cursor);

  const prodsRow = await env.DB.prepare(
    `SELECT COUNT(*) AS n,
            COALESCE(SUM(json_array_length(fotos)), 0) AS fotos_activas,
            COALESCE(SUM(LENGTH(nombre) + LENGTH(codigo) + LENGTH(categorias) + LENGTH(tallas) + LENGTH(colores) + LENGTH(descripcion) + LENGTH(fotos) + 120), 0) AS bytes_db
     FROM products WHERE client_id = ? AND deleted_at IS NULL`
  ).bind(clientId).first();

  const totalProductos = Number(prodsRow?.n || 0);
  const fotosActivas = Number(prodsRow?.fotos_activas || 0);
  const bytesDb = Number(prodsRow?.bytes_db || 0) + 1024;
  const totalBytes = bytesFotos + bytesDb;
  return {
    productos: totalProductos,
    fotos: fotosActivas,
    objetos_r2: objetosR2,
    bytes_fotos: bytesFotos,
    bytes_db: bytesDb,
    total_bytes: totalBytes,
    total_mb: Number((totalBytes / (1024 * 1024)).toFixed(2))
  };
}

async function obtenerAlmacenamientoCacheado(env, clientId, slug, request) {
  const clave = new Request(new URL('/__revista_storage_v1__?slug=' + encodeURIComponent(slug), request.url).toString());
  try {
    const hit = await caches.default.match(clave);
    if (hit) return await hit.json();
  } catch {}
  const stats = await calcularAlmacenamientoTienda(env, clientId, slug);
  try {
    await caches.default.put(clave, new Response(JSON.stringify(stats), {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=60' }
    }));
  } catch {}
  return stats;
}

async function handleAdminStorage(user, url, request, env) {
  const slugParam = url.searchParams.get('slug') || '';
  const tienda = await resolverTiendaPermitida(user, slugParam, env);
  if (!tienda) return jsonResp({ error: 'Tienda no encontrada.' }, 404, request, env);
  const stats = await calcularAlmacenamientoTienda(env, tienda.id, tienda.slug);
  return jsonResp(stats, 200, request, env);
}

// --- Super Admin ---
async function handleSuperListClients(request, env) {
  const { results } = await env.DB.prepare(
    `SELECT c.*,
       (SELECT COUNT(*) FROM products p WHERE p.client_id = c.id AND p.deleted_at IS NULL) AS total_productos,
       (COALESCE(c.visitas_acumuladas, 0) + COALESCE((SELECT SUM(v.total) FROM visits v WHERE v.client_id = c.id), 0)) AS visitas_totales
     FROM clients c
     ORDER BY c.nombre ASC`
  ).all();

  const { results: usersRows } = await env.DB.prepare(
    "SELECT id, whatsapp, password_enc, client_id, activo FROM users WHERE role = 'client'"
  ).all();

  const userByClient = new Map();
  for (const u of (usersRows || [])) {
    const pass = await decryptPassword(u.password_enc, env.AUTH_SECRET).catch(() => '');
    userByClient.set(u.client_id, { id: u.id, whatsapp: u.whatsapp, password: pass, activo: Boolean(u.activo) });
  }

  const r2Base = env.R2_PUBLIC_URL || '';
  const tiendas = await Promise.all((results || []).map(async c => {
    const [storage, sesRow] = await Promise.all([
      calcularAlmacenamientoTienda(env, c.id, c.slug).catch(() => ({ fotos: 0, total_mb: 0 })),
      env.DB.prepare("SELECT COUNT(*) AS n FROM sessions WHERE client_id = ? AND expires_at > datetime('now')").bind(c.id).first().catch(() => ({ n: 0 }))
    ]);
    return {
      ...mapClientAdmin(c, r2Base),
      total_productos: Number(c.total_productos || 0),
      total_fotos: storage.fotos,
      peso_mb: storage.total_mb,
      dispositivos_activos: Number(sesRow?.n || 0),
      visitas_totales: Number(c.visitas_totales || 0),
      visitas_mes: Number(c.visitas_totales || 0),
      acceso: userByClient.get(c.id) || null
    };
  }));
  return jsonResp({ tiendas }, 200, request, env);
}

async function handleSuperLogoutAll(clientId, request, env) {
  const c = await env.DB.prepare('SELECT id, slug FROM clients WHERE id = ? LIMIT 1').bind(clientId).first();
  if (!c) return jsonResp({ error: 'Tienda no encontrada.' }, 404, request, env);
  const body = await request.json().catch(() => ({}));
  const newPass = String(body.password || '').trim();
  if (newPass.length < 4) {
    return jsonResp({ error: 'Debés ingresar una nueva contraseña (mínimo 4 caracteres) para cerrar todas las sesiones.' }, 400, request, env);
  }
  const passEnc = await encryptPassword(newPass, env.AUTH_SECRET);
  await env.DB.prepare(
    "UPDATE users SET password_enc = ?, updated_at = datetime('now') WHERE client_id = ? AND role = 'client'"
  ).bind(passEnc, clientId).run();
  await env.DB.prepare('DELETE FROM sessions WHERE client_id = ?').bind(clientId).run();
  return jsonResp({ ok: true }, 200, request, env);
}

async function handleSuperCreateClient(request, env) {
  const body = await request.json().catch(() => ({}));
  const nombre = String(body.nombre || '').trim().slice(0, 80);
  const slug = limpiarSlug(body.slug || nombre).slice(0, 50);
  const wpp = normalizarWhatsApp(body.whatsapp);
  const password = String(body.password || '').trim();
  const color = /^#[a-f\d]{3}(?:[a-f\d]{3})?$/i.test(String(body.color_hex || '')) ? body.color_hex : '#77b6d4';
  const limiteMb = Math.max(0, Math.round(Number(body.limite_mb ?? 2048) || 0));
  const limiteProds = Math.max(0, Math.round(Number(body.limite_productos ?? 0) || 0));
  const limiteFotos = Math.max(0, Math.round(Number(body.limite_fotos ?? 0) || 0));
  const protegerFotos = body.proteger_fotos ? 1 : 0;
  const cats = Array.isArray(body.categorias_sugeridas) && body.categorias_sugeridas.length
    ? body.categorias_sugeridas.map(x => String(x || '').trim()).filter(Boolean)
    : ['General'];

  if (!nombre || slug.length < 2) return jsonResp({ error: 'Nombre y enlace (slug de al menos 2 letras) son obligatorios.' }, 400, request, env);
  if (!wpp) return jsonResp({ error: 'Ingresá un número de WhatsApp válido.' }, 400, request, env);
  if (password.length < 4) return jsonResp({ error: 'La contraseña debe tener al menos 4 caracteres.' }, 400, request, env);

  const errUnic = await validarUnicidadTienda(env, { nombre, slug, loginWhatsapp: wpp, publicWhatsapp: wpp });
  if (errUnic) return jsonResp({ error: errUnic }, 409, request, env);

  const clientId = 'client_' + slug + '_' + crypto.randomUUID().replace(/-/g, '').slice(0, 6);
  const userId = 'user_' + slug + '_' + crypto.randomUUID().replace(/-/g, '').slice(0, 6);
  const passEnc = await encryptPassword(password, env.AUTH_SECRET);

  try {
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO clients (id, slug, nombre, activo, color_hex, whatsapp, categorias_sugeridas, limite_mb, limite_productos, limite_fotos, proteger_fotos)
         VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(clientId, slug, nombre, color, wpp, JSON.stringify(cats), limiteMb, limiteProds, limiteFotos, protegerFotos),
      env.DB.prepare(
        `INSERT INTO users (id, whatsapp, password_enc, role, client_id, activo)
         VALUES (?, ?, ?, 'client', ?, 1)`
      ).bind(userId, wpp, passEnc, clientId)
    ]);
  } catch (e) {
    return jsonResp({ error: 'Ese enlace (slug), nombre o número de WhatsApp ya está registrado.' }, 409, request, env);
  }

  return jsonResp({ ok: true, id: clientId, slug }, 201, request, env);
}

async function handleSuperUpdateClient(clientId, request, env) {
  const c = await env.DB.prepare('SELECT * FROM clients WHERE id = ? LIMIT 1').bind(clientId).first();
  if (!c) return jsonResp({ error: 'Tienda no encontrada.' }, 404, request, env);
  const body = await request.json().catch(() => ({}));

  const nombre = String(body.nombre ?? c.nombre).trim().slice(0, 80);
  if (!nombre) return jsonResp({ error: 'El nombre de la tienda no puede quedar vacío.' }, 400, request, env);

  const activo = body.activo === undefined ? c.activo : (body.activo ? 1 : 0);
  const color = /^#[a-f\d]{3}(?:[a-f\d]{3})?$/i.test(String(body.color_hex || '')) ? body.color_hex : c.color_hex;
  const limiteMb = body.limite_mb === undefined ? Number(c.limite_mb ?? 2048) : Math.max(0, Math.round(Number(body.limite_mb) || 0));
  const limiteProds = body.limite_productos === undefined ? Number(c.limite_productos ?? 0) : Math.max(0, Math.round(Number(body.limite_productos) || 0));
  const limiteFotos = body.limite_fotos === undefined ? Number(c.limite_fotos ?? 0) : Math.max(0, Math.round(Number(body.limite_fotos) || 0));
  const protegerFotos = body.proteger_fotos === undefined ? Number(c.proteger_fotos || 0) : (body.proteger_fotos ? 1 : 0);
  const cats = Array.isArray(body.categorias_sugeridas)
    ? JSON.stringify(body.categorias_sugeridas.map(x => String(x || '').trim()).filter(Boolean))
    : c.categorias_sugeridas;

  const passStr = body.password !== undefined ? String(body.password).trim() : '';
  if (passStr && passStr.length < 4) {
    return jsonResp({ error: 'La contraseña debe tener al menos 4 caracteres.' }, 400, request, env);
  }

  const existingUser = await env.DB.prepare(
    "SELECT * FROM users WHERE client_id = ? AND role = 'client' LIMIT 1"
  ).bind(clientId).first();

  let newWpp = existingUser?.whatsapp || '';
  if (body.login_whatsapp !== undefined && String(body.login_whatsapp).trim()) {
    newWpp = normalizarWhatsApp(body.login_whatsapp);
    if (!newWpp) return jsonResp({ error: 'Ingresá un número de WhatsApp válido.' }, 400, request, env);
  }

  const errUnic = await validarUnicidadTienda(env, {
    excludeClientId: clientId,
    nombre,
    loginWhatsapp: newWpp
  });
  if (errUnic) return jsonResp({ error: errUnic }, 409, request, env);

  const stmts = [
    env.DB.prepare(
      `UPDATE clients SET
        nombre = ?, activo = ?, color_hex = ?, categorias_sugeridas = ?,
        limite_mb = ?, limite_productos = ?, limite_fotos = ?, proteger_fotos = ?,
        updated_at = datetime('now')
       WHERE id = ?`
    ).bind(nombre, activo, color, cats, limiteMb, limiteProds, limiteFotos, protegerFotos, clientId)
  ];

  if (body.login_whatsapp !== undefined || passStr) {
    const newPassEnc = passStr ? await encryptPassword(passStr, env.AUTH_SECRET) : existingUser?.password_enc;
    // Importante: users.activo se mantiene siempre en 1 para que tiendas pausadas sigan operando en la PWA
    if (existingUser && newWpp && newPassEnc) {
      stmts.push(
        env.DB.prepare(
          "UPDATE users SET whatsapp = ?, password_enc = ?, activo = 1, updated_at = datetime('now') WHERE id = ?"
        ).bind(newWpp, newPassEnc, existingUser.id)
      );
    } else if (!existingUser && newWpp && newPassEnc) {
      const uid = 'user_' + crypto.randomUUID().replace(/-/g, '').slice(0, 10);
      stmts.push(
        env.DB.prepare(
          "INSERT INTO users (id, whatsapp, password_enc, role, client_id, activo) VALUES (?, ?, ?, 'client', ?, 1)"
        ).bind(uid, newWpp, newPassEnc, clientId)
      );
    }
  }

  try {
    await env.DB.batch(stmts);
  } catch {
    return jsonResp({ error: 'Ya existe otra cuenta con ese número de WhatsApp.' }, 409, request, env);
  }

  await purgarCacheCatalogo(c.slug, request);
  return jsonResp({ ok: true }, 200, request, env);
}

async function generarRespaldoTiendaJSON(env, clientRow) {
  const r2Base = env.R2_PUBLIC_URL || '';
  const { results: prods } = await env.DB.prepare(
    'SELECT * FROM products WHERE client_id = ? ORDER BY orden ASC'
  ).bind(clientRow.id).all();
  return JSON.stringify({
    fecha: new Date().toISOString(),
    tienda: mapClientAdmin(clientRow, r2Base),
    productos: (prods || []).map(p => mapProductAdmin(p, r2Base))
  }, null, 2);
}

async function generarRespaldoGlobalJSON(env) {
  const [clients, users, products, visits] = await Promise.all([
    env.DB.prepare('SELECT * FROM clients').all(),
    env.DB.prepare('SELECT id, whatsapp, role, client_id, activo, created_at FROM users').all(),
    env.DB.prepare('SELECT * FROM products').all(),
    env.DB.prepare('SELECT * FROM visits').all()
  ]);
  return JSON.stringify({
    fecha: new Date().toISOString(),
    clients: clients.results || [],
    users: users.results || [],
    products: products.results || [],
    visits: visits.results || []
  }, null, 2);
}

async function handleSuperBackup(url, request, env) {
  const slug = normalizar(url.searchParams.get('slug') || '');
  const dia = fechaNicaraguaISO();
  let contenido = '';
  let filename = `revista-respaldo-global-${dia}.json`;

  if (slug) {
    const tienda = await env.DB.prepare('SELECT * FROM clients WHERE lower(slug) = ? LIMIT 1').bind(slug).first();
    if (!tienda) return jsonResp({ error: 'Tienda no encontrada.' }, 404, request, env);
    contenido = await generarRespaldoTiendaJSON(env, tienda);
    filename = `revista-${tienda.slug}-${dia}.json`;
  } else {
    contenido = await generarRespaldoGlobalJSON(env);
  }

  return new Response(contenido, {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
      ...corsHeaders(request, env)
    }
  });
}

// --- Cron diario: Respaldo quincenal privado + Papelera (7d) + Visitas atómicas + Temporales huérfanos (>24h) ---
async function ejecutarMantenimientoDiario(env) {
  const dia = fechaNicaraguaISO();
  const { results: todasTiendas } = await env.DB.prepare('SELECT * FROM clients').all().catch(() => ({ results: [] }));
  const tiendas = todasTiendas || [];

  // 1. Respaldo quincenal en bucket PRIVADO env.BACKUPS (solo días 1 y 15 de cada mes, máx. 3 por tienda)
  if ((dia.endsWith('-01') || dia.endsWith('-15')) && env.BACKUPS) {
    try {
      for (const t of tiendas) {
        const backup = await generarRespaldoTiendaJSON(env, t);
        const prefix = `_backups/${t.slug}/`;
        await env.BACKUPS.put(`${prefix}${dia}.json`, backup, {
          httpMetadata: { contentType: 'application/json; charset=utf-8' }
        });
        const listado = await env.BACKUPS.list({ prefix });
        const objetos = (listado.objects || []).sort((a, b) => b.key.localeCompare(a.key));
        for (const viejo of objetos.slice(3)) {
          await env.BACKUPS.delete(viejo.key).catch(() => {});
        }
      }
    } catch (e) { console.error('Cron backup error:', String(e)); }
  }

  // 2. Eliminar definitivamente productos en Papelera > 7 días, sus fotos en R2 y sus trash_photos asociadas
  try {
    const { results: vencidos } = await env.DB.prepare(
      "SELECT id, fotos FROM products WHERE deleted_at IS NOT NULL AND deleted_at < datetime('now', '-7 days')"
    ).all();
    for (const p of (vencidos || [])) {
      const { results: tpAsoc } = await env.DB.prepare(
        'SELECT id, r2_key FROM trash_photos WHERE product_id = ?'
      ).bind(p.id).all();
      const claves = new Set(parseJsonArray(p.fotos));
      for (const tp of (tpAsoc || [])) {
        if (tp.r2_key) claves.add(tp.r2_key);
      }
      for (const key of claves) {
        if (key && !/^https?:\/\//i.test(key)) {
          await env.FOTOS.delete(key).catch(() => {});
        }
      }
      await env.DB.batch([
        env.DB.prepare('DELETE FROM trash_photos WHERE product_id = ?').bind(p.id),
        env.DB.prepare('DELETE FROM products WHERE id = ?').bind(p.id)
      ]);
    }
  } catch (e) { console.error('Cron products purge error:', String(e)); }

  // 3. Eliminar fotos sueltas en trash_photos > 7 días
  try {
    const { results: fotosVencidas } = await env.DB.prepare(
      "SELECT id, r2_key FROM trash_photos WHERE deleted_at < datetime('now', '-7 days')"
    ).all();
    for (const f of (fotosVencidas || [])) {
      if (f.r2_key) await env.FOTOS.delete(f.r2_key).catch(() => {});
      await env.DB.prepare('DELETE FROM trash_photos WHERE id = ?').bind(f.id).run();
    }
  } catch (e) { console.error('Cron trash_photos purge error:', String(e)); }

  // 4. Compactar visitas de días pasados de forma ATÓMICA por tienda + purgar sesiones expiradas
  try {
    const hoy = fechaNicaraguaISO();
    const { results: pasadas } = await env.DB.prepare(
      'SELECT client_id, COALESCE(SUM(total), 0) AS suma FROM visits WHERE dia < ? GROUP BY client_id'
    ).bind(hoy).all();
    for (const row of (pasadas || [])) {
      const suma = Number(row.suma || 0);
      if (suma > 0) {
        await env.DB.batch([
          env.DB.prepare(
            'UPDATE clients SET visitas_acumuladas = COALESCE(visitas_acumuladas, 0) + ? WHERE id = ?'
          ).bind(suma, row.client_id),
          env.DB.prepare('DELETE FROM visits WHERE client_id = ? AND dia < ?').bind(row.client_id, hoy)
        ]);
      } else {
        await env.DB.prepare('DELETE FROM visits WHERE client_id = ? AND dia < ?').bind(row.client_id, hoy).run();
      }
    }
    await env.DB.prepare("DELETE FROM sessions WHERE expires_at < datetime('now')").run();
  } catch (e) { console.error('Cron visits/sessions purge error:', String(e)); }

  // 5. Limpiar fotos temporales abandonadas (> 24h) en R2 que no estén referenciadas en D1
  try {
    const [prodsRef, tpRef] = await Promise.all([
      env.DB.prepare('SELECT fotos FROM products').all(),
      env.DB.prepare('SELECT r2_key FROM trash_photos').all()
    ]);
    const referenciadas = new Set();
    for (const p of (prodsRef.results || [])) {
      for (const f of parseJsonArray(p.fotos)) {
        if (f) referenciadas.add(String(f).trim());
      }
    }
    for (const tp of (tpRef.results || [])) {
      if (tp.r2_key) referenciadas.add(String(tp.r2_key).trim());
    }
    const limiteMs = Date.now() - 24 * 60 * 60 * 1000;
    const patTemp = /^[^/]+\/\d{13}-[a-f0-9]{10}\.jpg$/i;

    for (const t of tiendas) {
      let cursor = undefined;
      const prefix = `${t.slug}/`;
      do {
        const listado = await env.FOTOS.list({ prefix, cursor, limit: 1000 });
        for (const obj of (listado.objects || [])) {
          const uploadedMs = obj.uploaded ? new Date(obj.uploaded).getTime() : 0;
          if (patTemp.test(obj.key) && uploadedMs > 0 && uploadedMs < limiteMs && !referenciadas.has(obj.key)) {
            await env.FOTOS.delete(obj.key).catch(() => {});
          }
        }
        cursor = listado.truncated ? listado.cursor : undefined;
      } while (cursor);
    }
  } catch (e) { console.error('Cron orphan temp cleanup error:', String(e)); }
}

// --- Router principal ---
export default {
  async fetch(request, env, ctx) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(request, env) });
    }

    try {
      const url = new URL(request.url);
      const path = url.pathname;
      const method = request.method;

      // Públicos
      if (path === '/api/health') return jsonResp({ ok: true }, 200, request, env);
      if (path === '/api/brand' && method === 'GET') {
        return await handleBrand(normalizar(url.searchParams.get('slug') || ''), request, env);
      }
      if (path === '/api/manifest' && method === 'GET') {
        return await handleManifest(normalizar(url.searchParams.get('slug') || ''), request, env);
      }
      if (path === '/api/catalog' && method === 'GET') {
        const slug = normalizar(url.searchParams.get('cliente') || '');
        const nocacheReq = url.searchParams.get('nocache') === '1';
        const nocache = nocacheReq && Boolean(await autenticar(request, env));
        const isPing = url.searchParams.get('ping') === '1';
        if (!slug) return await handleListaClientes(request, env);
        return await handleCatalogoCliente(slug, nocache, isPing, request, env, ctx);
      }
      if (path === '/api/auth/login' && method === 'POST') return await handleLogin(request, env);
      if (path === '/api/auth/check-whatsapp' && method === 'POST') return await handleCheckWhatsApp(request, env);

      // Autenticados (Admin / Clienta / Super Admin)
      if (path === '/api/auth/logout' || path.startsWith('/api/admin/') || path.startsWith('/api/super/')) {
        const user = await autenticar(request, env);
        if (!user) return jsonResp({ error: 'Sesión expirada. Volvé a iniciar sesión.' }, 401, request, env);

        if (path === '/api/auth/logout' && method === 'POST') return await handleLogout(user, request, env);
        if (path === '/api/admin/bootstrap' && method === 'GET') return await handleBootstrap(user, url, request, env);
        if (path === '/api/admin/storage' && method === 'GET') return await handleAdminStorage(user, url, request, env);
        if (path === '/api/admin/products' && method === 'POST') return await handleCreateProduct(user, request, env);
        if (path === '/api/admin/upload' && method === 'POST') return await handleUpload(user, request, env);
        if (path === '/api/admin/settings' && method === 'PATCH') return await handleUpdateSettings(user, request, env);
        if (path === '/api/admin/categories/rename' && method === 'POST') return await handleRenameCategory(user, request, env);
        if (path === '/api/admin/logo/restore' && method === 'POST') return await handleRestoreLogo(user, request, env);

        const matchRestorePhoto = path.match(/^\/api\/admin\/trash-photos\/([^/]+)\/restore$/);
        if (matchRestorePhoto && method === 'POST') {
          return await handleRestoreTrashPhoto(user, decodeURIComponent(matchRestorePhoto[1]), request, env);
        }
        const matchRestore = path.match(/^\/api\/admin\/products\/([^/]+)\/restore$/);
        if (matchRestore && method === 'POST') {
          return await handleRestoreProduct(user, decodeURIComponent(matchRestore[1]), request, env);
        }
        const matchProd = path.match(/^\/api\/admin\/products\/([^/]+)$/);
        if (matchProd && method === 'PATCH') {
          return await handleUpdateProduct(user, decodeURIComponent(matchProd[1]), request, env);
        }
        if (matchProd && method === 'DELETE') {
          return await handleSoftDeleteProduct(user, decodeURIComponent(matchProd[1]), request, env);
        }

        // Solo Super Admin
        if (path.startsWith('/api/super/')) {
          if (user.role !== 'superadmin') {
            return jsonResp({ error: 'Acceso solo para Super Admin.' }, 403, request, env);
          }
          if (path === '/api/super/clients' && method === 'GET') return await handleSuperListClients(request, env);
          if (path === '/api/super/clients' && method === 'POST') return await handleSuperCreateClient(request, env);
          if (path === '/api/super/backup' && method === 'GET') return await handleSuperBackup(url, request, env);
          const matchLogoutAll = path.match(/^\/api\/super\/clients\/([^/]+)\/logout-all$/);
          if (matchLogoutAll && method === 'POST') {
            return await handleSuperLogoutAll(decodeURIComponent(matchLogoutAll[1]), request, env);
          }
          const matchClient = path.match(/^\/api\/super\/clients\/([^/]+)$/);
          if (matchClient && method === 'PATCH') {
            return await handleSuperUpdateClient(decodeURIComponent(matchClient[1]), request, env);
          }
        }
      }

      return jsonResp({ error: 'Ruta no encontrada.' }, 404, request, env);
    } catch (error) {
      console.error('REVISTA API error:', String(error));
      return jsonResp({ error: 'Error interno al procesar la solicitud.' }, 502, request, env);
    }
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(ejecutarMantenimientoDiario(env));
  }
};
