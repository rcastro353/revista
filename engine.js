// REVISTA: una sola plantilla para todos los clientes.
(() => {
  'use strict';
  const API_BASE = 'https://revista-api.revista-backend.workers.dev';
  const $ = id => document.getElementById(id);
  const principal = $('principal');
  const nav = $('navegacion');
  const estado = { slug: '', categoria: '', pagina: 1 };
  let peticion = 0;

  function nodo(tag, clase, texto) {
    const el = document.createElement(tag);
    if (clase) el.className = clase;
    if (texto !== undefined) el.textContent = texto;
    return el;
  }

  function ubicacion() {
    const params = new URLSearchParams(location.search);
    const partes = location.pathname.split('/').filter(Boolean);
    return {
      slug: (params.get('cliente') || partes[0] || '').trim().toLowerCase(),
      categoria: params.get('categoria') || '',
      pagina: Math.max(1, Number.parseInt(params.get('pagina'), 10) || 1)
    };
  }

  function urlEstado(nuevo) {
    if (!nuevo.slug) return '/';
    const params = new URLSearchParams();
    if (nuevo.categoria) params.set('categoria', nuevo.categoria);
    if (nuevo.pagina > 1) params.set('pagina', String(nuevo.pagina));
    return '/' + encodeURIComponent(nuevo.slug) + (params.size ? '?' + params : '');
  }

  function navegar(actualizado) {
    Object.assign(estado, actualizado);
    history.pushState(null, '', urlEstado(estado));
    window.scrollTo({ top: 0, behavior: 'instant' });
    cargar();
  }

  function colorContraste(hex) {
    const h = hex.replace('#', '');
    const s = h.length === 3 ? h.split('').map(c => c + c).join('') : h;
    const v = [0, 2, 4].map(i => parseInt(s.slice(i, i + 2), 16) / 255);
    const brillo = v.map(x => x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4);
    return (brillo[0] * .2126 + brillo[1] * .7152 + brillo[2] * .0722) > .45 ? '#111111' : '#ffffff';
  }

  function urlMediaSegura(valor) {
    const cadena = String(valor || '').trim();
    if (!cadena) return '';
    try {
      const u = new URL(cadena);
      return (u.protocol === 'https:' || u.protocol === 'http:' || u.protocol === 'blob:') ? u.href : '';
    } catch { return ''; }
  }

  function actualizarThemeColor(hex) {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', hex);
  }

  function aplicarMarca(cliente) {
    document.documentElement.classList.remove('cargando-tienda');
    if (!cliente) return;
    const color = /^#[a-f\d]{3}(?:[a-f\d]{3})?$/i.test(cliente.color || '') ? cliente.color : '#77b6d4';
    document.documentElement.style.setProperty('--marca', color);
    document.documentElement.style.setProperty('--sobre-marca', colorContraste(color));
    actualizarThemeColor(color);
    $('tituloMarca').textContent = cliente.nombre || 'REVISTA';
    const lema = $('lema');
    lema.replaceChildren();
    // Contacto por cliente: el número viene de la configuración del cliente.
    // El icono se dibuja con SVG local, sin dependencias ni descargas extra.
    const numeroWhatsApp = String(cliente.whatsapp || '').replace(/\D/g, '');
    if (/^\d{10,15}$/.test(numeroWhatsApp)) {
      const enlace = nodo('a', 'enlace-whatsapp');
      enlace.href = 'https://wa.me/' + numeroWhatsApp;
      enlace.target = '_blank';
      enlace.rel = 'noopener noreferrer';
      const telefonoVisible = /^505\d{8}$/.test(numeroWhatsApp)
        ? numeroWhatsApp.slice(3, 7) + ' ' + numeroWhatsApp.slice(7)
        : '+' + numeroWhatsApp;
      enlace.setAttribute('aria-label', 'Contactar a ' + (cliente.nombre || 'la tienda') + ' por WhatsApp: ' + telefonoVisible);
      const icono = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      icono.setAttribute('viewBox', '0 0 24 24');
      icono.setAttribute('width', '19');
      icono.setAttribute('height', '19');
      icono.setAttribute('fill', 'none');
      icono.setAttribute('stroke', 'currentColor');
      icono.setAttribute('stroke-width', '1.9');
      icono.setAttribute('stroke-linecap', 'round');
      icono.setAttribute('stroke-linejoin', 'round');
      icono.setAttribute('aria-hidden', 'true');
      const burbuja = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      burbuja.setAttribute('d', 'M21 11.5a8.5 8.5 0 0 1-12.4 7.55L3 21l1.95-5.6A8.5 8.5 0 1 1 21 11.5Z');
      const telefono = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      telefono.setAttribute('d', 'M8.5 8.1c.3-.5.65-.4.9-.35l1.2 1.9c.13.2.12.42-.04.6l-.6.7a7 7 0 0 0 3.1 3.1l.7-.6a.5.5 0 0 1 .6-.04l1.9 1.2c.23.2.3.6-.2.9-.9.6-1.8.5-2.65.15a10.5 10.5 0 0 1-5.05-5.05c-.35-.85-.45-1.75.15-2.65Z');
      icono.append(burbuja, telefono);
      enlace.append(icono, document.createTextNode('WhatsApp: ' + telefonoVisible));
      lema.append(enlace);
    } else {
      lema.textContent = 'Catálogo digital';
    }
    document.title = (cliente.nombre || 'Catálogo') + ' · REVISTA';
    document.body.classList.toggle('proteger-fotos', Boolean(cliente.proteger_fotos));
    const logo = $('logo');
    logo.draggable = false;
    logo.alt = 'Logo de ' + (cliente.nombre || 'la tienda');
    const logoUrl = urlMediaSegura(cliente.logo);
    if (logoUrl) {
      logo.src = logoUrl;
      logo.classList.toggle('logo-libre', cliente.logo_circular === false);
      logo.classList.remove('oculto');
      logo.onerror = () => logo.classList.add('oculto');
    } else logo.classList.add('oculto');
    const favUrl = urlMediaSegura(cliente.favicon);
    if (favUrl) {
      let favicon = document.querySelector('link[rel="icon"]');
      if (!favicon) { favicon = document.createElement('link'); favicon.rel = 'icon'; document.head.append(favicon); }
      favicon.href = favUrl;
    }
    const appleIconUrl = favUrl || (logoUrl.startsWith('http') ? logoUrl : '');
    if (appleIconUrl) {
      let apple = document.querySelector('link[rel="apple-touch-icon"]');
      if (!apple) { apple = document.createElement('link'); apple.rel = 'apple-touch-icon'; document.head.append(apple); }
      apple.href = appleIconUrl;
    }
  }

  function dinero(importe) {
    const t = String(importe ?? '').trim();
    if (!precioExiste(t)) return 'Consultar precio';
    return /^C\$/i.test(t) ? t : 'C$ ' + t.replace(/^\$\s*/, '');
  }

  const REFRESCAR_MS = 2 * 60 * 1000;
  const RESERVA_MS = 24 * 60 * 60 * 1000;
  const POR_PAGINA = 50;
  const PROMOCIONES = '🔥 Promociones';
  const datosLocales = new Map();

  function normalizar(valor) {
    return String(valor ?? '').trim().normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ');
  }
  function urlImagen(valor) {
    const cadena = String(valor || '').trim();
    try {
      const u = new URL(cadena);
      return (u.protocol === 'https:' || u.protocol === 'http:') ? u.href : '';
    } catch { return ''; }
  }
  function formatoColor(valor) {
    const v = String(valor ?? '').trim().replace(/^#/, '');
    return /^[a-f0-9]{6}$/i.test(v) || /^[a-f0-9]{3}$/i.test(v) ? '#' + v : '#77b6d4';
  }
  function numeroWhatsApp(valor) {
    const digitos = String(valor ?? '').replace(/\D/g, '');
    if (/^\d{8}$/.test(digitos)) return '505' + digitos;
    if (/^\d{10,15}$/.test(digitos)) return digitos;
    return '';
  }
  function precioExiste(valor) {
    const t = String(valor ?? '').trim();
    if (!t) return false;
    const n = Number(t.replace(/[^0-9.,-]/g, '').replace(/,/g, ''));
    return Number.isFinite(n) && n > 0;
  }
  const esPestanaPromociones = valor => {
    const clave = normalizar(valor).replace(/^🔥\s*/, '');
    return clave === 'promociones' || clave === 'ofertas';
  };

  function construirDatos(slug, payload, fecha = Date.now()) {
    const lista = Array.isArray(payload?.productos) ? payload.productos : [];
    const productos = lista
      .filter(p => p && String(p.nombre || '').trim() && Array.isArray(p.categorias) && p.categorias.length)
      .map(p => {
        const categorias = [...new Map(
          p.categorias.map(c => String(c || '').trim()).filter(Boolean)
            .map(c => [normalizar(c), c])
        ).values()];
        const fotos = (Array.isArray(p.fotos) ? p.fotos : [])
          .map(urlImagen)
          .filter((url, i, todas) => url && todas.indexOf(url) === i);
        return {
          nombre: String(p.nombre || '').trim(),
          codigo: String(p.codigo || '').trim(),
          precio: String(p.precio ?? '').trim(),
          descuento: String(p.descuento ?? '').trim(),
          promocion: Boolean(p.promocion) && precioExiste(p.descuento),
          categorias,
          claves: categorias.map(normalizar),
          fotos
        };
      });
    const mapaCategorias = new Map();
    for (const p of productos) {
      for (const nombre of p.categorias) {
        const clave = normalizar(nombre);
        if (!mapaCategorias.has(clave)) mapaCategorias.set(clave, nombre);
      }
    }
    const categorias = [...mapaCategorias.values()]
      .filter(c => !esPestanaPromociones(c))
      .sort((a, b) => a.localeCompare(b, 'es'));

    const c = payload?.cliente || {};
    return {
      slug,
      nombre: String(c.nombre || slug).trim(),
      fecha,
      productos,
      categorias,
      conf: {
        logo: urlImagen(c.logo),
        logo_circular: c.logo_circular !== false,
        proteger_fotos: Boolean(c.proteger_fotos),
        favicon: urlImagen(c.favicon),
        color: formatoColor(c.color),
        whatsapp: numeroWhatsApp(c.whatsapp)
      },
      aviso: ''
    };
  }

  function datosPagina(base, categoriaSolicitada, paginaSolicitada) {
    let categoria = categoriaSolicitada || base.categorias[0] || PROMOCIONES;
    let filtrados;
    if (esPestanaPromociones(categoria)) {
      categoria = PROMOCIONES;
      filtrados = base.productos.filter(p => p.promocion);
    } else {
      const real = base.categorias.find(c => normalizar(c) === normalizar(categoria));
      categoria = real || base.categorias[0] || PROMOCIONES;
      filtrados = base.productos.filter(p => p.claves.includes(normalizar(categoria)));
    }

    const paginas = Math.max(1, Math.ceil(filtrados.length / POR_PAGINA));
    const pagina = Math.min(paginas, Math.max(1, Number.parseInt(paginaSolicitada, 10) || 1));
    const productos = filtrados.slice((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA)
      .map(p => ({
        nombre: p.nombre, codigo: p.codigo, precio: p.precio,
        precioDescuento: p.promocion ? p.descuento : '',
        foto: p.fotos[0] || '', fotos: p.fotos
      }));
    return {
      cliente: { nombre: base.nombre || base.slug, slug: base.slug, ...base.conf },
      categorias: [PROMOCIONES, ...base.categorias],
      sinProductos: base.productos.length === 0,
      categoria, pagina, paginas, total: filtrados.length, productos
    };
  }

  const esperar = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function solicitar(url) {
    for (let intento = 0; intento < 2; intento++) {
      try {
        const controlador = new AbortController();
        const tiempo = setTimeout(() => controlador.abort(), 18000);
        let resp;
        try { resp = await fetch(url, { headers: { Accept: 'application/json' }, signal: controlador.signal }); }
        finally { clearTimeout(tiempo); }
        if (!resp.ok) {
          let cuerpo = null;
          try { cuerpo = await resp.json(); } catch {}
          if (resp.status === 503 && cuerpo?.mantenimiento) {
            const error = new Error('En mantenimiento');
            error.status = 503;
            error.noReintentar = true;
            error.mantenimiento = true;
            error.cliente = cuerpo.cliente || null;
            throw error;
          }
          const error = new Error('Servidor HTTP ' + resp.status);
          error.status = resp.status;
          error.noReintentar = resp.status >= 400 && resp.status < 500;
          throw error;
        }
        const valor = await resp.json();
        let nombre = '';
        try { nombre = decodeURIComponent(resp.headers.get('X-Revista-Cliente') || ''); } catch {}
        return {
          valor,
          nombre,
          respaldo: resp.headers.get('X-Revista-Estado') === 'RESPALDO',
          fechaOrigen: Number(resp.headers.get('X-Revista-Fecha')) || 0
        };
      } catch (error) {
        if (intento === 1 || error.noReintentar) throw error;
        await esperar(900);
      }
    }
  }

  function almacenamientoClave(slug) { return 'revista-d1-v1:' + slug; }
  function guardarRespaldo(slug, payload) {
    try { localStorage.setItem(almacenamientoClave(slug), JSON.stringify({ fecha: Date.now(), payload })); }
    catch { /* Algunos navegadores bloquean el almacenamiento o tienen poco espacio. */ }
  }
  function recuperarRespaldo(slug) {
    try {
      const texto = localStorage.getItem(almacenamientoClave(slug));
      if (!texto) return null;
      const guardado = JSON.parse(texto);
      if (!(guardado.fecha > 0) || Date.now() - guardado.fecha > RESERVA_MS || !guardado.payload) return null;
      return construirDatos(slug, guardado.payload, guardado.fecha);
    } catch { return null; }
  }

  async function obtenerDatos(slug) {
    const existente = datosLocales.get(slug);
    if (existente && ((Date.now() - existente.fecha < REFRESCAR_MS) ||
        (existente.proximoIntento && Date.now() < existente.proximoIntento))) return existente;
    try {
      const q = encodeURIComponent(slug);
      const resp = await solicitar(API_BASE + '/api/catalog?cliente=' + q);
      const fechaOrigen = resp.fechaOrigen || Date.now();
      const base = construirDatos(slug, resp.valor, fechaOrigen);
      if (resp.respaldo) {
        base.aviso = 'Mostrando datos guardados; puede haber cambios recientes sin actualizar.';
        base.proximoIntento = Date.now() + 2 * 60 * 1000;
      } else {
        guardarRespaldo(slug, resp.valor);
      }
      datosLocales.set(slug, base);
      return base;
    } catch (error) {
      if (error.mantenimiento || error.status === 404) throw error;
      const respaldo = existente || recuperarRespaldo(slug);
      if (respaldo) {
        respaldo.aviso = 'Mostrando la última versión guardada por un problema temporal de conexión.';
        respaldo.proximoIntento = Date.now() + 2 * 60 * 1000;
        datosLocales.set(slug, respaldo);
        return respaldo;
      }
      throw error;
    }
  }

  function mostrarAviso(aviso) {
    if (!aviso) return;
    const p = nodo('p', 'aviso-cache', aviso);
    principal.prepend(p);
  }

  function categorias(datos) {
    const barra = nodo('div', 'categorias');
    barra.setAttribute('aria-label', 'Categorías');
    for (const categoria of datos.categorias) {
      const b = nodo('button', '', esPestanaPromociones(categoria) ? PROMOCIONES : categoria);
      b.type = 'button';
      b.setAttribute('aria-current', String(categoria === datos.categoria));
      b.addEventListener('click', () => navegar({ categoria, pagina: 1 }));
      barra.append(b);
    }
    return barra;
  }

  // Precarga silenciosa de la foto 2 solo cuando la tarjeta es visible en pantalla.
  const observadorFotos = typeof IntersectionObserver !== 'undefined'
    ? new IntersectionObserver(entries => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const url = entry.target.dataset.preloadFoto;
          if (url) {
            const pre = new Image();
            pre.decoding = 'async';
            pre.src = url;
            delete entry.target.dataset.preloadFoto;
          }
          observadorFotos.unobserve(entry.target);
        }
      }, { rootMargin: '250px 0px' })
    : null;

  function dibujarProducto(producto, indice) {
    const articulo = nodo('article', 'producto');
    articulo.append(nodo('h2', 'nombre', producto.nombre));
    const fotos = [...new Set((Array.isArray(producto.fotos) && producto.fotos.length
      ? producto.fotos : [producto.foto]).filter(Boolean))];
    if (fotos.length) {
      const imagen = nodo('img', 'foto foto-cargando');
      imagen.src = fotos[0];
      imagen.alt = producto.nombre;
      imagen.decoding = 'async';
      imagen.loading = indice === 0 ? 'eager' : 'lazy';
      if (indice === 0) imagen.setAttribute('fetchpriority', 'high');

      if (fotos.length === 1) {
        const quitarCarga = () => imagen.classList.remove('foto-cargando');
        imagen.addEventListener('load', quitarCarga);
        if (imagen.complete) quitarCarga();
        imagen.onerror = () => imagen.replaceWith(nodo('div', 'sin-foto', 'Fotografía no disponible'));
        articulo.append(imagen);
      } else {
        const galeria = nodo('div', 'galeria-foto');
        const quitarCarga = () => {
          imagen.classList.remove('foto-cargando');
          galeria.classList.remove('foto-cambiando');
        };
        imagen.addEventListener('load', quitarCarga);
        if (imagen.complete) quitarCarga();

        let actual = 0;
        imagen.alt = `${producto.nombre}, foto 1 de ${fotos.length}`;
        const izquierda = nodo('button', 'flecha-foto flecha-izquierda', '‹');
        const derecha = nodo('button', 'flecha-foto flecha-derecha', '›');
        const indicador = nodo('span', 'contador-foto', `1 / ${fotos.length}`);
        indicador.setAttribute('aria-hidden', 'true');
        izquierda.type = derecha.type = 'button';
        izquierda.setAttribute('aria-label', 'Ver fotografía anterior');
        derecha.setAttribute('aria-label', 'Ver fotografía siguiente');
        izquierda.classList.add('oculto');
        imagen.onerror = () => { quitarCarga(); galeria.classList.add('foto-fallida'); };

        if (observadorFotos && fotos[1]) {
          galeria.dataset.preloadFoto = fotos[1];
          observadorFotos.observe(galeria);
        }

        function mostrarFoto(n) {
          if (n < 0 || n >= fotos.length || n === actual) return;
          actual = n;
          galeria.classList.remove('foto-fallida');
          galeria.classList.add('foto-cambiando');
          imagen.src = fotos[actual];
          if (imagen.complete) galeria.classList.remove('foto-cambiando');
          imagen.alt = `${producto.nombre}, foto ${actual + 1} de ${fotos.length}`;
          indicador.textContent = `${actual + 1} / ${fotos.length}`;
          izquierda.classList.toggle('oculto', actual === 0);
          derecha.classList.toggle('oculto', actual === fotos.length - 1);
          if (fotos[actual + 1]) {
            const sig = new Image();
            sig.decoding = 'async';
            sig.src = fotos[actual + 1];
          }
        }
        izquierda.addEventListener('click', () => mostrarFoto(actual - 1));
        derecha.addEventListener('click', () => mostrarFoto(actual + 1));
        let inicio = null;
        galeria.addEventListener('touchstart', e => {
          if (e.touches.length !== 1) return;
          inicio = { x: e.touches[0].clientX, y: e.touches[0].clientY };
        }, { passive: true });
        galeria.addEventListener('touchend', e => {
          if (!inicio || !e.changedTouches.length) return;
          const dx = e.changedTouches[0].clientX - inicio.x;
          const dy = e.changedTouches[0].clientY - inicio.y;
          inicio = null;
          // Ignora el desplazamiento vertical normal de la revista.
          if (Math.abs(dx) < 45 || Math.abs(dx) <= Math.abs(dy) * 1.4) return;
          mostrarFoto(actual + (dx < 0 ? 1 : -1));
        }, { passive: true });
        galeria.addEventListener('touchcancel', () => { inicio = null; }, { passive: true });
        galeria.append(imagen, izquierda, derecha, indicador);
        articulo.append(galeria);
      }
    } else articulo.append(nodo('div', 'sin-foto', 'Fotografía no disponible'));
    if (producto.precioDescuento && precioExiste(producto.precioDescuento)) {
      if (precioExiste(producto.precio)) {
        articulo.append(nodo('p', 'precio-anterior', dinero(producto.precio)));
      }
      articulo.append(nodo('p', 'precio precio-oferta', dinero(producto.precioDescuento)));
    } else articulo.append(nodo('p', 'precio', dinero(producto.precio)));
    return articulo;
  }

  function renderCatalogo(datos) {
    if (observadorFotos) observadorFotos.disconnect();
    aplicarMarca(datos.cliente);
    estado.categoria = datos.categoria;
    estado.pagina = datos.pagina;
    if (datos.sinProductos) {
      const card = nodo('div', 'mantenimiento');
      card.append(nodo('div', 'mantenimiento-icono', '🛍️'));
      card.append(nodo('h1', '', '¡Hola! Estamos preparando nuestro catálogo'));
      card.append(nodo('p', '', 'Muy pronto verás nuestros productos aquí.'));
      principal.replaceChildren(card);
      nav.classList.add('oculto');
      return;
    }
    const barraCats = categorias(datos);
    const encabezado = nodo('div', 'intro contenido');
    encabezado.append(nodo('h1', '', datos.categoria || 'Catálogo'));
    const txtTotal = `${datos.total} ${datos.total === 1 ? 'producto' : 'productos'}`;
    encabezado.append(nodo('p', '', `${txtTotal} · Página ${datos.pagina} de ${datos.paginas}`));
    principal.replaceChildren(barraCats, encabezado);
    const btnActivo = barraCats.querySelector('button[aria-current="true"]');
    if (btnActivo) requestAnimationFrame(() => btnActivo.scrollIntoView({ inline: 'center', block: 'nearest' }));
    if (!datos.productos.length) {
      principal.append(nodo('p', 'estado', esPestanaPromociones(datos.categoria)
        ? 'Por ahora no hay productos en promoción.'
        : 'No hay productos en esta categoría.'));
    }
    datos.productos.forEach((p, i) => principal.append(dibujarProducto(p, i)));
    // La barra solo se muestra si existen al menos dos páginas (51+ productos).
    // En los extremos, ocultamos el botón que no tiene destino.
    const paginas = Number(datos.paginas) || 1;
    const pagina = Number(datos.pagina) || 1;
    $('contador').textContent = `${pagina} / ${paginas}`;
    $('anterior').disabled = pagina <= 1;
    $('siguiente').disabled = pagina >= paginas;
    $('anterior').classList.toggle('oculto', pagina <= 1);
    $('siguiente').classList.toggle('oculto', pagina >= paginas);
    nav.classList.toggle('oculto', paginas <= 1);
  }

  // --- Demo interactiva 100% local en la portada (/) — 0 almacenamiento en servidor ---
  const DEMO_WPP_VENTAS = '50581536640';
  const DEMO_COLORES = ['#77b6d4', '#e07a9a', '#181a1f', '#128c4a', '#d97706', '#6366f1'];
  const demoState = {
    modo: 'editor', // 'editor' | 'preview'
    nombre: '',
    whatsapp: '',
    color: '#77b6d4',
    colorS: 52,
    colorPanelAbierto: false,
    logoUrl: '',
    logoCircular: true,
    categoriaActiva: '',
    productos: [
      { nombre: '', precio: '', fotos: ['', ''] },
      { nombre: '', precio: '', fotos: ['', ''] },
      { nombre: '', precio: '', fotos: ['', ''] }
    ]
  };

  function limpiarBarraDemo() {
    document.getElementById('demoBarraPreview')?.remove();
    document.body.classList.remove('modo-demo-builder', 'modo-demo-preview');
  }

  // Reduce fotos pesadas del celular en memoria para que la demo corra ligera en iOS/Android
  async function reducirImagenDemo(file, maxLado = 1280, conservarTransparencia = false) {
    const tmpUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Imagen no válida'));
        el.src = tmpUrl;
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
      if (!conservarTransparencia) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
      }
      ctx.drawImage(img, 0, 0, w, h);
      const mime = conservarTransparencia ? 'image/png' : 'image/jpeg';
      const blob = await new Promise(res => canvas.toBlob(res, mime, conservarTransparencia ? undefined : 0.85));
      if (!blob) return URL.createObjectURL(file);
      return URL.createObjectURL(blob);
    } catch {
      return URL.createObjectURL(file);
    } finally {
      URL.revokeObjectURL(tmpUrl);
    }
  }

  function renderDemoBuilder() {
    document.documentElement.classList.remove('cargando-tienda');
    limpiarBarraDemo();
    document.body.classList.add('modo-demo-builder');
    document.body.classList.remove('proteger-fotos');
    document.documentElement.style.setProperty('--marca', demoState.color);
    document.documentElement.style.setProperty('--sobre-marca', colorContraste(demoState.color));
    actualizarThemeColor('#ffffff');
    document.title = 'REVISTA · Probá tu catálogo digital';
    nav.classList.add('oculto');

    const wrap = nodo('div', 'demo-wrap');

    const hero = nodo('div', 'demo-hero');
    hero.append(nodo('span', 'demo-brand-tag', 'REVISTA'));
    hero.append(nodo('h1', '', 'Creá tu catálogo digital en 30 segundos'));
    hero.append(nodo('p', '', 'Cargá 3 productos con 2 fotos cada uno desde tu galería y mirá al instante cómo se vería tu tienda real.'));
    wrap.append(hero);

    // Tarjeta 1: Tu tienda
    const cardTienda = nodo('div', 'demo-card');
    const head1 = nodo('div', 'demo-card-head');
    head1.append(nodo('h2', '', 'Datos de tu negocio'), nodo('span', 'demo-step-num', 'Paso 1'));
    cardTienda.append(head1);

    const cNombre = nodo('label', 'demo-campo');
    cNombre.append(nodo('span', '', 'Nombre de tu tienda *'));
    const inpNombre = document.createElement('input');
    inpNombre.type = 'text';
    inpNombre.placeholder = 'Boutique Sofía';
    inpNombre.value = demoState.nombre;
    inpNombre.addEventListener('input', e => { demoState.nombre = e.target.value; });
    cNombre.append(inpNombre);

    const cWpp = nodo('label', 'demo-campo');
    cWpp.append(nodo('span', '', 'Tu WhatsApp (opcional)'));
    const inpWpp = document.createElement('input');
    inpWpp.type = 'tel';
    inpWpp.inputMode = 'tel';
    inpWpp.placeholder = '8888 9999';
    inpWpp.value = demoState.whatsapp;
    inpWpp.addEventListener('input', e => { demoState.whatsapp = e.target.value; });
    cWpp.append(inpWpp);

    const hexToHsl = (hexStr) => {
      const limpio = String(hexStr || '').replace(/^#/, '');
      const full = limpio.length === 3 ? limpio.split('').map(c => c + c).join('') : limpio;
      const m = /^([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(full);
      if (!m) return { h: 200, s: 52, l: 65 };
      const r = parseInt(m[1], 16) / 255, g = parseInt(m[2], 16) / 255, b = parseInt(m[3], 16) / 255;
      const max = Math.max(r, g, b), min = Math.min(r, g, b);
      let h = 0, s = 0, l = (max + min) / 2;
      if (max !== min) {
        const d = max - min;
        s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
        if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
        else if (max === g) h = ((b - r) / d + 2) / 6;
        else h = ((r - g) / d + 4) / 6;
      }
      return { h: Math.round(h * 360), s: Math.round(s * 100), l: Math.round(l * 100) };
    };
    const hslToHex = (h, s, l) => {
      s /= 100; l /= 100;
      const k = n => (n + h / 30) % 12;
      const a = s * Math.min(l, 1 - l);
      const f = n => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1))))).toString(16).padStart(2, '0');
      return `#${f(0)}${f(8)}${f(4)}`;
    };

    const cColor = nodo('div', 'demo-campo');
    cColor.append(nodo('span', '', 'Color de tu marca'));
    const filaColores = nodo('div', 'demo-colores');
    const swatchBtns = [];

    const colorBar = nodo('div', 'demo-color-bar');
    const prevColorBtn = nodo('button', 'demo-color-preview');
    prevColorBtn.type = 'button';
    prevColorBtn.style.background = demoState.color;
    prevColorBtn.setAttribute('aria-label', 'Personalizar color');

    const inpHex = document.createElement('input');
    inpHex.type = 'text';
    inpHex.className = 'demo-color-hex';
    inpHex.maxLength = 7;
    inpHex.placeholder = '#77B6D4';
    inpHex.value = demoState.color.toUpperCase();

    const btnTogglePanel = nodo('button', 'demo-color-toggle', demoState.colorPanelAbierto ? 'Listo' : 'Más tonos');
    btnTogglePanel.type = 'button';

    colorBar.append(prevColorBtn, inpHex, btnTogglePanel);

    const hslActual = hexToHsl(demoState.color);
    demoState.colorS = hslActual.s;
    const panelColor = nodo('div', 'demo-color-panel' + (demoState.colorPanelAbierto ? '' : ' oculto'));

    const rowHue = nodo('label', 'demo-slider-row');
    rowHue.append(nodo('span', '', 'Tono'));
    const inpHue = document.createElement('input');
    inpHue.type = 'range';
    inpHue.className = 'demo-hue-range';
    inpHue.min = '0';
    inpHue.max = '360';
    inpHue.value = String(hslActual.h);
    rowHue.append(inpHue);

    const rowLight = nodo('label', 'demo-slider-row');
    rowLight.append(nodo('span', '', 'Brillo'));
    const inpLight = document.createElement('input');
    inpLight.type = 'range';
    inpLight.className = 'demo-light-range';
    inpLight.min = '12';
    inpLight.max = '88';
    inpLight.value = String(Math.max(12, Math.min(88, hslActual.l)));
    rowLight.append(inpLight);

    const actualizarTrackBrillo = (h, s) => {
      inpLight.style.setProperty('--demo-hue-color', `hsl(${h}, ${s}%, 50%)`);
    };
    actualizarTrackBrillo(hslActual.h, hslActual.s);

    const aplicarColorDemo = (nuevoHex, actualizarHexInput = true, sincronizarSliders = false) => {
      const normalHex = nuevoHex.toLowerCase();
      demoState.color = normalHex;
      document.documentElement.style.setProperty('--marca', normalHex);
      document.documentElement.style.setProperty('--sobre-marca', colorContraste(normalHex));
      prevColorBtn.style.background = normalHex;
      if (actualizarHexInput) inpHex.value = normalHex.toUpperCase();
      for (const { btn, hex } of swatchBtns) {
        btn.classList.toggle('activo', hex === normalHex);
      }
      if (sincronizarSliders) {
        const h2 = hexToHsl(normalHex);
        demoState.colorS = h2.s;
        inpHue.value = String(h2.h);
        inpLight.value = String(Math.max(12, Math.min(88, h2.l)));
        actualizarTrackBrillo(h2.h, h2.s);
      }
    };

    for (const hex of DEMO_COLORES) {
      const sw = nodo('button', 'demo-swatch' + (demoState.color.toLowerCase() === hex ? ' activo' : ''));
      sw.type = 'button';
      sw.style.background = hex;
      sw.setAttribute('aria-label', 'Color ' + hex);
      sw.addEventListener('click', () => aplicarColorDemo(hex, true, true));
      swatchBtns.push({ btn: sw, hex });
      filaColores.append(sw);
    }
    cColor.append(filaColores, colorBar);

    inpHue.addEventListener('input', () => {
      const h = Number(inpHue.value) || 0;
      const l = Number(inpLight.value) || 50;
      if (demoState.colorS < 20) demoState.colorS = 68;
      actualizarTrackBrillo(h, demoState.colorS);
      aplicarColorDemo(hslToHex(h, demoState.colorS, l), true, false);
    });
    inpLight.addEventListener('input', () => {
      const h = Number(inpHue.value) || 0;
      const l = Number(inpLight.value) || 50;
      actualizarTrackBrillo(h, demoState.colorS);
      aplicarColorDemo(hslToHex(h, demoState.colorS, l), true, false);
    });
    inpHex.addEventListener('input', e => {
      let v = e.target.value.trim();
      if (v && !v.startsWith('#')) v = '#' + v;
      if (/^#[a-f\d]{6}$/i.test(v)) {
        aplicarColorDemo(v, false, true);
      } else if (/^#[a-f\d]{3}$/i.test(v)) {
        const full = '#' + v.slice(1).split('').map(c => c + c).join('');
        aplicarColorDemo(full, false, true);
      }
    });
    inpHex.addEventListener('blur', () => {
      inpHex.value = demoState.color.toUpperCase();
    });
    const togglePanelColor = () => {
      demoState.colorPanelAbierto = !demoState.colorPanelAbierto;
      panelColor.classList.toggle('oculto', !demoState.colorPanelAbierto);
      btnTogglePanel.textContent = demoState.colorPanelAbierto ? 'Listo' : 'Más tonos';
    };
    prevColorBtn.addEventListener('click', togglePanelColor);
    btnTogglePanel.addEventListener('click', togglePanelColor);

    panelColor.append(rowHue, rowLight);
    cColor.append(panelColor);

    // Logo (con soporte circular / libre y quitar sin recargar el formulario)
    const cLogo = nodo('div', 'demo-campo');
    cLogo.append(nodo('span', '', 'Logo (opcional)'));
    const logoRow = nodo('div', 'demo-logo-row');
    const renderLogoArea = () => {
      logoRow.replaceChildren();
      if (demoState.logoUrl) {
        const imgLogo = nodo('img', 'demo-logo-prev' + (demoState.logoCircular ? '' : ' logo-libre'));
        imgLogo.src = demoState.logoUrl;
        imgLogo.alt = 'Logo de prueba';
        imgLogo.onerror = () => imgLogo.classList.add('oculto');
        logoRow.append(imgLogo);
      }
      const acciones = nodo('div', 'demo-logo-acciones');
      const btnLogo = nodo('button', 'demo-btn-secundario', demoState.logoUrl ? 'Cambiar logo' : '+ Subir logo');
      btnLogo.type = 'button';
      btnLogo.style.width = 'auto';
      btnLogo.style.padding = '0 14px';
      const inpLogoFile = document.createElement('input');
      inpLogoFile.type = 'file';
      inpLogoFile.accept = 'image/*';
      inpLogoFile.className = 'oculto';
      inpLogoFile.addEventListener('change', async e => {
        const file = e.target.files?.[0];
        if (!file) return;
        btnLogo.disabled = true;
        btnLogo.textContent = 'Cargando…';
        const nuevaUrl = await reducirImagenDemo(file, 600, true);
        if (demoState.logoUrl) URL.revokeObjectURL(demoState.logoUrl);
        demoState.logoUrl = nuevaUrl;
        renderLogoArea();
      });
      btnLogo.addEventListener('click', () => inpLogoFile.click());
      acciones.append(btnLogo, inpLogoFile);

      if (demoState.logoUrl) {
        const btnForma = nodo('button', 'demo-btn-chico' + (demoState.logoCircular ? '' : ' activo'),
          demoState.logoCircular ? 'No es circular' : 'Hacer circular');
        btnForma.type = 'button';
        btnForma.addEventListener('click', () => {
          demoState.logoCircular = !demoState.logoCircular;
          renderLogoArea();
        });
        const btnQuitar = nodo('button', 'demo-btn-quitar', 'Quitar');
        btnQuitar.type = 'button';
        btnQuitar.addEventListener('click', () => {
          URL.revokeObjectURL(demoState.logoUrl);
          demoState.logoUrl = '';
          demoState.logoCircular = true;
          renderLogoArea();
        });
        acciones.append(btnForma, btnQuitar);
      }
      logoRow.append(acciones);
    };
    renderLogoArea();
    cLogo.append(logoRow);

    cardTienda.append(cNombre, cWpp, cColor, cLogo);
    wrap.append(cardTienda);

    // Tarjeta 2: 3 productos obligatorios (2 fotos obligatorias cada uno)
    const cardProds = nodo('div', 'demo-card');
    const head2 = nodo('div', 'demo-card-head');
    head2.append(nodo('h2', '', 'Tus 3 productos de prueba'), nodo('span', 'demo-step-num', 'Paso 2'));
    cardProds.append(head2);

    const SVG_PLUS = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>';

    demoState.productos.forEach((p, idx) => {
      const item = nodo('div', 'demo-prod-item');
      const head = nodo('div', 'demo-prod-head');
      head.append(
        nodo('span', '', `Producto ${idx + 1}`),
        nodo('span', 'demo-badge-req', 'Obligatorio · 2 fotos')
      );
      item.append(head);

      const gridFotos = nodo('div', 'demo-fotos-grid');
      const avisoFoto = nodo('p', 'demo-aviso-suave oculto', '');

      const renderFotosProd = () => {
        gridFotos.replaceChildren();
        for (let j = 0; j < 2; j++) {
          const slotWrap = nodo('div', 'demo-foto-wrap');
          const urlFoto = p.fotos[j];
          const btnFoto = nodo('button', 'demo-foto-slot' + (urlFoto ? ' con-foto' : ''));
          btnFoto.type = 'button';
          btnFoto.setAttribute('aria-label', `Foto ${j + 1} de Producto ${idx + 1}`);
          if (urlFoto) {
            const im = document.createElement('img');
            im.src = urlFoto;
            im.alt = `Foto ${j + 1}`;
            im.onerror = () => {
              URL.revokeObjectURL(p.fotos[j]);
              p.fotos[j] = '';
              renderFotosProd();
            };
            btnFoto.append(im);
          } else {
            btnFoto.innerHTML = `${SVG_PLUS}<span>Foto ${j + 1} *</span>`;
          }
          const inpFoto = document.createElement('input');
          inpFoto.type = 'file';
          inpFoto.accept = 'image/*';
          if (j === 0) inpFoto.multiple = true;
          inpFoto.className = 'oculto';
          inpFoto.addEventListener('change', async e => {
            const files = Array.from(e.target.files || []);
            if (!files.length) return;
            avisoFoto.classList.add('oculto');
            btnFoto.disabled = true;
            if (j === 0 && files.length > 1) {
              if (files.length > 2) {
                avisoFoto.textContent = 'Se tomaron las primeras 2 fotos.';
                avisoFoto.classList.remove('oculto');
              }
              const sel = files.slice(0, 2);
              const urls = await Promise.all(sel.map(f => reducirImagenDemo(f, 1280, false)));
              urls.forEach((u, k) => {
                if (p.fotos[k]) URL.revokeObjectURL(p.fotos[k]);
                p.fotos[k] = u;
              });
            } else {
              const nuevaUrl = await reducirImagenDemo(files[0], 1280, false);
              if (p.fotos[j]) URL.revokeObjectURL(p.fotos[j]);
              p.fotos[j] = nuevaUrl;
            }
            renderFotosProd();
          });
          btnFoto.addEventListener('click', () => inpFoto.click());
          slotWrap.append(btnFoto, inpFoto);

          if (urlFoto) {
            const btnDel = nodo('button', 'demo-foto-del', '×');
            btnDel.type = 'button';
            btnDel.setAttribute('aria-label', 'Quitar foto');
            btnDel.addEventListener('click', e => {
              e.stopPropagation();
              URL.revokeObjectURL(p.fotos[j]);
              p.fotos[j] = '';
              renderFotosProd();
            });
            slotWrap.append(btnDel);
          }
          gridFotos.append(slotWrap);
        }
      };
      renderFotosProd();

      const filaNP = nodo('div', 'demo-prod-fila-np');
      const inNom = document.createElement('input');
      inNom.type = 'text';
      inNom.placeholder = 'Nombre del producto *';
      inNom.value = p.nombre;
      inNom.addEventListener('input', e => { p.nombre = e.target.value; });

      const inPre = document.createElement('input');
      inPre.type = 'number';
      inPre.inputMode = 'decimal';
      inPre.min = '0';
      inPre.step = 'any';
      inPre.placeholder = 'Precio (C$)';
      inPre.value = p.precio;
      inPre.addEventListener('input', e => { p.precio = e.target.value; });

      filaNP.append(inNom, inPre);
      item.append(gridFotos, filaNP, avisoFoto);
      cardProds.append(item);
    });
    wrap.append(cardProds);

    const errDemo = nodo('div', 'error oculto', '');
    wrap.append(errDemo);

    const btnGenerar = nodo('button', 'demo-btn-primario', 'Ver mi catálogo →');
    btnGenerar.type = 'button';
    btnGenerar.addEventListener('click', () => {
      errDemo.classList.add('oculto');
      const nombreTienda = demoState.nombre.trim();
      if (!nombreTienda) {
        errDemo.textContent = 'Escribí el nombre de tu tienda para generar tu vista previa.';
        errDemo.classList.remove('oculto');
        inpNombre.focus();
        return;
      }
      for (let i = 0; i < 3; i++) {
        const prod = demoState.productos[i];
        const cantFotos = prod.fotos.filter(Boolean).length;
        if (!prod.nombre.trim() || cantFotos < 2) {
          errDemo.textContent = `Producto ${i + 1} es obligatorio: escribí su nombre y subí sus 2 fotos.`;
          errDemo.classList.remove('oculto');
          return;
        }
      }
      demoState.modo = 'preview';
      demoState.categoriaActiva = 'Catálogo';
      if (location.hash !== '#vista-previa') {
        history.pushState({ demoPreview: true }, '', '/#vista-previa');
      }
      window.scrollTo({ top: 0, behavior: 'instant' });
      renderDemoPreview();
    });
    wrap.append(btnGenerar);

    const foot = nodo('p', 'demo-footer-link');
    foot.innerHTML = '¿Ya tenés tu tienda en REVISTA? <a href="/admin">Iniciar sesión</a>';
    wrap.append(foot);

    principal.replaceChildren(wrap);
  }

  function renderDemoPreview() {
    document.body.classList.remove('modo-demo-builder');
    const nombreTienda = demoState.nombre.trim() || 'Mi Tienda';
    const productos = demoState.productos
      .map((p, idx) => ({ p, idx, fotos: p.fotos.filter(Boolean) }))
      .filter(({ p, fotos }) => p.nombre.trim() || fotos.length)
      .map(({ p, idx, fotos }) => ({
        nombre: p.nombre.trim() || `Producto ${idx + 1}`,
        codigo: '',
        precio: String(p.precio || '').trim(),
        descuento: '',
        promocion: false,
        categorias: ['Catálogo'],
        claves: ['catalogo'],
        fotos
      }));

    const listaCats = ['Catálogo'];
    const baseDemo = {
      slug: 'demo',
      nombre: nombreTienda,
      fecha: Date.now(),
      productos,
      categorias: listaCats,
      conf: {
        logo: demoState.logoUrl || '',
        logo_circular: demoState.logoCircular,
        favicon: '',
        color: formatoColor(demoState.color),
        whatsapp: numeroWhatsApp(demoState.whatsapp)
      },
      aviso: ''
    };

    const datos = datosPagina(baseDemo, demoState.categoriaActiva || 'Catálogo', 1);
    renderCatalogo(datos);

    // Interceptar botones de categoría dentro de la demo para navegar localmente sin tocar la URL
    principal.querySelectorAll('.categorias button').forEach((btn, i) => {
      const cat = datos.categorias[i];
      const clon = btn.cloneNode(true);
      clon.addEventListener('click', () => {
        demoState.categoriaActiva = cat;
        window.scrollTo({ top: 0, behavior: 'instant' });
        renderDemoPreview();
      });
      btn.replaceWith(clon);
    });

    limpiarBarraDemo();
    document.body.classList.add('modo-demo-preview');
    const barra = nodo('div', 'demo-barra-preview');
    barra.id = 'demoBarraPreview';
    const btnVolver = nodo('button', '', '← Editar demo');
    btnVolver.type = 'button';
    btnVolver.addEventListener('click', () => {
      if (history.state?.demoPreview) {
        history.back();
        return;
      }
      demoState.modo = 'editor';
      if (location.hash === '#vista-previa') history.replaceState(null, '', '/');
      window.scrollTo({ top: 0, behavior: 'instant' });
      renderDemoBuilder();
    });
    const cta = nodo('a', 'demo-cta-wpp', 'Quiero mi catálogo oficial por WhatsApp →');
    const msg = encodeURIComponent(`Hola, probé la demo de REVISTA para mi negocio "${nombreTienda}" y quiero mi enlace oficial.`);
    cta.href = `https://wa.me/${DEMO_WPP_VENTAS}?text=${msg}`;
    cta.target = '_blank';
    cta.rel = 'noopener noreferrer';
    barra.append(btnVolver, cta);
    document.body.append(barra);
  }

  async function cargar() {
    const actual = ++peticion;
    limpiarBarraDemo();
    if (!estado.slug) {
      if (location.hash === '#vista-previa' && demoState.modo === 'preview') {
        renderDemoPreview();
      } else {
        demoState.modo = 'editor';
        if (location.hash === '#vista-previa') history.replaceState(null, '', '/');
        renderDemoBuilder();
      }
      return;
    }
    principal.replaceChildren(nodo('p', 'estado', 'Cargando catálogo…'));
    nav.classList.add('oculto');
    try {
      const base = await obtenerDatos(estado.slug);
      if (actual !== peticion) return;
      renderCatalogo(datosPagina(base, estado.categoria, estado.pagina));
      mostrarAviso(base.aviso);
    } catch (error) {
      if (actual !== peticion) return;
      document.documentElement.classList.remove('cargando-tienda');
      if (error.mantenimiento) {
        if (error.cliente) aplicarMarca(error.cliente);
        const card = nodo('div', 'mantenimiento');
        card.append(nodo('div', 'mantenimiento-icono', '🚜'));
        card.append(nodo('h1', '', '¡Hola! Estamos en mantenimiento'));
        card.append(nodo('p', '', 'Volveremos pronto.'));
        principal.replaceChildren(card);
        return;
      }
      if (error.status === 404) {
        document.title = 'Tienda no encontrada · REVISTA';
        $('tituloMarca').textContent = 'REVISTA';
        $('lema').textContent = 'Catálogos digitales';
        $('logo').classList.add('oculto');
        const card = nodo('div', 'mantenimiento');
        card.append(nodo('div', 'mantenimiento-icono', '🔎'));
        card.append(nodo('h1', '', 'No encontramos esta tienda'));
        card.append(nodo('p', '', 'Verificá que el enlace esté bien escrito o probá crear tu propio catálogo en REVISTA.'));
        const link = nodo('a', 'mantenimiento-link', 'Ir a REVISTA');
        link.href = '/';
        card.append(link);
        principal.replaceChildren(card);
        return;
      }
      principal.replaceChildren(nodo('div', 'error',
        'No se pudo cargar el catálogo. ' + (error.message || 'Error de conexión') +
        '. Volvé a intentarlo en unos momentos.'));
    }
  }

  // Bloquear descarga simple en logos (siempre) y en fotos de catálogo cuando la tienda activa protección
  document.addEventListener('contextmenu', e => {
    if (e.target.closest?.('.marca, #logo')) { e.preventDefault(); return; }
    if (document.body.classList.contains('proteger-fotos') && e.target.closest?.('.galeria-foto, .foto')) {
      e.preventDefault();
    }
  });
  document.addEventListener('dragstart', e => {
    if (e.target.closest?.('.marca, #logo')) { e.preventDefault(); return; }
    if (document.body.classList.contains('proteger-fotos') && e.target.closest?.('.galeria-foto, .foto')) {
      e.preventDefault();
    }
  });

  $('anterior').addEventListener('click', () => { if (estado.pagina > 1) navegar({ pagina: estado.pagina - 1 }); });
  $('siguiente').addEventListener('click', () => navegar({ pagina: estado.pagina + 1 }));
  window.addEventListener('popstate', () => {
    Object.assign(estado, ubicacion());
    if (!estado.slug) {
      if (location.hash === '#vista-previa' && demoState.productos.every(p => p.nombre.trim() && p.fotos.filter(Boolean).length >= 2)) {
        demoState.modo = 'preview';
        window.scrollTo({ top: 0, behavior: 'instant' });
        renderDemoPreview();
      } else {
        demoState.modo = 'editor';
        window.scrollTo({ top: 0, behavior: 'instant' });
        renderDemoBuilder();
      }
      return;
    }
    cargar();
  });
  Object.assign(estado, ubicacion());
  cargar();
})();
