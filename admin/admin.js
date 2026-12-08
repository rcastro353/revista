// REVISTA Control · PWA móvil (iPhone + Tablets Android + PC, solo con internet)
(() => {
  'use strict';

  const API_BASE = 'https://revista-api.revista-backend.workers.dev';
  const SESSION_KEY = 'revista-admin-jwt-v1';
  const PROMO_FILTER = '__PROMO__';
  const SIN_CAT_FILTER = '__SIN_CAT__';
  const $ = id => document.getElementById(id);

  const SVG_OJO_ABIERTO = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>';
  const SVG_OJO_TACHADO = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.94 10.94 0 0 1 12 19c-6.5 0-10-7-10-7a21.8 21.8 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 5c6.5 0 10 7 10 7a21.8 21.8 0 0 1-3.17 4.35"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/><path d="M2 2l20 20"/></svg>';
  const SVG_BASURA = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/></svg>';
  const SVG_LAPIZ = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z"/></svg>';

  const state = {
    slugRuta: '',
    token: '',
    user: null,
    cliente: null,
    tiendas: [],
    visitas: { hoy: 0, mes: 0 },
    storageCache: new Map(), // slug -> { productos, fotos, total_mb }
    productos: [],
    papelera: [],
    papeleraFotos: [],
    seccion: 'catalogo',
    filtroCategoria: '',
    busqueda: '',
    modoSeleccion: false,
    seleccionados: new Set(),
    editando: null,
    fotosForm: [null, null, null],
    catsSeleccionadas: [], // máximo 2 [cat1, cat2]
    slotActivo: 0,
    assetKindActivo: '',
    guardando: false,
    modalProdSeq: 0,
    esperandoRedInit: false,
    tiendasSuper: [],
    superModalCats: []
  };

  // --- Solo con internet ---
  function actualizarEstadoRed() {
    $('bannerOffline').classList.toggle('oculto', navigator.onLine !== false);
    if (navigator.onLine !== false && state.esperandoRedInit) {
      state.esperandoRedInit = false;
      init();
      return;
    }
    if (state.cliente?.slug) verificarCatalogoOnline(false);
  }
  window.addEventListener('online', actualizarEstadoRed);
  window.addEventListener('offline', actualizarEstadoRed);
  actualizarEstadoRed();

  // --- Utilidades ---
  function escHtml(v) {
    return String(v ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function normalizar(v) {
    return String(v ?? '').trim().normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ');
  }

  function colorContraste(hex) {
    const h = String(hex || '#77b6d4').replace('#', '');
    const s = h.length === 3 ? h.split('').map(c => c + c).join('') : h;
    if (!/^[a-f\d]{6}$/i.test(s)) return '#ffffff';
    const v = [0, 2, 4].map(i => parseInt(s.slice(i, i + 2), 16) / 255);
    const brillo = v.map(x => x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
    return (brillo[0] * 0.2126 + brillo[1] * 0.7152 + brillo[2] * 0.0722) > 0.55 ? '#111111' : '#ffffff';
  }

  function formatoPrecio(v) {
    if (v === null || v === undefined || v === '') return '';
    const n = Number(v);
    if (!Number.isFinite(n)) return 'C$' + v;
    return 'C$' + n.toLocaleString('es-NI', { maximumFractionDigits: 2 });
  }

  function formatoTelefono(wpp) {
    const d = String(wpp || '').replace(/\D/g, '');
    if (/^505\d{8}$/.test(d)) return d.slice(3, 7) + ' ' + d.slice(7);
    return d ? '+' + d : '';
  }

  let toastTimer = null;
  function toast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.remove('oculto');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('oculto'), 2800);
  }

  function mostrarVista(id) {
    ['vistaSplash', 'vistaLogin', 'vistaApp'].forEach(v => $(v).classList.toggle('oculto', v !== id));
  }

  function leerSlugDeRuta() {
    const partes = location.pathname.split('/').filter(Boolean);
    if (partes[0] === 'admin' && partes[1]) return decodeURIComponent(partes[1]).toLowerCase();
    const q = new URLSearchParams(location.search).get('tienda');
    return q ? q.trim().toLowerCase() : '';
  }

  // --- Tema visual: neutro/propio para Super Admin, personalizado para cada tienda ---
  function aplicarTemaSuperAdmin() {
    document.documentElement.style.setProperty('--marca', '#181a1f');
    document.documentElement.style.setProperty('--sobre-marca', '#ffffff');
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#181a1f');
    document.title = 'REVISTA · Super Admin';
    $('appLogo').src = '/admin/icon.svg';
    $('appLogo').classList.remove('oculto');
    $('drawerLogo').src = '/admin/icon.svg';
    $('drawerLogo').classList.remove('oculto');
  }

  function aplicarBrandingApp(brand) {
    if (!brand) return;
    const color = /^#[a-f\d]{3}(?:[a-f\d]{3})?$/i.test(brand.color || brand.color_hex || '')
      ? (brand.color || brand.color_hex) : '#77b6d4';
    document.documentElement.style.setProperty('--marca', color);
    document.documentElement.style.setProperty('--sobre-marca', colorContraste(color));
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', color);

    const nombre = brand.nombre || 'REVISTA';
    document.title = `${nombre} · Control`;
    document.querySelector('meta[name="apple-mobile-web-app-title"]')?.setAttribute('content', nombre);
    $('loginTitulo').textContent = nombre;

    const logo = brand.logo || brand.logo_url || '';
    const favicon = brand.favicon || brand.favicon_url || logo || '/admin/icon.svg';
    const splash = brand.splash || brand.splash_url || logo || '';

    if (logo) {
      $('loginLogo').src = logo;
      $('appLogo').src = logo;
      $('appLogo').classList.remove('oculto');
      $('drawerLogo').src = logo;
      $('drawerLogo').classList.remove('oculto');
    } else {
      $('appLogo').classList.add('oculto');
      $('drawerLogo').classList.add('oculto');
    }
    if (splash) {
      $('splashImg').src = splash;
      $('splashImg').classList.remove('oculto');
    }
    if (favicon) {
      $('faviconLink').href = favicon;
      $('appleIconLink').href = favicon;
    }

    try {
      const mUrl = brand.slug
        ? `${API_BASE}/api/manifest?slug=${encodeURIComponent(brand.slug)}`
        : '/admin/manifest.json';
      $('manifestLink').href = mUrl;
    } catch {}
  }

  // --- API Helper ---
  async function api(path, options = {}) {
    if (navigator.onLine === false) {
      throw Object.assign(new Error('Necesitás conexión a internet para continuar.'), { offline: true });
    }
    const headers = { ...(options.headers || {}) };
    if (state.token) headers.Authorization = `Bearer ${state.token}`;
    if (options.body && !(options.body instanceof FormData)) {
      headers['Content-Type'] = 'application/json';
    }
    let resp;
    try {
      resp = await fetch(API_BASE + path, { ...options, headers });
    } catch {
      throw Object.assign(new Error('No pudimos conectarnos. Revisá tu señal de internet.'), { offline: true });
    }
    const text = await resp.text();
    let data = {};
    try { data = text ? JSON.parse(text) : {}; } catch {}
    if (resp.status === 401 && path !== '/api/auth/login') {
      cerrarSesion();
      throw Object.assign(new Error('Tu sesión venció. Volvé a entrar.'), { status: 401 });
    }
    if (!resp.ok) {
      throw Object.assign(new Error(data.error || `Error del servidor (${resp.status})`), { status: resp.status });
    }
    return data;
  }

  async function detectarTipoBinario(file) {
    try {
      const buf = await file.slice(0, 8).arrayBuffer();
      const b = new Uint8Array(buf);
      if (b.length >= 3 && b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return 'jpg';
      if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47 &&
          b[4] === 0x0D && b[5] === 0x0A && b[6] === 0x1A && b[7] === 0x0A) return 'png';
    } catch {}
    return '';
  }

  // --- Compresión suave a JPG alta calidad tipo revista ---
  async function prepararJpgAltaCalidad(file, maxLado = 1800, calidad = 0.90) {
    const tipoReal = await detectarTipoBinario(file);
    if (tipoReal === 'jpg' && file.size <= 450 * 1024) {
      return file;
    }
    const bitmapUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('No se pudo leer la imagen.'));
        el.src = bitmapUrl;
      });
      let { naturalWidth: w, naturalHeight: h } = img;
      if (w > maxLado || h > maxLado) {
        if (w >= h) { h = Math.round((h * maxLado) / w); w = maxLado; }
        else { w = Math.round((w * maxLado) / h); h = maxLado; }
      }
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);

      const blob = await new Promise(res => canvas.toBlob(res, 'image/jpeg', calidad));
      if (!blob) throw new Error('Error preparando la foto JPG.');
      return blob;
    } finally {
      URL.revokeObjectURL(bitmapUrl);
    }
  }

  // Convierte logos no-circulares en WebP/HEIC a PNG respetando su forma original
  async function prepararLogoOriginalCompatible(file, maxLado = 1024) {
    const tipoReal = await detectarTipoBinario(file);
    if ((tipoReal === 'png' || tipoReal === 'jpg') && file.size <= 5 * 1024 * 1024) {
      return file;
    }
    const bitmapUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('No se pudo leer esa imagen.'));
        el.src = bitmapUrl;
      });
      let { naturalWidth: w, naturalHeight: h } = img;
      if (w > maxLado || h > maxLado) {
        if (w >= h) { h = Math.round((h * maxLado) / w); w = maxLado; }
        else { w = Math.round((w * maxLado) / h); h = maxLado; }
      }
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);
      const blob = await new Promise(res => canvas.toBlob(res, 'image/png'));
      if (!blob) throw new Error('Error preparando el logo.');
      return new File([blob], 'logo.png', { type: 'image/png' });
    } finally {
      URL.revokeObjectURL(bitmapUrl);
    }
  }

  async function subirImagenR2(blobOrFile, kind = 'product') {
    const form = new FormData();
    form.append('slug', state.cliente.slug);
    form.append('kind', kind);
    const ext = kind === 'product' ? 'jpg' : (blobOrFile.type === 'image/png' ? 'png' : 'jpg');
    form.append('file', blobOrFile, `imagen.${ext}`);
    const res = await api('/api/admin/upload', { method: 'POST', body: form });
    state.storageCache.delete(state.cliente.slug);
    return res;
  }

  // --- Verificación real + Almacenamiento lazy (2 GB por tienda, sin tecnicismos) ---
  async function verificarCatalogoOnline(forzarRecarga = false) {
    const pill = $('drawerEstadoOnline');
    const btnRep = $('btnRepararCatalogo');
    pill.className = 'estado-pill cargando';
    pill.textContent = forzarRecarga ? '● Reparando…' : '● Verificando…';
    btnRep.classList.add('oculto');

    if (navigator.onLine === false) {
      pill.className = 'estado-pill offline';
      pill.textContent = '● Vos estás sin Internet';
      btnRep.classList.add('oculto');
      return;
    }

    try {
      const extra = forzarRecarga ? '&nocache=1' : '';
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 8000);
      const slugEnc = encodeURIComponent(state.cliente.slug);
      let respApi, respWeb;
      try {
        const hdrs = state.token ? { Authorization: `Bearer ${state.token}` } : {};
        [respApi, respWeb] = await Promise.all([
          fetch(`${API_BASE}/api/catalog?cliente=${slugEnc}&ping=1${extra}`, { headers: hdrs, signal: ctrl.signal }),
          fetch(`/${slugEnc}`, { cache: 'no-store', signal: ctrl.signal })
        ]);
      } finally {
        clearTimeout(timer);
      }

      if (!respApi.ok || !respWeb.ok) throw Object.assign(new Error('server'), { serverError: true });
      const [d, htmlWeb] = await Promise.all([respApi.json(), respWeb.text()]);
      const apiOk = Boolean(d?.cliente?.slug);
      const webOk = typeof htmlWeb === 'string' && htmlWeb.includes('id="principal"');

      if (apiOk && webOk) {
        pill.className = 'estado-pill online';
        pill.textContent = '● Todo funciona bien';
        btnRep.classList.add('oculto');
        if (forzarRecarga) toast('Catálogo y base de datos verificados');
      } else {
        throw Object.assign(new Error('server'), { serverError: true });
      }
    } catch (err) {
      pill.className = 'estado-pill offline';
      const sinRed = navigator.onLine === false || !err?.serverError;
      if (sinRed) {
        pill.textContent = '● Vos estás sin Internet';
        btnRep.classList.add('oculto');
      } else {
        pill.textContent = '● Revisar catálogo';
        btnRep.classList.remove('oculto');
        if (forzarRecarga) toast('No se pudo reconectar todavía');
      }
    }
  }

  $('btnRepararCatalogo').addEventListener('click', () => verificarCatalogoOnline(true));

  const CUOTA_MB = 2048; // 2 GB por tienda
  async function cargarResumenStorageDrawer() {
    const box = $('drawerResumenTienda');
    if (!state.cliente?.slug) { box.classList.add('oculto'); return; }
    const slug = state.cliente.slug;
    let stats = state.storageCache.get(slug);
    if (!stats) {
      try {
        stats = await api(`/api/admin/storage?slug=${encodeURIComponent(slug)}`);
        state.storageCache.set(slug, stats);
      } catch {
        box.classList.add('oculto');
        return;
      }
    }
    const cuotaMb = Number(state.cliente?.limite_mb ?? CUOTA_MB);
    $('resumenLinea1').textContent = `${stats.productos} productos · ${stats.fotos} fotos`;
    if (cuotaMb > 0) {
      const usadoPct = Math.min(100, Math.max(1, Math.round((stats.total_mb / cuotaMb) * 100)));
      const librePct = Math.max(0, 100 - usadoPct);
      $('resumenBarraFill').style.width = `${usadoPct}%`;
      $('resumenLinea2').textContent = `Tenés un ${librePct}% de espacio LIBRE`;
    } else {
      $('resumenBarraFill').style.width = '8%';
      $('resumenLinea2').textContent = `${stats.total_mb} MB usados · Espacio ilimitado`;
    }
    box.classList.remove('oculto');
  }

  async function cargarBootstrap(slugOverride = '') {
    const slugTarget = slugOverride || state.cliente?.slug || state.slugRuta || '';
    const q = slugTarget ? `?slug=${encodeURIComponent(slugTarget)}` : '';
    const data = await api('/api/admin/bootstrap' + q);

    state.user = data.user;
    state.cliente = data.cliente;
    state.tiendas = data.tiendas || [];
    state.visitas = data.visitas || { hoy: 0, mes: 0 };
    state.productos = data.productos || [];
    state.papelera = data.papelera || [];
    state.papeleraFotos = data.papelera_fotos || [];

    if (state.seccion === 'super') aplicarTemaSuperAdmin();
    else aplicarBrandingApp(state.cliente);

    actualizarUIDrawer();
    renderSelectCategorias();
    renderCatalogo();
    renderPapelera();
    cargarFormConfig();
    verificarCatalogoOnline();
  }

  function actualizarUIDrawer() {
    const c = state.cliente;
    $('drawerNombreTienda').textContent = state.seccion === 'super' ? 'REVISTA Super Admin' : c.nombre;
    $('statHoy').textContent = String(state.visitas.hoy || 0);
    $('statMes').textContent = String(state.visitas.totales ?? state.visitas.mes ?? 0);
    $('badgeCountCatalogo').textContent = String(state.productos.length);
    $('badgeCountPapelera').textContent = String(state.papelera.length + state.papeleraFotos.length);
    $('drawerWppUsuario').textContent = `Sesión: ${formatoTelefono(state.user?.whatsapp)} (${state.user?.role === 'superadmin' ? 'Super Admin' : 'Tienda'})`;

    const urlPublica = `${location.origin}/${encodeURIComponent(c.slug)}`;
    $('drawerAbrirWeb').href = urlPublica;
    $('drawerAbrirWeb').textContent = 'Abrir catálogo ↗';

    const esSuper = state.user?.role === 'superadmin';
    $('btnNavSuper').classList.toggle('oculto', !esSuper);
    $('drawerSelectorWrap').classList.toggle('oculto', !esSuper || state.tiendas.length < 1);
    if (esSuper) {
      const sel = $('drawerSelectorTienda');
      sel.replaceChildren();
      for (const t of state.tiendas) {
        const opt = document.createElement('option');
        opt.value = t.slug;
        opt.textContent = t.nombre + (t.activo ? '' : ' (Inactiva)');
        if (t.slug === c.slug) opt.selected = true;
        sel.append(opt);
      }
    }
  }

  // --- Navegación entre secciones ---
  function cambiarSeccion(sec) {
    state.seccion = sec;
    $('secCatalogo').classList.toggle('oculto', sec !== 'catalogo');
    $('secPapelera').classList.toggle('oculto', sec !== 'papelera');
    $('secConfig').classList.toggle('oculto', sec !== 'config');
    $('secSuper').classList.toggle('oculto', sec !== 'super');

    const titulos = {
      catalogo: 'Catálogo',
      papelera: 'Papelera',
      config: 'Configuración',
      super: 'Super Admin'
    };
    $('appTitulo').textContent = titulos[sec] || 'Catálogo';

    if (sec === 'super') aplicarTemaSuperAdmin();
    else aplicarBrandingApp(state.cliente);
    actualizarUIDrawer();

    const enCat = sec === 'catalogo';
    $('btnToggleBuscar').classList.toggle('oculto', !enCat);
    $('btnToggleSeleccion').classList.toggle('oculto', !enCat);
    if (!enCat && state.modoSeleccion) salirModoSeleccion();

    document.querySelectorAll('.drawer-item').forEach(b => {
      b.classList.toggle('activo', b.dataset.seccion === sec);
    });
    cerrarDrawer();

    if (sec === 'super') cargarTiendasSuper();
  }

  // --- Categorías oficiales de la tienda (controladas solo por Super Admin) ---
  function categoriasOficiales() {
    const mapa = new Map();
    for (const c of (state.cliente?.categorias_sugeridas || [])) {
      const s = String(c || '').trim();
      if (s && !mapa.has(normalizar(s))) mapa.set(normalizar(s), s);
    }
    return [...mapa.values()].sort((a, b) => a.localeCompare(b, 'es'));
  }

  function renderSelectCategorias() {
    const sel = $('selectFiltroCategoria');
    sel.replaceChildren();

    const opt = (val, txt) => {
      const o = document.createElement('option');
      o.value = val;
      o.textContent = txt;
      if (state.filtroCategoria === val) o.selected = true;
      return o;
    };

    const promos = state.productos.filter(p => p.promocion && Number(p.precio_descuento) > 0).length;
    const sinCat = state.productos.filter(p => !p.categoria_1).length;

    sel.append(opt('', `Todas las categorías (${state.productos.length})`));
    sel.append(opt(PROMO_FILTER, `🔥 Promociones (${promos})`));
    if (sinCat > 0) {
      sel.append(opt(SIN_CAT_FILTER, `⚠️ Sin categoría (${sinCat})`));
    }

    const usadas = new Map();
    for (const p of state.productos) {
      for (const c of [p.categoria_1, p.categoria_2]) {
        const s = String(c || '').trim();
        if (s && !usadas.has(normalizar(s))) usadas.set(normalizar(s), s);
      }
    }
    for (const cat of [...usadas.values()].sort((a, b) => a.localeCompare(b, 'es'))) {
      const cnt = state.productos.filter(p =>
        normalizar(p.categoria_1) === normalizar(cat) || normalizar(p.categoria_2) === normalizar(cat)
      ).length;
      sel.append(opt(cat, `${cat} (${cnt})`));
    }
  }

  function renderCatalogo() {
    const cont = $('listaProductos');
    cont.replaceChildren();
    const q = normalizar(state.busqueda);

    const filtrados = state.productos.filter(p => {
      if (state.filtroCategoria === PROMO_FILTER) {
        if (!(p.promocion && Number(p.precio_descuento) > 0)) return false;
      } else if (state.filtroCategoria === SIN_CAT_FILTER) {
        if (p.categoria_1) return false;
      } else if (state.filtroCategoria) {
        const fc = normalizar(state.filtroCategoria);
        if (normalizar(p.categoria_1) !== fc && normalizar(p.categoria_2) !== fc) return false;
      }
      if (q) {
        const texto = normalizar(`${p.nombre} ${p.codigo} ${p.categoria_1} ${p.categoria_2}`);
        if (!texto.includes(q)) return false;
      }
      return true;
    });

    if (!filtrados.length) {
      cont.innerHTML = `<div class="estado-vacio"><p>${q || state.filtroCategoria ? 'No encontramos prendas con ese filtro.' : 'Aún no hay productos. Tocá + para agregar el primero.'}</p></div>`;
      return;
    }

    const frag = document.createDocumentFragment();
    const agregarFila = (p) => {
      const fila = document.createElement('article');
      fila.className = 'fila-producto' + (p.activo ? '' : ' oculto-catalogo');

        if (state.modoSeleccion) {
          const cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.className = 'fila-check';
          cb.checked = state.seleccionados.has(p.id);
          cb.addEventListener('change', () => {
            if (cb.checked) state.seleccionados.add(p.id);
            else state.seleccionados.delete(p.id);
            $('textoSeleccion').textContent = `${state.seleccionados.size} seleccionado${state.seleccionados.size === 1 ? '' : 's'}`;
          });
          fila.append(cb);
        }

        const foto0 = p.fotos?.[0]?.url || '';
        if (foto0) {
          const img = document.createElement('img');
          img.className = 'fila-thumb';
          img.src = foto0;
          img.alt = p.nombre;
          img.loading = 'lazy';
          img.decoding = 'async';
          img.onerror = () => {
            const ph = document.createElement('div');
            ph.className = 'fila-thumb-vacio';
            ph.textContent = 'Sin foto';
            img.replaceWith(ph);
          };
          fila.append(img);
        } else {
          const ph = document.createElement('div');
          ph.className = 'fila-thumb-vacio';
          ph.textContent = 'Sin foto';
          fila.append(ph);
        }

        const cuerpo = document.createElement('div');
        cuerpo.className = 'fila-cuerpo';

        const arriba = document.createElement('div');
        arriba.className = 'fila-arriba';

        const textos = document.createElement('div');
        textos.className = 'fila-textos';
        const tit = document.createElement('h3');
        tit.className = 'fila-nombre';
        tit.textContent = p.nombre;
        textos.append(tit);
        if (p.codigo) {
          const cod = document.createElement('div');
          cod.className = 'fila-codigo';
          cod.textContent = p.codigo;
          textos.append(cod);
        }

        const precioCol = document.createElement('div');
        precioCol.className = 'fila-precio-col';
        if (p.promocion && Number(p.precio_descuento) > 0) {
          const spAnt = document.createElement('span');
          spAnt.className = 'fila-precio-tachado';
          spAnt.textContent = formatoPrecio(p.precio);
          const spOf = document.createElement('span');
          spOf.className = 'fila-precio-oferta';
          spOf.textContent = formatoPrecio(p.precio_descuento);
          precioCol.append(spAnt, spOf);
        } else {
          const sp = document.createElement('span');
          sp.className = 'fila-precio';
          sp.textContent = formatoPrecio(p.precio);
          precioCol.append(sp);
        }
        arriba.append(textos, precioCol);

        const abajo = document.createElement('div');
        abajo.className = 'fila-abajo';

        const tags = document.createElement('div');
        tags.className = 'fila-tags';
        if (!p.activo) {
          const t = document.createElement('span');
          t.className = 'tag-oculto';
          t.textContent = 'Oculto';
          tags.append(t);
        }
        if (p.categoria_2) {
          const t2 = document.createElement('span');
          t2.className = 'tag-cat2';
          t2.textContent = `+ ${p.categoria_2}`;
          tags.append(t2);
        }

        const acciones = document.createElement('div');
        acciones.className = 'fila-acciones';

        const btnOjo = document.createElement('button');
        btnOjo.type = 'button';
        btnOjo.className = 'btn-accion-silueta ' + (p.activo ? 'ojo-visible' : 'ojo-oculto');
        btnOjo.innerHTML = p.activo ? SVG_OJO_ABIERTO : SVG_OJO_TACHADO;
        btnOjo.title = p.activo ? 'Visible en catálogo' : 'Oculto en catálogo';
        btnOjo.addEventListener('click', e => { e.stopPropagation(); toggleVisibilidad(p); });

        const btnBorrar = document.createElement('button');
        btnBorrar.type = 'button';
        btnBorrar.className = 'btn-accion-silueta btn-borrar';
        btnBorrar.innerHTML = SVG_BASURA;
        btnBorrar.title = 'Enviar a papelera (7 días)';
        btnBorrar.addEventListener('click', e => { e.stopPropagation(); enviarAPapelera(p, btnBorrar); });

        const btnEditar = document.createElement('button');
        btnEditar.type = 'button';
        btnEditar.className = 'btn-accion-silueta';
        btnEditar.innerHTML = SVG_LAPIZ;
        btnEditar.title = 'Editar producto';
        btnEditar.addEventListener('click', e => { e.stopPropagation(); abrirModalProducto(p); });

        acciones.append(btnOjo, btnBorrar, btnEditar);
        abajo.append(tags, acciones);
        cuerpo.append(arriba, abajo);
        fila.append(cuerpo);
        fila.addEventListener('click', () => {
          if (state.modoSeleccion) {
            const cb = fila.querySelector('.fila-check');
            if (cb) { cb.checked = !cb.checked; cb.dispatchEvent(new Event('change')); }
          } else {
            abrirModalProducto(p);
          }
        });
      frag.append(fila);
    };

    if (!state.filtroCategoria) {
      // En "Todas las categorías": orden inverso a la BD SQL (más recientes primero, sin agrupar por categoría)
      for (const p of filtrados) agregarFila(p);
    } else {
      const grupos = new Map();
      for (const p of filtrados) {
        const g = p.categoria_1 || '⚠️ Sin categoría';
        if (!grupos.has(g)) grupos.set(g, []);
        grupos.get(g).push(p);
      }
      const nombresGrupos = [...grupos.keys()].sort((a, b) => a.localeCompare(b, 'es'));
      for (const nombreGrupo of nombresGrupos) {
        const h = document.createElement('div');
        h.className = 'grupo-header';
        h.textContent = nombreGrupo;
        frag.append(h);
        for (const p of grupos.get(nombreGrupo)) agregarFila(p);
      }
    }
    cont.append(frag);
  }

  async function toggleVisibilidad(p) {
    const nuevo = !p.activo;
    p.activo = nuevo;
    renderCatalogo();
    try {
      await api(`/api/admin/products/${encodeURIComponent(p.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ activo: nuevo })
      });
      toast(nuevo ? 'Prenda visible en catálogo' : 'Prenda ocultada del catálogo');
    } catch (error) {
      p.activo = !nuevo;
      renderCatalogo();
      toast(error.message);
    }
  }

  async function enviarAPapelera(p, btnEl = null) {
    if (btnEl) btnEl.disabled = true;
    const idxPrev = state.productos.findIndex(x => x.id === p.id);
    if (idxPrev < 0) return;
    const eliminado = state.productos.splice(idxPrev, 1)[0];
    const copiaPapelera = { ...eliminado, deleted_at: new Date().toISOString().replace('T', ' ').slice(0, 19) };
    state.papelera.unshift(copiaPapelera);
    actualizarUIDrawer();
    renderSelectCategorias();
    renderCatalogo();
    renderPapelera();
    try {
      await api(`/api/admin/products/${encodeURIComponent(p.id)}`, { method: 'DELETE' });
      state.storageCache.delete(state.cliente.slug);
      toast('Movido a Papelera (se borra en 7 días)');
    } catch (error) {
      // Revertir en caso de error
      state.papelera = state.papelera.filter(x => x.id !== p.id);
      state.productos.splice(idxPrev, 0, eliminado);
      actualizarUIDrawer();
      renderSelectCategorias();
      renderCatalogo();
      renderPapelera();
      toast(error.message);
    }
  }

  function salirModoSeleccion() {
    state.modoSeleccion = false;
    state.seleccionados.clear();
    $('barraSeleccion').classList.add('oculto');
    $('btnToggleSeleccion').classList.remove('activo');
    renderCatalogo();
  }

  // --- Papelera (productos + fotos eliminadas, 7 días) ---
  function renderPapelera() {
    const cont = $('listaPapelera');
    cont.replaceChildren();
    if (!state.papelera.length && !state.papeleraFotos.length) {
      cont.innerHTML = '<div class="estado-vacio"><p>La papelera está vacía.</p></div>';
      return;
    }

    if (state.papelera.length) {
      const h = document.createElement('h4');
      h.className = 'papelera-subtitulo';
      h.textContent = `Productos eliminados (${state.papelera.length})`;
      cont.append(h);

      for (const p of state.papelera) {
        const card = document.createElement('div');
        card.className = 'card-papelera';
        const foto0 = p.fotos?.[0]?.url || '';
        if (foto0) {
          const img = document.createElement('img');
          img.className = 'fila-thumb';
          img.src = foto0;
          img.alt = p.nombre;
          card.append(img);
        }
        const info = document.createElement('div');
        info.className = 'fila-textos';
        const diasPasados = p.deleted_at
          ? Math.floor((Date.now() - new Date(p.deleted_at.replace(' ', 'T') + 'Z').getTime()) / 86400000)
          : 0;
        const restantes = Math.max(1, 7 - diasPasados);
        const hNom = document.createElement('h3');
        hNom.className = 'fila-nombre';
        hNom.textContent = p.nombre;
        const sub = document.createElement('div');
        sub.className = 'fila-codigo';
        sub.textContent = `Quedan ~${restantes} día${restantes === 1 ? '' : 's'}`;
        info.append(hNom, sub);

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn-primario btn-compacto';
        btn.textContent = 'Restaurar';
        btn.addEventListener('click', async () => {
          btn.disabled = true;
          btn.textContent = 'Restaurando…';
          try {
            await api(`/api/admin/products/${encodeURIComponent(p.id)}/restore`, { method: 'POST' });
            state.storageCache.delete(state.cliente.slug);
            toast('Producto restaurado al catálogo');
            await cargarBootstrap();
          } catch (err) {
            toast(err.message);
            btn.disabled = false;
            btn.textContent = 'Restaurar';
          }
        });

        card.append(info, btn);
        cont.append(card);
      }
    }

    if (state.papeleraFotos.length) {
      const h = document.createElement('h4');
      h.className = 'papelera-subtitulo';
      h.textContent = `Fotos eliminadas (${state.papeleraFotos.length})`;
      cont.append(h);

      for (const f of state.papeleraFotos) {
        const card = document.createElement('div');
        card.className = 'card-papelera';
        const img = document.createElement('img');
        img.className = 'fila-thumb';
        img.src = f.url;
        img.alt = f.producto_nombre;
        card.append(img);

        const info = document.createElement('div');
        info.className = 'fila-textos';
        const diasPasados = f.deleted_at
          ? Math.floor((Date.now() - new Date(f.deleted_at.replace(' ', 'T') + 'Z').getTime()) / 86400000)
          : 0;
        const restantes = Math.max(1, 7 - diasPasados);
        const codTxt = f.producto_codigo ? ` (#${f.producto_codigo})` : '';
        const hNom = document.createElement('h3');
        hNom.className = 'fila-nombre';
        hNom.textContent = `${f.producto_nombre}${codTxt}`;
        const sub = document.createElement('div');
        sub.className = 'fila-codigo';
        sub.textContent = `Foto eliminada · quedan ~${restantes} día${restantes === 1 ? '' : 's'}`;
        info.append(hNom, sub);

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn-primario btn-compacto';
        btn.textContent = 'Restaurar';
        btn.addEventListener('click', async () => {
          btn.disabled = true;
          btn.textContent = 'Restaurando…';
          try {
            await api(`/api/admin/trash-photos/${encodeURIComponent(f.id)}/restore`, { method: 'POST' });
            state.storageCache.delete(state.cliente.slug);
            toast('Foto restaurada a la prenda');
            await cargarBootstrap();
          } catch (err) {
            toast(err.message);
            btn.disabled = false;
            btn.textContent = 'Restaurar';
          }
        });

        card.append(info, btn);
        cont.append(card);
      }
    }
  }

  // --- Modal Producto (1 solo listado de categorías: mínimo 1, máximo 2, sin crear nuevas) ---
  function renderGridFotos() {
    const grid = $('gridFotos');
    grid.replaceChildren();
    for (let i = 0; i < 3; i++) {
      const item = state.fotosForm[i];
      const slot = document.createElement('div');
      slot.className = 'slot-foto' + (item?.url ? ' con-foto' : '') + (item?.subiendo ? ' subiendo' : '');

      if (item?.url) {
        const img = document.createElement('img');
        img.src = item.url;
        img.alt = `Foto ${i + 1}`;
        slot.append(img);
        if (item.sizeLabel) {
          const b = document.createElement('span');
          b.className = 'slot-foto-badge';
          b.textContent = item.sizeLabel;
          slot.append(b);
        }
        const quitar = document.createElement('button');
        quitar.type = 'button';
        quitar.className = 'slot-foto-quitar';
        quitar.textContent = '×';
        quitar.addEventListener('click', e => {
          e.stopPropagation();
          state.fotosForm[i] = null;
          renderGridFotos();
        });
        slot.append(quitar);
      } else {
        slot.innerHTML = `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg><span>Foto ${i + 1}</span>`;
      }

      slot.addEventListener('click', () => {
        if (item?.subiendo) return;
        state.slotActivo = i;
        const inp = i === 0 ? $('inputFotoMultiple') : $('inputFotoArchivo');
        inp.value = '';
        inp.click();
      });
      grid.append(slot);
    }
  }

  function renderPickerCategoriasUnico() {
    const picker = $('pickerCategorias');
    picker.replaceChildren();
    const mapa = new Map();
    for (const c of categoriasOficiales()) mapa.set(normalizar(c), c);
    for (const c of state.catsSeleccionadas) {
      if (c && !mapa.has(normalizar(c))) mapa.set(normalizar(c), c);
    }
    const lista = [...mapa.values()].sort((a, b) => a.localeCompare(b, 'es'));

    for (const cat of lista) {
      const idx = state.catsSeleccionadas.findIndex(x => normalizar(x) === normalizar(cat));
      const seleccionada = idx >= 0;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cat-pill' + (seleccionada ? ' seleccionada' : '');
      btn.textContent = cat;
      btn.addEventListener('click', () => {
        if (seleccionada) {
          state.catsSeleccionadas.splice(idx, 1);
        } else {
          if (state.catsSeleccionadas.length >= 2) {
            toast('Máximo 2 categorías por prenda');
            return;
          }
          state.catsSeleccionadas.push(cat);
        }
        renderPickerCategoriasUnico();
      });
      picker.append(btn);
    }
  }

  function abrirModalProducto(p) {
    state.modalProdSeq++;
    state.editando = p || null;
    state.catsSeleccionadas = [p?.categoria_1, p?.categoria_2].filter(Boolean);
    $('modalTitulo').textContent = p ? 'Editar producto' : 'Nuevo producto';
    $('prodId').value = p?.id || '';
    $('prodNombre').value = p?.nombre || '';
    $('prodCodigo').value = p?.codigo || '';
    $('prodPrecio').value = p?.precio != null ? p.precio : '';
    $('prodPromocion').checked = Boolean(p?.promocion);
    $('prodDescuento').value = p?.precio_descuento != null ? p.precio_descuento : '';
    $('campoDescuento').classList.toggle('oculto', !$('prodPromocion').checked);

    $('prodTallas').value = p?.tallas || '';
    $('prodColores').value = p?.colores || '';
    $('prodDescripcion').value = p?.descripcion || '';
    $('detallesOpcionales').open = Boolean(p?.tallas || p?.colores || p?.descripcion);

    const fotos = Array.isArray(p?.fotos) ? p.fotos : [];
    state.fotosForm = [0, 1, 2].map(i => fotos[i]
      ? { key: fotos[i].key, url: fotos[i].url, sizeLabel: '', subiendo: false } : null);

    $('formError').classList.add('oculto');
    renderGridFotos();
    renderPickerCategoriasUnico();
    $('modalProducto').classList.remove('oculto');
    document.body.style.overflow = 'hidden';
  }

  function cerrarModalProducto() {
    state.modalProdSeq++;
    $('modalProducto').classList.add('oculto');
    document.body.style.overflow = '';
  }

  async function subirUnaFotoASlot(file, idx, seq = state.modalProdSeq) {
    const anterior = state.fotosForm[idx];
    const preview = URL.createObjectURL(file);
    state.fotosForm[idx] = { url: preview, key: '', sizeLabel: '…', subiendo: true };
    renderGridFotos();

    try {
      const jpg = await prepararJpgAltaCalidad(file);
      if (seq !== state.modalProdSeq) return 0;
      const kb = Math.max(1, Math.round(jpg.size / 1024));
      const res = await subirImagenR2(jpg, 'product');
      if (seq !== state.modalProdSeq) return 0;
      state.fotosForm[idx] = { key: res.key, url: res.url, sizeLabel: `${kb} KB`, subiendo: false };
      return kb;
    } catch (err) {
      if (seq === state.modalProdSeq) {
        state.fotosForm[idx] = anterior || null;
        toast(err.message || `Error subiendo foto ${idx + 1}.`);
      }
      return 0;
    } finally {
      URL.revokeObjectURL(preview);
      if (seq === state.modalProdSeq) renderGridFotos();
    }
  }

  async function manejarFotoProducto(event) {
    const lista = Array.from(event.target.files || []);
    if (!lista.length) return;
    const inicio = state.slotActivo;
    const seq = state.modalProdSeq;

    if (inicio === 0 && lista.length > 1) {
      const seleccion = lista.slice(0, 3);
      if (lista.length > 3) toast('Se tomaron las primeras 3 fotos');
      const resultados = await Promise.all(seleccion.map((f, idx) => subirUnaFotoASlot(f, idx, seq)));
      const ok = resultados.filter(Boolean).length;
      if (ok && seq === state.modalProdSeq) toast(`${ok} fotos subidas en orden`);
      return;
    }

    const kb = await subirUnaFotoASlot(lista[0], inicio, seq);
    if (kb && seq === state.modalProdSeq) toast(`Foto ${inicio + 1} subida (${kb} KB JPG)`);
  }

  async function guardarProducto(event) {
    event.preventDefault();
    if (state.guardando) return;
    const errEl = $('formError');
    errEl.classList.add('oculto');

    if (state.fotosForm.some(f => f?.subiendo)) {
      errEl.textContent = 'Esperá a que termine de subir la foto.';
      errEl.classList.remove('oculto');
      return;
    }
    const nombre = $('prodNombre').value.trim();
    const codigo = $('prodCodigo').value.trim();
    const precioRaw = $('prodPrecio').value.trim();
    if (!nombre) {
      errEl.textContent = 'Escribí el nombre del producto.';
      errEl.classList.remove('oculto');
      $('prodNombre').focus();
      return;
    }
    if (!codigo) {
      errEl.textContent = 'Escribí el código del producto.';
      errEl.classList.remove('oculto');
      $('prodCodigo').focus();
      return;
    }
    if (!(Number(precioRaw) > 0)) {
      errEl.textContent = 'Ingresá un precio válido.';
      errEl.classList.remove('oculto');
      $('prodPrecio').focus();
      return;
    }
    if (state.catsSeleccionadas.length < 1) {
      errEl.textContent = 'Debés elegir al menos 1 categoría antes de guardar.';
      errEl.classList.remove('oculto');
      return;
    }

    const promocion = $('prodPromocion').checked;
    const descuentoRaw = $('prodDescuento').value.trim();
    if (promocion && !(Number(descuentoRaw) > 0)) {
      errEl.textContent = 'Ingresá el precio con descuento para poder guardar.';
      errEl.classList.remove('oculto');
      $('prodDescuento').focus();
      return;
    }
    if (promocion && Number(descuentoRaw) >= Number(precioRaw)) {
      errEl.textContent = 'El precio con descuento debe ser menor al precio normal.';
      errEl.classList.remove('oculto');
      $('prodDescuento').focus();
      return;
    }

    const payload = {
      slug: state.cliente.slug,
      nombre,
      codigo,
      categoria_1: state.catsSeleccionadas[0] || '',
      categoria_2: state.catsSeleccionadas[1] || '',
      precio: precioRaw,
      promocion,
      precio_descuento: promocion ? descuentoRaw : '',
      tallas: $('prodTallas').value.trim(),
      colores: $('prodColores').value.trim(),
      descripcion: $('prodDescripcion').value.trim(),
      fotos: state.fotosForm.filter(Boolean).map(f => f.key)
    };

    state.guardando = true;
    const btn = $('btnGuardarProducto');
    btn.disabled = true;
    btn.textContent = 'Guardando…';
    try {
      if (state.editando?.id) {
        await api(`/api/admin/products/${encodeURIComponent(state.editando.id)}`, {
          method: 'PATCH',
          body: JSON.stringify(payload)
        });
      } else {
        await api('/api/admin/products', {
          method: 'POST',
          body: JSON.stringify(payload)
        });
      }
      state.storageCache.delete(state.cliente.slug);
      cerrarModalProducto();
      toast(state.editando ? 'Producto actualizado' : 'Producto agregado');
      await cargarBootstrap();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('oculto');
    } finally {
      state.guardando = false;
      btn.disabled = false;
      btn.textContent = 'Guardar';
    }
  }

  // --- Configuración de Tienda ---
  function abrirModalRenombrarCat(cat) {
    $('renombrarCatOrigen').value = cat;
    $('renombrarCatDestino').value = cat;
    $('textoRenombrarCat').textContent = `Renombrá "${cat}". Todos los productos que la tengan se actualizarán automáticamente.`;
    $('renombrarCatError').classList.add('oculto');
    $('modalRenombrarCat').classList.remove('oculto');
    setTimeout(() => $('renombrarCatDestino').focus(), 40);
  }

  function cargarFormConfig() {
    const c = state.cliente;
    if (!c) return;
    const esSuper = state.user?.role === 'superadmin';
    $('cfgWhatsapp').value = formatoTelefono(c.whatsapp);
    const hex = /^#[a-f\d]{6}$/i.test(c.color_hex) ? c.color_hex : '#77b6d4';
    $('cfgColorPicker').value = hex;
    $('cfgColorHex').value = hex;

    $('boxAssetFavicon').classList.toggle('oculto', !esSuper);
    $('boxAssetSplash').classList.toggle('oculto', !esSuper);
    $('gridMarcaAssets').classList.toggle('solo-logo', !esSuper);
    $('btnRestablecerLogo').classList.toggle('oculto', !c.can_restore_logo);

    const setPrev = (imgId, phId, url) => {
      if (url) { $(imgId).src = url; $(imgId).classList.remove('oculto'); $(phId).classList.add('oculto'); }
      else { $(imgId).classList.add('oculto'); $(phId).classList.remove('oculto'); }
    };
    setPrev('prevLogo', 'phLogo', c.logo_url);
    setPrev('prevFavicon', 'phFavicon', c.favicon_url);
    setPrev('prevSplash', 'phSplash', c.splash_url);

    const contCats = $('listaCategoriasConfig');
    if (contCats) {
      contCats.replaceChildren();
      const cats = Array.isArray(c.categorias_sugeridas) ? c.categorias_sugeridas : [];
      if (!cats.length) {
        contCats.innerHTML = '<p class="texto-suave" style="margin:0;font-size:13px">Aún no hay categorías configuradas.</p>';
      } else {
        for (const cat of cats) {
          const row = document.createElement('div');
          row.className = 'cat-config-row';
          const lbl = document.createElement('span');
          lbl.textContent = cat;
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'btn-renombrar-cat';
          btn.textContent = 'Renombrar';
          btn.addEventListener('click', () => abrirModalRenombrarCat(cat));
          row.append(lbl, btn);
          contCats.append(row);
        }
      }
    }
  }

  // --- Recorte circular de logo estilo Instagram ---
  const cropState = {
    file: null,
    img: null,
    url: '',
    scale: 1,
    baseScale: 1,
    offsetX: 0,
    offsetY: 0,
    dragging: false,
    startX: 0,
    startY: 0
  };

  function cerrarCropLogo() {
    $('modalCropLogo').classList.add('oculto');
    document.body.style.overflow = '';
    if (cropState.url) { URL.revokeObjectURL(cropState.url); cropState.url = ''; }
    cropState.file = null;
    cropState.img = null;
    cropState.dragging = false;
  }

  function limitarOffsetCrop() {
    if (!cropState.img) return;
    const W = $('cropCanvas').width;
    const r = W * 0.44;
    const s = cropState.baseScale * cropState.scale;
    const dw = cropState.img.naturalWidth * s;
    const dh = cropState.img.naturalHeight * s;
    const maxX = Math.max(r * 0.65, dw / 2);
    const maxY = Math.max(r * 0.65, dh / 2);
    cropState.offsetX = Math.max(-maxX, Math.min(maxX, cropState.offsetX));
    cropState.offsetY = Math.max(-maxY, Math.min(maxY, cropState.offsetY));
  }

  function dibujarCropCanvas() {
    limitarOffsetCrop();
    const canvas = $('cropCanvas');
    const ctx = canvas.getContext('2d');
    const W = canvas.width;
    const H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);

    if (cropState.img) {
      const s = cropState.baseScale * cropState.scale;
      const dw = cropState.img.naturalWidth * s;
      const dh = cropState.img.naturalHeight * s;
      const dx = (W - dw) / 2 + cropState.offsetX;
      const dy = (H - dh) / 2 + cropState.offsetY;
      ctx.drawImage(cropState.img, dx, dy, dw, dh);
    }

    // Máscara oscura exterior dejando el círculo brillante al centro (estilo Instagram)
    const r = W * 0.44;
    ctx.save();
    ctx.fillStyle = 'rgba(16, 24, 40, 0.58)';
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    ctx.arc(W / 2, H / 2, r, 0, Math.PI * 2, true);
    ctx.fill('evenodd');

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(W / 2, H / 2, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  function abrirCropLogo(file) {
    cerrarCropLogo();
    cropState.file = file;
    cropState.url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      cropState.img = img;
      const W = $('cropCanvas').width;
      const r = W * 0.44;
      const minSide = Math.min(img.naturalWidth, img.naturalHeight) || 1;
      cropState.baseScale = (r * 2) / minSide;
      cropState.scale = 1;
      cropState.offsetX = 0;
      cropState.offsetY = 0;
      $('cropZoom').value = '1';
      $('modalCropLogo').classList.remove('oculto');
      document.body.style.overflow = 'hidden';
      dibujarCropCanvas();
    };
    img.onerror = () => {
      cerrarCropLogo();
      toast('No se pudo leer esa imagen.');
    };
    img.src = cropState.url;
  }

  function exportarLogoCircularBlob() {
    return new Promise((resolve, reject) => {
      if (!cropState.img) return reject(new Error('Sin imagen'));
      limitarOffsetCrop();
      const OUT = 512;
      const W = $('cropCanvas').width;
      const rPreview = W * 0.44;
      const ratio = OUT / (rPreview * 2);

      const off = document.createElement('canvas');
      off.width = OUT;
      off.height = OUT;
      const ctx = off.getContext('2d');
      ctx.save();
      ctx.beginPath();
      ctx.arc(OUT / 2, OUT / 2, OUT / 2, 0, Math.PI * 2);
      ctx.closePath();
      ctx.clip();

      const s = cropState.baseScale * cropState.scale * ratio;
      const dw = cropState.img.naturalWidth * s;
      const dh = cropState.img.naturalHeight * s;
      const dx = (OUT - dw) / 2 + cropState.offsetX * ratio;
      const dy = (OUT - dh) / 2 + cropState.offsetY * ratio;
      ctx.drawImage(cropState.img, dx, dy, dw, dh);
      ctx.restore();

      off.toBlob(blob => {
        if (!blob) return reject(new Error('No se pudo recortar el logo.'));
        resolve(new File([blob], 'logo.png', { type: 'image/png' }));
      }, 'image/png');
    });
  }

  async function subirLogoFinal(fileToUpload, esCircular) {
    const btnC = $('btnConfirmarCropCircular');
    const btnN = $('btnLogoNoCircular');
    btnC.disabled = true;
    btnN.disabled = true;
    toast('Subiendo logo…');
    try {
      const listo = esCircular ? fileToUpload : await prepararLogoOriginalCompatible(fileToUpload);
      const res = await subirImagenR2(listo, 'logo');
      const upd = await api('/api/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          slug: state.cliente.slug,
          logo_key: res.key,
          logo_circular: Boolean(esCircular)
        })
      });
      state.cliente = upd.cliente;
      aplicarBrandingApp(state.cliente);
      cargarFormConfig();
      cerrarCropLogo();
      toast('Logo actualizado');
    } catch (err) {
      toast(err.message);
    } finally {
      btnC.disabled = false;
      btnN.disabled = false;
    }
  }

  async function manejarAssetMarca(event) {
    const file = event.target.files?.[0];
    if (!file || !state.assetKindActivo) return;
    const kind = state.assetKindActivo;
    if (kind === 'logo') {
      abrirCropLogo(file);
      return;
    }
    toast(`Subiendo ${kind}…`);
    try {
      const listo = await prepararLogoOriginalCompatible(file, 1024);
      const res = await subirImagenR2(listo, kind);
      const patch = { slug: state.cliente.slug };
      patch[`${kind}_key`] = res.key;
      const upd = await api('/api/admin/settings', { method: 'PATCH', body: JSON.stringify(patch) });
      state.cliente = upd.cliente;
      aplicarBrandingApp(state.cliente);
      cargarFormConfig();
      toast('Imagen de marca actualizada');
    } catch (err) { toast(err.message); }
  }

  // --- Super Admin ---
  async function descargarBackup(slug = '') {
    try {
      const q = slug ? `?slug=${encodeURIComponent(slug)}` : '';
      const resp = await fetch(`${API_BASE}/api/super/backup${q}`, {
        headers: { Authorization: `Bearer ${state.token}` }
      });
      if (!resp.ok) throw new Error('No se pudo descargar el respaldo.');
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const dia = new Date().toISOString().slice(0, 10);
      a.download = slug ? `revista-${slug}-${dia}.json` : `revista-respaldo-global-${dia}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      toast('Base de datos descargada');
    } catch (err) { toast(err.message); }
  }

  async function cargarTiendasSuper() {
    const cont = $('listaTiendasSuper');
    cont.innerHTML = '<div class="estado-vacio"><div class="spinner" style="margin:0 auto"></div></div>';
    try {
      const data = await api('/api/super/clients');
      state.tiendasSuper = data.tiendas || [];
      state.tiendas = state.tiendasSuper.map(x => ({ id: x.id, slug: x.slug, nombre: x.nombre, activo: Boolean(x.activo) }));
      if (state.cliente?.slug) actualizarUIDrawer();
      cont.replaceChildren();
      for (const t of state.tiendasSuper) {
        const card = document.createElement('div');
        card.className = 'card-tienda-super';
        const passReal = t.acceso?.password || '—';
        const wppLogin = formatoTelefono(t.acceso?.whatsapp || t.whatsapp);
        const colorSeguro = /^#[a-f\d]{3}(?:[a-f\d]{3})?$/i.test(t.color_hex || '') ? t.color_hex : '#77b6d4';

        const nDisp = Number(t.dispositivos_activos || 0);
        const dispTxt = nDisp === 1 ? 'en 1 dispositivo' : `en ${nDisp} dispositivos`;
        card.innerHTML = `
          <div class="tienda-super-top">
            <div>
              <strong>${escHtml(t.nombre)}</strong>
              <span class="etiqueta-suave">/${escHtml(t.slug)} · ${t.activo ? 'Activa' : 'Pausada'}</span>
            </div>
            <span style="width:22px;height:22px;border-radius:50%;background:${colorSeguro};border:1px solid #ddd"></span>
          </div>
          <div class="tienda-super-meta">
            <span>📦 ${Number(t.total_productos || 0)} productos</span>
            <span>🖼️ ${Number(t.total_fotos ?? 0)} fotos</span>
            <span>💾 ${Number(t.peso_mb ?? 0)} MB</span>
            <span>👁 ${Number(t.visitas_totales ?? t.visitas_mes ?? 0)} visitas totales</span>
            <span>📱 ${escHtml(dispTxt)}</span>
          </div>
          <div class="tienda-credenciales">
            <div class="cred-fila"><span>WhatsApp login:</span><span class="cred-valor">${escHtml(wppLogin)}</span></div>
            <div class="cred-fila"><span>Contraseña:</span><span class="cred-valor">${escHtml(passReal)}</span></div>
          </div>
        `;

        const btns = document.createElement('div');
        btns.className = 'tienda-super-btns';

        const bGestionar = document.createElement('button');
        bGestionar.type = 'button';
        bGestionar.className = 'btn-primario btn-compacto';
        bGestionar.textContent = 'Gestionar';
        bGestionar.addEventListener('click', async () => {
          await cargarBootstrap(t.slug);
          cambiarSeccion('catalogo');
        });

        const bEditar = document.createElement('button');
        bEditar.type = 'button';
        bEditar.className = 'btn-secundario btn-compacto';
        bEditar.textContent = 'Editar / Categorías';
        bEditar.addEventListener('click', () => abrirModalTienda(t));

        const bBackup = document.createElement('button');
        bBackup.type = 'button';
        bBackup.className = 'btn-secundario btn-compacto';
        bBackup.textContent = 'Descargar BD (.json)';
        bBackup.addEventListener('click', () => descargarBackup(t.slug));

        const bCerrarSes = document.createElement('button');
        bCerrarSes.type = 'button';
        bCerrarSes.className = 'btn-peligro-suave btn-compacto';
        bCerrarSes.textContent = 'Cerrar todas las sesiones';
        bCerrarSes.addEventListener('click', () => {
          $('sesionesTiendaId').value = t.id;
          $('textoCerrarSesiones').textContent = `Para desconectar todos los dispositivos de "${t.nombre}" por seguridad, ingresá una nueva contraseña.`;
          $('sesionesNuevaPass').value = '';
          $('sesionesError').classList.add('oculto');
          $('modalCerrarSesiones').classList.remove('oculto');
        });

        btns.append(bGestionar, bEditar, bBackup, bCerrarSes);
        card.append(btns);
        cont.append(card);
      }
    } catch (err) {
      const pErr = document.createElement('p');
      pErr.className = 'alerta-error';
      pErr.textContent = err.message || 'No se pudieron cargar las tiendas.';
      cont.replaceChildren(pErr);
    }
  }

  function renderSuperCatsChips() {
    const cont = $('superCatsChips');
    cont.replaceChildren();
    for (let i = 0; i < state.superModalCats.length; i++) {
      const cat = state.superModalCats[i];
      const chip = document.createElement('span');
      chip.className = 'super-cat-chip';
      chip.append(document.createTextNode(cat));
      const x = document.createElement('button');
      x.type = 'button';
      x.textContent = '×';
      x.title = 'Quitar categoría';
      x.addEventListener('click', () => {
        state.superModalCats.splice(i, 1);
        renderSuperCatsChips();
      });
      chip.append(x);
      cont.append(chip);
    }
  }

  function abrirModalTienda(t) {
    $('tituloModalTienda').textContent = t ? `Editar ${t.nombre}` : 'Nueva tienda';
    $('tiendaId').value = t?.id || '';
    $('tiendaNombre').value = t?.nombre || '';
    $('tiendaSlug').value = t?.slug || '';
    $('campoTiendaSlug').classList.toggle('oculto', Boolean(t));
    $('tiendaWpp').value = formatoTelefono(t?.acceso?.whatsapp || t?.whatsapp || '');
    $('tiendaPass').value = t?.acceso?.password || '';
    $('tiendaColor').value = /^#[a-f\d]{6}$/i.test(t?.color_hex || '') ? t.color_hex : '#77b6d4';
    $('tiendaLimiteMb').value = t ? Number(t.limite_mb ?? 2048) : 2048;
    $('tiendaLimiteProds').value = t ? Number(t.limite_productos ?? 0) : 0;
    $('tiendaLimiteFotos').value = t ? Number(t.limite_fotos ?? 0) : 0;
    $('tiendaProtegerFotos').checked = Boolean(t?.proteger_fotos);
    $('tiendaActiva').checked = t ? Boolean(t.activo) : true;
    $('campoTiendaActiva').classList.toggle('oculto', !t);
    state.superModalCats = Array.isArray(t?.categorias_sugeridas) && t.categorias_sugeridas.length
      ? [...t.categorias_sugeridas] : ['General'];
    renderSuperCatsChips();
    $('inputSuperNuevaCat').value = '';
    $('tiendaError').classList.add('oculto');
    $('modalTienda').classList.remove('oculto');
  }

  // --- Drawer ---
  function abrirDrawer() {
    $('drawerOverlay').classList.remove('oculto');
    cargarResumenStorageDrawer();
  }
  function cerrarDrawer() { $('drawerOverlay').classList.add('oculto'); }

  function cerrarTodosModales() {
    cerrarModalProducto();
    cerrarCropLogo();
    ['modalTienda', 'modalCerrarSesiones', 'modalOlvide', 'modalInstalarPwa', 'modalRenombrarCat'].forEach(id => {
      $(id)?.classList.add('oculto');
    });
    document.body.style.overflow = '';
  }

  function cerrarSesion() {
    if (state.token) {
      fetch(`${API_BASE}/api/auth/logout`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${state.token}` }
      }).catch(() => {});
    }
    state.token = '';
    state.user = null;
    state.cliente = null;
    state.tiendas = [];
    state.visitas = { hoy: 0, mes: 0 };
    state.productos = [];
    state.papelera = [];
    state.papeleraFotos = [];
    state.tiendasSuper = [];
    state.storageCache.clear();
    state.editando = null;
    state.fotosForm = [null, null, null];
    state.catsSeleccionadas = [];
    state.modoSeleccion = false;
    state.seleccionados.clear();
    state.esperandoRedInit = false;
    try { localStorage.removeItem(SESSION_KEY); } catch {}
    cerrarTodosModales();
    cerrarDrawer();
    ['listaProductos', 'listaPapelera', 'listaTiendasSuper', 'listaCategoriasConfig', 'superCatsChips'].forEach(id => {
      $(id)?.replaceChildren();
    });
    $('barraSeleccion')?.classList.add('oculto');
    $('btnToggleSeleccion')?.classList.remove('activo');
    $('loginPassword').value = '';
    mostrarVista('vistaLogin');
  }

  $('btnCerrarModalSesiones').addEventListener('click', () => $('modalCerrarSesiones').classList.add('oculto'));
  $('formCerrarSesiones').addEventListener('submit', async e => {
    e.preventDefault();
    const errEl = $('sesionesError');
    errEl.classList.add('oculto');
    const id = $('sesionesTiendaId').value;
    const pass = $('sesionesNuevaPass').value.trim();
    if (pass.length < 4) {
      errEl.textContent = 'La nueva contraseña debe tener al menos 4 caracteres.';
      errEl.classList.remove('oculto');
      return;
    }
    const btn = $('btnConfirmarCerrarSesiones');
    btn.disabled = true;
    btn.textContent = 'Aplicando…';
    try {
      await api(`/api/super/clients/${encodeURIComponent(id)}/logout-all`, {
        method: 'POST',
        body: JSON.stringify({ password: pass })
      });
      $('modalCerrarSesiones').classList.add('oculto');
      toast('Contraseña cambiada y todas las sesiones cerradas');
      await cargarTiendasSuper();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('oculto');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Cambiar contraseña y cerrar sesiones';
    }
  });

  // Modal Renombrar Categoría (en cascada)
  $('btnCerrarRenombrarCat').addEventListener('click', () => $('modalRenombrarCat').classList.add('oculto'));
  $('formRenombrarCat').addEventListener('submit', async e => {
    e.preventDefault();
    const errEl = $('renombrarCatError');
    errEl.classList.add('oculto');
    const from = $('renombrarCatOrigen').value.trim();
    const to = $('renombrarCatDestino').value.trim();
    if (!to) {
      errEl.textContent = 'Escribí el nuevo nombre de la categoría.';
      errEl.classList.remove('oculto');
      $('renombrarCatDestino').focus();
      return;
    }
    if (to === from) {
      $('modalRenombrarCat').classList.add('oculto');
      return;
    }
    const btn = $('btnConfirmarRenombrarCat');
    btn.disabled = true;
    btn.textContent = 'Actualizando…';
    try {
      const res = await api('/api/admin/categories/rename', {
        method: 'POST',
        body: JSON.stringify({ slug: state.cliente.slug, from, to })
      });
      $('modalRenombrarCat').classList.add('oculto');
      toast(`Categoría renombrada (${res.actualizados || 0} productos actualizados)`);
      await cargarBootstrap();
      cargarFormConfig();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('oculto');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Guardar nuevo nombre';
    }
  });

  // --- Eventos ---
  $('btnToggleLoginPass').addEventListener('click', () => {
    const inp = $('loginPassword');
    inp.type = inp.type === 'password' ? 'text' : 'password';
  });

  $('formLogin').addEventListener('submit', async e => {
    e.preventDefault();
    const errEl = $('loginError');
    errEl.classList.add('oculto');
    const btn = $('btnLogin');
    btn.disabled = true;
    btn.textContent = 'Entrando…';
    try {
      const res = await api('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          whatsapp: $('loginWhatsapp').value.trim(),
          password: $('loginPassword').value
        })
      });
      state.token = res.token;
      try { localStorage.setItem(SESSION_KEY, res.token); } catch {}
      await cargarBootstrap(res.user.slug || state.slugRuta);
      mostrarVista('vistaApp');
      if (res.user.role === 'superadmin') cambiarSeccion('super');
      else cambiarSeccion('catalogo');
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('oculto');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Entrar';
    }
  });

  $('btnAbrirOlvide').addEventListener('click', () => {
    $('olvideWhatsapp').value = $('loginWhatsapp').value.trim();
    $('olvideNoEncontrado').classList.add('oculto');
    $('modalOlvide').classList.remove('oculto');
  });
  $('btnCerrarOlvide').addEventListener('click', () => $('modalOlvide').classList.add('oculto'));
  $('formOlvide').addEventListener('submit', async e => {
    e.preventDefault();
    const wpp = $('olvideWhatsapp').value.trim();
    if (!wpp) return;
    const btn = $('btnVerificarOlvide');
    btn.disabled = true;
    btn.textContent = 'Verificando…';
    try {
      const res = await api('/api/auth/check-whatsapp', {
        method: 'POST',
        body: JSON.stringify({ whatsapp: wpp })
      });
      const soporte = res.supportWhatsapp || '50581536640';
      if (res.exists) {
        const msg = encodeURIComponent(`Hola, olvidé mi contraseña, mi WhatsApp es ${formatoTelefono(res.whatsapp)} y mi negocio es ${res.negocio}`);
        window.open(`https://wa.me/${soporte}?text=${msg}`, '_blank', 'noopener,noreferrer');
        $('modalOlvide').classList.add('oculto');
      } else {
        $('btnContactanosWpp').href = `https://wa.me/${soporte}`;
        $('olvideNoEncontrado').classList.remove('oculto');
      }
    } catch (err) { toast(err.message); }
    finally { btn.disabled = false; btn.textContent = 'Continuar'; }
  });

  $('btnMenu').addEventListener('click', abrirDrawer);
  $('btnCerrarDrawer').addEventListener('click', cerrarDrawer);
  $('drawerOverlay').addEventListener('click', e => { if (e.target === $('drawerOverlay')) cerrarDrawer(); });
  $('btnCerrarSesion').addEventListener('click', cerrarSesion);

  // Cerrar modales al tocar el fondo oscuro o presionar Escape
  ['modalTienda', 'modalCerrarSesiones', 'modalOlvide', 'modalInstalarPwa', 'modalRenombrarCat'].forEach(id => {
    const el = $(id);
    el?.addEventListener('click', e => { if (e.target === el) el.classList.add('oculto'); });
  });
  $('modalCropLogo')?.addEventListener('click', e => { if (e.target === $('modalCropLogo')) cerrarCropLogo(); });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (!$('drawerOverlay').classList.contains('oculto')) { cerrarDrawer(); return; }
    if (!$('modalCropLogo').classList.contains('oculto')) { cerrarCropLogo(); return; }
    if (!$('modalProducto').classList.contains('oculto')) { cerrarModalProducto(); return; }
    ['modalRenombrarCat', 'modalTienda', 'modalCerrarSesiones', 'modalOlvide', 'modalInstalarPwa'].forEach(id => {
      $(id)?.classList.add('oculto');
    });
  });

  $('drawerSelectorTienda').addEventListener('change', async e => {
    await cargarBootstrap(e.target.value);
    cambiarSeccion('catalogo');
  });

  $('btnCopiarEnlaceDrawer').addEventListener('click', async () => {
    const url = `${location.origin}/${encodeURIComponent(state.cliente.slug)}`;
    try { await navigator.clipboard.writeText(url); toast('Enlace del catálogo copiado'); }
    catch { toast(url); }
  });

  document.querySelectorAll('.drawer-item').forEach(btn => {
    btn.addEventListener('click', () => {
      if (btn.dataset.seccion) cambiarSeccion(btn.dataset.seccion);
    });
  });

  $('selectFiltroCategoria').addEventListener('change', e => {
    state.filtroCategoria = e.target.value;
    renderCatalogo();
  });

  $('btnToggleBuscar').addEventListener('click', () => {
    const w = $('wrapBuscador');
    w.classList.toggle('oculto');
    $('btnToggleBuscar').classList.toggle('activo', !w.classList.contains('oculto'));
    if (!w.classList.contains('oculto')) $('inputBuscar').focus();
  });
  $('inputBuscar').addEventListener('input', e => {
    state.busqueda = e.target.value;
    $('btnLimpiarBuscar').classList.toggle('oculto', !state.busqueda);
    renderCatalogo();
  });
  $('btnLimpiarBuscar').addEventListener('click', () => {
    state.busqueda = '';
    $('inputBuscar').value = '';
    $('btnLimpiarBuscar').classList.add('oculto');
    renderCatalogo();
  });

  $('btnToggleSeleccion').addEventListener('click', () => {
    if (state.modoSeleccion) salirModoSeleccion();
    else {
      state.modoSeleccion = true;
      state.seleccionados.clear();
      $('textoSeleccion').textContent = '0 seleccionados';
      $('barraSeleccion').classList.remove('oculto');
      $('btnToggleSeleccion').classList.add('activo');
      renderCatalogo();
    }
  });
  $('btnCancelarSeleccion').addEventListener('click', salirModoSeleccion);
  $('btnBorrarSeleccion').addEventListener('click', async () => {
    const ids = [...state.seleccionados];
    if (!ids.length) return;
    if (!confirm(`¿Enviar ${ids.length} producto(s) a la Papelera (7 días)?`)) return;
    const btn = $('btnBorrarSeleccion');
    btn.disabled = true;
    btn.textContent = 'Enviando…';
    try {
      await Promise.all(ids.map(id => api(`/api/admin/products/${encodeURIComponent(id)}`, { method: 'DELETE' })));
      state.storageCache.delete(state.cliente.slug);
      salirModoSeleccion();
      toast(`${ids.length} producto(s) enviados a Papelera`);
      await cargarBootstrap();
    } catch (err) { toast(err.message); }
    finally {
      btn.disabled = false;
      btn.textContent = 'Enviar a papelera';
    }
  });

  $('btnRefrescar').addEventListener('click', () => {
    state.storageCache.clear();
    if (state.seccion === 'super') {
      cargarTiendasSuper().then(() => toast('Tiendas actualizadas'));
    } else {
      cargarBootstrap().then(() => toast('Catálogo actualizado')).catch(e => toast(e.message));
    }
  });

  $('btnNuevoProducto').addEventListener('click', () => abrirModalProducto(null));
  $('btnCerrarModalX').addEventListener('click', cerrarModalProducto);
  $('btnCancelarModal').addEventListener('click', cerrarModalProducto);
  $('inputFotoMultiple').addEventListener('change', manejarFotoProducto);
  $('inputFotoArchivo').addEventListener('change', manejarFotoProducto);
  $('formProducto').addEventListener('submit', guardarProducto);
  $('prodPromocion').addEventListener('change', e => {
    $('campoDescuento').classList.toggle('oculto', !e.target.checked);
    if (e.target.checked) $('prodDescuento').focus();
  });

  // Config
  $('cfgColorPicker').addEventListener('input', e => { $('cfgColorHex').value = e.target.value; });
  $('cfgColorHex').addEventListener('input', e => {
    if (/^#[a-f\d]{6}$/i.test(e.target.value)) $('cfgColorPicker').value = e.target.value;
  });
  document.querySelectorAll('.asset-box').forEach(box => {
    box.addEventListener('click', () => {
      state.assetKindActivo = box.dataset.kind;
      $('inputAssetArchivo').value = '';
      $('inputAssetArchivo').click();
    });
  });
  $('inputAssetArchivo').addEventListener('change', manejarAssetMarca);

  $('btnRestablecerLogo').addEventListener('click', async () => {
    const btn = $('btnRestablecerLogo');
    btn.disabled = true;
    try {
      const res = await api('/api/admin/logo/restore', {
        method: 'POST',
        body: JSON.stringify({ slug: state.cliente.slug })
      });
      state.cliente = res.cliente;
      aplicarBrandingApp(state.cliente);
      cargarFormConfig();
      toast('Logo anterior restablecido');
    } catch (err) { toast(err.message); }
    finally { btn.disabled = false; }
  });

  // Eventos del recortador circular de logo
  $('btnCerrarCropX').addEventListener('click', cerrarCropLogo);
  $('cropZoom').addEventListener('input', e => {
    cropState.scale = Number(e.target.value) || 1;
    dibujarCropCanvas();
  });
  const cropCanvasEl = $('cropCanvas');
  cropCanvasEl.addEventListener('pointerdown', e => {
    cropState.dragging = true;
    cropState.startX = e.clientX;
    cropState.startY = e.clientY;
    cropCanvasEl.setPointerCapture(e.pointerId);
  });
  cropCanvasEl.addEventListener('pointermove', e => {
    if (!cropState.dragging) return;
    const rect = cropCanvasEl.getBoundingClientRect();
    const factor = cropCanvasEl.width / (rect.width || 240);
    cropState.offsetX += (e.clientX - cropState.startX) * factor;
    cropState.offsetY += (e.clientY - cropState.startY) * factor;
    cropState.startX = e.clientX;
    cropState.startY = e.clientY;
    dibujarCropCanvas();
  });
  const finDragCrop = () => { cropState.dragging = false; };
  cropCanvasEl.addEventListener('pointerup', finDragCrop);
  cropCanvasEl.addEventListener('pointercancel', finDragCrop);

  $('btnConfirmarCropCircular').addEventListener('click', async () => {
    try {
      const fileRecortado = await exportarLogoCircularBlob();
      await subirLogoFinal(fileRecortado, true);
    } catch (err) { toast(err.message); }
  });
  $('btnLogoNoCircular').addEventListener('click', async () => {
    if (!cropState.file) return;
    await subirLogoFinal(cropState.file, false);
  });
  $('formConfig').addEventListener('submit', async e => {
    e.preventDefault();
    const btn = $('btnGuardarConfig');
    btn.disabled = true;
    btn.textContent = 'Guardando…';
    try {
      const upd = await api('/api/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          slug: state.cliente.slug,
          whatsapp: $('cfgWhatsapp').value.trim(),
          color_hex: $('cfgColorHex').value.trim()
        })
      });
      state.cliente = upd.cliente;
      aplicarBrandingApp(state.cliente);
      toast('Configuración guardada');
    } catch (err) { toast(err.message); }
    finally { btn.disabled = false; btn.textContent = 'Guardar configuración'; }
  });

  // Super Admin eventos
  $('btnNuevaTienda').addEventListener('click', () => abrirModalTienda(null));
  $('btnCerrarModalTienda').addEventListener('click', () => $('modalTienda').classList.add('oculto'));
  const agregarCatSuper = () => {
    const v = $('inputSuperNuevaCat').value.trim();
    if (!v) return;
    if (!state.superModalCats.some(c => normalizar(c) === normalizar(v))) {
      state.superModalCats.push(v);
      renderSuperCatsChips();
    }
    $('inputSuperNuevaCat').value = '';
  };
  $('btnSuperAddCat').addEventListener('click', agregarCatSuper);
  $('inputSuperNuevaCat').addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); agregarCatSuper(); }
  });

  $('formTienda').addEventListener('submit', async e => {
    e.preventDefault();
    const errEl = $('tiendaError');
    errEl.classList.add('oculto');
    const id = $('tiendaId').value;
    const btn = $('btnGuardarTienda');
    btn.disabled = true;
    btn.textContent = 'Guardando…';
    try {
      const limite_mb = Math.max(0, Number($('tiendaLimiteMb').value) || 0);
      const limite_productos = Math.max(0, Number($('tiendaLimiteProds').value) || 0);
      const limite_fotos = Math.max(0, Number($('tiendaLimiteFotos').value) || 0);
      const proteger_fotos = $('tiendaProtegerFotos').checked;

      if (id) {
        await api(`/api/super/clients/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          body: JSON.stringify({
            nombre: $('tiendaNombre').value.trim(),
            login_whatsapp: $('tiendaWpp').value.trim(),
            password: $('tiendaPass').value.trim(),
            color_hex: $('tiendaColor').value,
            categorias_sugeridas: state.superModalCats,
            limite_mb,
            limite_productos,
            limite_fotos,
            proteger_fotos,
            activo: $('tiendaActiva').checked
          })
        });
      } else {
        await api('/api/super/clients', {
          method: 'POST',
          body: JSON.stringify({
            nombre: $('tiendaNombre').value.trim(),
            slug: $('tiendaSlug').value.trim(),
            whatsapp: $('tiendaWpp').value.trim(),
            password: $('tiendaPass').value.trim(),
            color_hex: $('tiendaColor').value,
            categorias_sugeridas: state.superModalCats,
            limite_mb,
            limite_productos,
            limite_fotos,
            proteger_fotos
          })
        });
      }
      $('modalTienda').classList.add('oculto');
      toast(id ? 'Tienda actualizada' : 'Tienda creada');
      await cargarTiendasSuper();
      if (state.cliente?.id && id && state.cliente.id === id) {
        await cargarBootstrap(state.cliente.slug).catch(() => {});
      }
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('oculto');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Guardar tienda';
    }
  });

  $('btnDescargarRespaldo').addEventListener('click', () => descargarBackup(''));

  // --- Instalación inteligente de PWA (Windows / Android / Tablet 1 clic · iPhone / iPad guía 2 pasos) ---
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/admin/sw.js', { scope: '/admin/' }).catch(() => {});
  }
  let deferredInstallPrompt = null;
  const esStandalone = () =>
    window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  const ua = navigator.userAgent || '';
  const esIOS = /iPad|iPhone|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const esSafariIOS = esIOS && /Safari/i.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS|WhatsApp|FBAN|FBAV|Instagram/i.test(ua);
  const esMovilOTablet = esIOS || /Android|Tablet|Mobile/i.test(ua);

  function actualizarBotonesInstalar() {
    const mostrar = !esStandalone();
    $('btnInstalarLogin')?.classList.toggle('oculto', !mostrar);
    $('btnInstalarDrawer')?.classList.toggle('oculto', !mostrar);
  }

  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault();
    deferredInstallPrompt = e;
    actualizarBotonesInstalar();
  });
  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    actualizarBotonesInstalar();
    toast('App instalada en tu dispositivo');
  });

  async function manejarInstalarPwa() {
    if (deferredInstallPrompt) {
      try {
        deferredInstallPrompt.prompt();
        const choice = await deferredInstallPrompt.userChoice;
        if (choice?.outcome === 'accepted') deferredInstallPrompt = null;
        actualizarBotonesInstalar();
        return;
      } catch {}
    }

    const nombreApp = state.cliente?.nombre || $('loginTitulo')?.textContent || 'tu tienda';
    $('tituloInstalarPwa').textContent = `Instalar ${nombreApp}`;
    const cont = $('contenidoInstalarPwa');
    if (esIOS) {
      cont.innerHTML = `
        ${esSafariIOS ? '' : '<div class="aviso-safari">Primero abrí este enlace en <strong>Safari</strong> para poder instalar la app en tu iPhone o iPad.</div>'}
        <div class="paso-item"><span class="paso-num">1</span><span>Tocá el botón <strong>Compartir</strong> (el cuadrito con la flecha hacia arriba <strong>⬆️</strong>) en la barra de Safari.</span></div>
        <div class="paso-item"><span class="paso-num">2</span><span>Bajá un poco y tocá <strong>"Agregar a pantalla de inicio"</strong> → <strong>Agregar</strong>.</span></div>
      `;
    } else if (!esMovilOTablet) {
      cont.innerHTML = `
        <div class="paso-item"><span class="paso-num">1</span><span>Tocá el ícono de <strong>Instalar</strong> en la barra de direcciones arriba a la derecha (en Chrome o Edge).</span></div>
        <div class="paso-item"><span class="paso-num">2</span><span>O abrí el menú <strong>⋮</strong> → <strong>Guardar y compartir</strong> → <strong>Instalar página como aplicación</strong>.</span></div>
      `;
    } else {
      cont.innerHTML = `
        <div class="paso-item"><span class="paso-num">1</span><span>Tocá el menú <strong>⋮</strong> arriba a la derecha en Chrome.</span></div>
        <div class="paso-item"><span class="paso-num">2</span><span>Tocá <strong>"Instalar aplicación"</strong> o <strong>"Agregar a la pantalla principal"</strong>.</span></div>
      `;
    }
    $('modalInstalarPwa').classList.remove('oculto');
  }

  $('btnInstalarLogin')?.addEventListener('click', manejarInstalarPwa);
  $('btnInstalarDrawer')?.addEventListener('click', () => { cerrarDrawer(); manejarInstalarPwa(); });
  $('btnCerrarInstalarPwa')?.addEventListener('click', () => $('modalInstalarPwa').classList.add('oculto'));
  actualizarBotonesInstalar();

  $('btnReintentarInit')?.addEventListener('click', () => init());

  // --- Inicio ---
  async function init() {
    state.slugRuta = leerSlugDeRuta();
    state.esperandoRedInit = false;
    $('splashSpinner')?.classList.remove('oculto');
    $('btnReintentarInit')?.classList.add('oculto');
    $('splashTexto').textContent = 'Cargando…';
    mostrarVista('vistaSplash');

    if (state.slugRuta) {
      try {
        const resp = await fetch(`${API_BASE}/api/brand?slug=${encodeURIComponent(state.slugRuta)}`);
        if (resp.ok) {
          const brand = await resp.json();
          aplicarBrandingApp(brand);
          $('splashTexto').textContent = brand.nombre;
        }
      } catch {}
    }

    try { state.token = localStorage.getItem(SESSION_KEY) || ''; } catch {}
    if (state.token) {
      try {
        await cargarBootstrap(state.slugRuta);
        mostrarVista('vistaApp');
        if (state.user?.role === 'superadmin' && !state.slugRuta) {
          cambiarSeccion('super');
        } else {
          cambiarSeccion('catalogo');
        }
        return;
      } catch (err) {
        // Si falló por falta de señal o caída temporal del servidor (no 401), NO mandar al login ni borrar la sesión
        const sinRed = Boolean(err?.offline || navigator.onLine === false);
        if (state.token && (sinRed || (err?.status >= 500))) {
          state.esperandoRedInit = sinRed;
          $('splashSpinner')?.classList.add('oculto');
          $('splashTexto').textContent = sinRed
            ? 'Vos estás sin Internet. Reconectá para entrar.'
            : 'No pudimos conectarnos con el servidor. Tocá Reintentar.';
          $('btnReintentarInit')?.classList.remove('oculto');
          mostrarVista('vistaSplash');
          return;
        }
      }
    }
    mostrarVista('vistaLogin');
  }

  init();
})();
