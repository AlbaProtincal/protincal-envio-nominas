// Pestaña «Declaraciones»: pre-chequeo y envío de las declaraciones presentadas de una campaña.
// Dibuja lo que decide declaraciones.js; no decide nada por su cuenta.
import {
  prechequeoDecl, campanaPorDefecto, campanasElegibles, campana, euros, ibanBonito, fechaLarga, textoIncompleto,
  NOMBRE_MODELO, leerMaestroDecl, emailValido,
} from './declaraciones.js?v=mx4h7iii';
import { cargarCampana, descargarAdjuntos, registrarEnvio } from './datos-declaraciones.js?v=mx4h7iii';
import { cuerpoHtml, CID_LOGO } from './correo.js?v=mx4h7iii';
import * as graph from './graph.js?v=mx4h7iii';

const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const kb = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(1).replace('.', ',')} MB` : `${Math.round(b / 1024)} KB`);
const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
const fecha = (v) => { const d = new Date(v); return Number.isNaN(d.getTime()) ? String(v ?? '') : d.toLocaleString('es-ES', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }); };

const RESULTADO = { INGRESO: 'A pagar', COMPENSAR: 'A compensar', DEVOLVER: 'A devolver', CERO: 'Cero', SIN_ACTIVIDAD: 'Sin actividad', INFORMATIVA: 'Informativa' };
const PAGO = { DOMICILIACION: 'domiciliado', NRC: 'pagado (NRC)', EFECTIVO: 'efectivo', ADEUDO: 'adeudo en cuenta', DEUDA: 'reconocimiento de deuda' };

const d = {
  c: campanaPorDefecto(),
  modo: 'demo',
  datos: null, // lo que devuelve cargarCampana
  cargando: null,
  error: null,
  aviso: null,
  abiertos: new Set(),
  excluidos: new Set(), // NIF desmarcados
  incluidos: new Set(), // NIF que por defecto no van (reenvíos, posibles envíos manuales) y se han marcado
  textos: {}, // NIF → texto editado a mano
  editando: null,
  confirmando: false,
  enviando: false,
  informe: null,
  prueba: new URLSearchParams(location.search).has('prueba'),
};

let ctx = { dibujar: () => {}, usuario: () => null };

export function configurar(c) { ctx = { ...ctx, ...c }; }

// ---- Demostración (datos inventados) -----------------------------------------------------
function demo() {
  const c = campana({ p202: 3, anio: 2026 });
  const tabla = [['NIF', 'TITULAR', 'EMAIL', 'CC', 'NOMBRE SALUDO', 'VERIFICADO (fecha)', 'NOTAS', 'MODELOS ESPERADOS'],
    ['B00000001', 'PANADERIA LUNA SL', 'luna@ejemplo.es', null, 'Marta', null, null, '303, 111'],
    ['B00000002', 'TALLERES SOL SL', 'sol@ejemplo.es', 'gerencia@ejemplo.es', 'Jorge', null, null, '303'],
    ['B00000003', 'OPTICA NORTE SL', 'norte@ejemplo', null, 'Ana', null, null, '303'],
    ['B00000004', 'CLINICA NORTE SL', 'clinica@ejemplo.es', null, null, null, null, null],
    ['B00000005', 'REFORMAS PICO SL', 'pico@ejemplo.es', null, 'Luis', null, null, '303']];
  const f = (n, nombre) => ({ id: `demo${n}`, nombre, ruta: `2026/IMPUESTO SOBRE SOCIEDADES/3P 202 2026/${nombre}`, bytes: 160000 + n * 1000, modificado: Date.parse('2026-12-01T09:00:00Z') });
  const base = { ok: true, modelo: '202', ejercicio: '2026', periodo: '3P', complementaria: false, aplazamiento: false };
  return {
    c,
    datos: {
      ok: true, maestro: leerMaestroDecl(tabla).filas, erroresMaestro: [], control: new Map(), enviosApp: {}, enviadosOutlook: [], avisos: [], nFicheros: 5,
      anteriores: new Map([['B00000005', new Set(['202'])]]),
      declaraciones: [
        { ...base, nif: 'B00000001', titular: 'PANADERIA LUNA SL', resultado: 'INGRESO', importe: 712.73, iban: 'ES0000000000000000000011', pago: 'DOMICILIACION', fichero: f(1, '3P 202 PANADERIA LUNA SL.pdf') },
        { ...base, nif: 'B00000002', titular: 'TALLERES SOL SL', resultado: 'INGRESO', importe: 3727.04, iban: 'ES0000000000000000000022', pago: 'DOMICILIACION', fichero: f(2, '3P 202 TALLERES SOL SL.pdf') },
        { ...base, nif: 'B00000003', titular: 'OPTICA NORTE SL', resultado: 'INGRESO', importe: 98.94, iban: 'ES0000000000000000000033', pago: 'DOMICILIACION', fichero: f(3, '3P 202 OPTICA NORTE SL.pdf') },
        { ...base, nif: 'B00000004', titular: 'CLINICA NORTE SL', resultado: 'INGRESO', importe: 475.53, iban: null, pago: 'NRC', nrc: 'DEMO000000NRC', fichero: f(4, '3P 202 CLINICA NORTE SL.pdf') },
      ],
      ilegibles: [], aplazamientos: [],
    },
  };
}

// ---- Cálculo -------------------------------------------------------------------------------
function calcular() {
  if (!d.datos?.ok) return null;
  const r = prechequeoDecl({ c: d.c, ...d.datos });
  for (const cl of r.clientes) if (d.textos[cl.nif] !== undefined) cl.texto = d.textos[cl.nif];
  return r;
}

const porDefectoFuera = (cl) => cl.reenvio || cl.estado === 'POSIBLE_MANUAL';
const incompleto = (cl) => textoIncompleto(cl.texto);
function marcado(cl) {
  if (incompleto(cl)) return false;
  return porDefectoFuera(cl) ? d.incluidos.has(cl.nif) : !d.excluidos.has(cl.nif);
}
const enviables = (r) => [...r.listos, ...r.manuales];
const seleccion = (r) => enviables(r).filter(marcado);

// ---- Carga ---------------------------------------------------------------------------------
export async function cargar(clave) {
  if (clave) d.c = campanasElegibles().find((x) => x.clave === clave) ?? d.c;
  d.modo = ctx.usuario() ? 'real' : 'demo';
  d.error = null; d.aviso = null; d.confirmando = false; d.informe = null;
  d.abiertos = new Set(); d.excluidos = new Set(); d.incluidos = new Set(); d.textos = {}; d.editando = null;
  if (d.modo === 'demo') { const x = demo(); d.c = x.c; d.datos = x.datos; ctx.dibujar(); return; }
  d.cargando = 'Conectando con Microsoft 365…';
  ctx.dibujar();
  try {
    const r = await cargarCampana(d.c, (t) => { d.cargando = t; ctx.dibujar(); });
    if (!r.ok) { d.error = r.motivo; d.datos = null; } else d.datos = r;
  } catch (e) {
    d.error = `No se han podido leer los datos: ${e.message}`; d.datos = null;
  }
  d.cargando = null;
  ctx.dibujar();
}

export const cargado = () => d.datos !== null || d.cargando !== null || d.error !== null;

// ---- Cabecera ------------------------------------------------------------------------------
export function titulo() { return { marca: 'PROTINCAL · Fiscal', h1: 'Envío de declaraciones', sub: `Campaña ${d.c.clave}` }; }

export function controlesSesion() {
  const opciones = campanasElegibles().map((c) => `<option value="${esc(c.clave)}" ${c.clave === d.c.clave ? 'selected' : ''}>${esc(c.clave)}</option>`).join('');
  return `<label class="oculto" for="sel-campana">Campaña</label><select id="sel-campana">${opciones}</select>
    <button class="b" data-accion="decl-cargar">Cargar campaña</button>`;
}

// ---- Dibujo --------------------------------------------------------------------------------
function tablaModelos(cl) {
  if (!cl.decls.length) return '';
  return `<table class="tabla"><thead><tr><th>Modelo</th><th>Resultado</th><th class="der">Importe</th><th>Cuenta y fecha</th></tr></thead><tbody>
    ${cl.decls.map((x) => `<tr><td><strong>${esc(x.modelo)}</strong> <span class="tenue">${esc(NOMBRE_MODELO[x.modelo] ?? '')}</span></td>
      <td>${esc(RESULTADO[x.resultado] ?? x.resultado)}${x.pago && x.resultado === 'INGRESO' ? ` <span class="tenue">· ${esc(PAGO[x.pago] ?? x.pago)}</span>` : ''}</td>
      <td class="der num-t">${x.importe != null ? esc(euros(x.importe)) : '—'}</td>
      <td><code>${x.iban ? esc(ibanBonito(x.iban)) : '—'}</code>${x.fechaCargo && x.pago === 'DOMICILIACION' ? ` <span class="tenue">${esc(fechaLarga(x.fechaCargo))}</span>` : ''}</td></tr>`).join('')}
  </tbody></table>`;
}

function editor(cl) {
  if (d.editando === cl.nif) {
    return `<form class="nueva" data-accion="decl-guardar-texto" data-id="${esc(cl.nif)}">
      <label class="eti" for="txt-${esc(cl.nif)}">Texto del correo</label>
      <textarea id="txt-${esc(cl.nif)}" name="texto" rows="12" class="area">${esc(cl.texto)}</textarea>
      <p class="ayuda">Las líneas que empiezan por «• » salen como viñetas. La firma y el aviso legal se añaden solos.${incompleto(cl) ? ' Completa o borra lo que va entre [corchetes].' : ''}</p>
      <div class="botones"><button type="submit" class="b prim">Guardar texto</button>
      <button type="button" class="b" data-accion="decl-cancelar-texto">Cancelar</button>
      ${d.textos[cl.nif] !== undefined ? `<button type="button" class="b" data-accion="decl-restaurar-texto" data-id="${esc(cl.nif)}">Volver al texto automático</button>` : ''}</div></form>`;
  }
  return `<button class="b mini" data-accion="decl-editar" data-id="${esc(cl.nif)}">Editar el texto</button>`;
}

function fila(cl, { check = false, extra = '' } = {}) {
  const abierto = d.abiertos.has(cl.nif) || d.editando === cl.nif;
  const destino = cl.email ? `${cl.email}${cl.cc ? ` · CC ${cl.cc}` : ''}` : 'sin correo';
  const pil = [];
  if (cl.totalCargo) pil.push(`<span class="pil">${esc(euros(cl.totalCargo))}</span>`);
  if (cl.decls.length) pil.push(`<span class="pil">${esc(cl.decls.map((x) => x.modelo).join(' · '))}</span>`);
  if (incompleto(cl) && cl.decls.length) pil.push('<span class="pil mal">Completa el texto</span>');
  if (cl.reenvio) pil.push('<span class="pil ojo">Reenvío</span>');
  const detalle = abierto ? `<div class="detalle">
      ${tablaModelos(cl)}
      ${cl.adjuntos.length ? `<ul class="ficheros">${cl.adjuntos.map((a) => `<li><span class="eti">PDF</span> <code>${esc(a.nombre)}</code> <span class="tenue">${kb(a.bytes ?? 0)}</span></li>`).join('')}</ul>` : ''}
      ${cl.avisos.map((a) => `<p class="nota">${esc(a)}</p>`).join('')}
      ${cl.notasMaestro ? `<p class="linea tenue">Nota del maestro: ${esc(cl.notasMaestro)}</p>` : ''}
      ${cl.asunto ? `<p class="linea"><span class="eti">Asunto</span> ${esc(cl.asunto)}</p>
        <div class="vista">${cuerpoHtml(cl.texto, 'assets/logo-firma.jpg')}</div>${editor(cl)}` : ''}
    </div>` : '';
  const desactivado = incompleto(cl);
  return `<li class="cli ${check && !marcado(cl) ? 'fuera' : ''}">
    <div class="cab">
      ${check ? `<input type="checkbox" data-accion="decl-marcar" data-id="${esc(cl.nif)}" ${marcado(cl) ? 'checked' : ''} ${desactivado ? 'disabled title="Completa antes el texto del correo"' : ''} aria-label="Incluir a ${esc(cl.titular)} en el envío">` : ''}
      <button class="nombre" data-accion="decl-abrir" data-id="${esc(cl.nif)}" aria-expanded="${abierto}">
        <span class="alias">${esc(cl.titular || cl.nif)} <span class="tenue">${esc(cl.nif)}</span></span>
        <span class="correo">${esc(destino)}</span>
      </button>
      <div class="lado">${extra}${pil.join('')}${cl.avisos.length && !extra ? `<span class="pil aviso" title="${esc(cl.avisos.join(' · '))}">${plural(cl.avisos.length, 'aviso', 'avisos')}</span>` : ''}</div>
    </div>${detalle}</li>`;
}

function seccion(id, tituloS, cuenta, cuerpo, { tono = '', ayuda = '' } = {}) {
  return `<section id="${id}" class="sec ${tono}"><header><h2>${tituloS}</h2><span class="num">${cuenta}</span></header>
    ${ayuda ? `<p class="ayuda">${ayuda}</p>` : ''}${cuerpo}</section>`;
}

export function html() {
  if (d.cargando) return `<p class="cargando" role="status">${esc(d.cargando)}</p>`;
  const avisoModo = d.modo === 'real'
    ? `<p class="demo" role="note">Lee las declaraciones presentadas de la campaña desde OneDrive y las envía desde tu buzón cuando lo confirmas. La descarga desde Quantum la sigue haciendo la skill.${d.prueba ? ' <strong>Modo prueba:</strong> los correos te llegan a ti.' : ''}</p>`
    : '<p class="demo" role="note">Demostración con datos inventados. Inicia sesión para ver las declaraciones reales.</p>';
  if (d.error) return `${avisoModo}<p class="error" role="alert">${esc(d.error)}</p>`;
  const r = calcular();
  if (!r) return `${avisoModo}<p class="vacio">Elige la campaña y pulsa «Cargar campaña».</p>`;

  const sel = seleccion(r);
  const atencion = r.incidencias.length + r.ilegibles.length + r.aplazamientosSinCliente.length + d.datos.erroresMaestro.length;
  const resumen = [
    ['#d-listos', r.listos.length, 'Listos', 'ok'],
    ['#d-atencion', atencion + r.manuales.length, 'Requieren tu atención', atencion + r.manuales.length ? 'mal' : ''],
    ['#d-esperando', r.esperando.length, 'Esperando declaraciones', r.esperando.length ? 'ojo' : ''],
    ['#d-enviados', r.yaEnviados.length, 'Ya enviados', ''],
  ].map(([h, n, t, tono]) => `<a class="tile ${tono}" href="${h}"><span class="n">${n}</span><span class="t">${t}</span></a>`).join('');

  let antes = '';
  if (r.incidencias.length) {
    antes += `<div class="bloque"><h3>Incidencias</h3><p class="ayuda">No se les envía nada hasta resolverlo (en el maestro de correos o en la carpeta) y volver a cargar.</p>
      <ul class="lista">${r.incidencias.map((cl) => fila(cl, { extra: `<span class="pil mal">${esc(cl.avisos[0])}</span>` })).join('')}</ul></div>`;
  }
  if (r.manuales.length) {
    antes += `<div class="bloque"><h3>¿Ya enviado a mano?</h3><p class="ayuda">En Enviados hay un correo de declaraciones a su dirección este mes. Por defecto no se les envía; márcalo si quieres enviarlo igualmente.</p>
      <ul class="lista">${r.manuales.map((cl) => fila(cl, { check: true })).join('')}</ul></div>`;
  }
  if (r.ilegibles.length || r.aplazamientosSinCliente.length) {
    antes += `<div class="bloque"><h3>PDF que no se envían</h3><ul class="ficheros suelto">
      ${r.ilegibles.map((x) => `<li><code>${esc(x.fichero.ruta)}</code> <span class="tenue">${esc(x.error)}</span></li>`).join('')}
      ${r.aplazamientosSinCliente.map((x) => `<li><code>${esc(x.fichero.ruta)}</code> <span class="tenue">aplazamiento${x.nif ? ` de ${esc(x.nif)}, sin declaraciones en esta campaña` : ''}</span></li>`).join('')}
    </ul></div>`;
  }
  if (d.datos.erroresMaestro.length) antes += `<div class="bloque"><h3>Maestro de correos</h3>${d.datos.erroresMaestro.map((e) => `<p class="nota">Fila ${e.fila}: ${esc(e.detalle)}</p>`).join('')}</div>`;

  let listos;
  if (d.confirmando && sel.length) {
    const total = sel.reduce((s, cl) => s + cl.bytes, 0);
    listos = `<div class="confirma"><h3>Vas a enviar ${plural(sel.length, 'correo', 'correos')}</h3>
      <ol class="repaso">${sel.map((cl) => `<li><span class="alias">${esc(cl.titular)}</span><span class="correo">${esc(cl.email)}${cl.cc ? ` · CC ${esc(cl.cc)}` : ''}</span>
        <span class="tenue">${esc(cl.asunto)} · ${plural(cl.adjuntos.length, 'adjunto', 'adjuntos')} · ${kb(cl.bytes)}${cl.totalCargo ? ` · cargo ${esc(euros(cl.totalCargo))}` : ''}</span></li>`).join('')}</ol>
      ${sel.map((cl, i) => `<details ${i === 0 ? 'open' : ''}><summary class="eti">Correo a ${esc(cl.titular)}</summary><div class="vista">${cuerpoHtml(cl.texto, 'assets/logo-firma.jpg')}</div></details>`).join('')}
      <p class="tenue">Total: ${kb(total)}. Tras enviar, cada correo se apunta en el registro de la campaña y se comprueba en Enviados.</p>
      ${d.modo === 'real' && d.prueba ? `<p class="prueba"><strong>Modo prueba:</strong> todos los correos llegan a ${esc(ctx.usuario()?.correo ?? 'tu buzón')}, con el destinatario real en el asunto, y no se apuntan como enviados.</p>` : ''}
      <div class="botones"><button class="b prim ${d.modo === 'real' && !d.prueba ? 'peligro' : ''}" data-accion="decl-enviar" ${d.enviando ? 'disabled' : ''}>${
  d.modo !== 'real' ? `Enviar ${plural(sel.length, 'correo', 'correos')}` : d.prueba ? `Enviar ${plural(sel.length, 'correo', 'correos')} de prueba a mi buzón` : `Enviar ${plural(sel.length, 'correo', 'correos')} a los clientes`}</button>
      <button class="b" data-accion="decl-volver" ${d.enviando ? 'disabled' : ''}>Volver</button></div></div>`;
  } else {
    const env = enviables(r);
    listos = r.listos.length
      ? `<ul class="lista">${r.listos.map((cl) => fila(cl, { check: true })).join('')}</ul>
        <div class="barra"><span>${sel.length} de ${env.length} seleccionados</span>
        <button class="b prim" data-accion="decl-revisar" ${sel.length ? '' : 'disabled'}>Revisar y enviar</button></div>`
      : '<p class="vacio">No hay ningún cliente listo para enviar.</p>';
  }

  const informe = d.informe ? `<div class="bloque informe"><h3>Resultado del envío</h3><ul class="ficheros suelto">
    ${d.informe.map((x) => `<li><span class="pil ${x.ok ? 'ok' : 'mal'}">${x.ok ? 'Enviado' : 'No enviado'}</span> <strong>${esc(x.titular)}</strong> <span class="tenue">${esc(x.email)} · ${esc(x.detalle)}</span></li>`).join('')}</ul></div>` : '';

  return `${avisoModo}
    ${d.datos.avisos.map((a) => `<p class="nota">${esc(a)}</p>`).join('')}
    ${d.aviso ? `<p class="hecho" role="status">${esc(d.aviso)}</p>` : ''}
    ${informe}
    <nav class="tiles" aria-label="Resumen">${resumen}</nav>
    ${antes ? seccion('d-atencion', 'Antes de enviar', atencion + r.manuales.length, antes, { tono: 'atencion' }) : ''}
    ${seccion('d-listos', 'Listos para enviar', r.listos.length, listos, { ayuda: 'Tienen todas las declaraciones que se esperan de ellos y todavía no se les han enviado. Pulsa en un cliente para ver los importes y el correo.' })}
    ${seccion('d-esperando', 'Esperando declaraciones', r.esperando.length, r.esperando.length
    ? `<ul class="lista">${r.esperando.map((cl) => fila(cl, { extra: `<span class="pil ojo">Falta ${esc(cl.faltan.join(', ') || '—')}</span>` })).join('')}</ul>`
    : '<p class="vacio">Nadie esperando.</p>', { ayuda: 'Les falta algún modelo que se espera de ellos (según el maestro o lo que presentaron el periodo anterior). Puede que aún no se haya presentado o descargado de Quantum.' })}
    ${seccion('d-enviados', 'Ya enviados', r.yaEnviados.length, r.yaEnviados.length
    ? `<ul class="lista">${r.yaEnviados.map((cl) => fila(cl, { extra: `<span class="pil ok">${cl.enviado?.via === 'app' ? `${esc(fecha(cl.enviado.cuando))}` : `Control: ${esc(cl.enviado?.cuando ?? 'enviado')}`}</span>` })).join('')}</ul>`
    : '<p class="vacio">Todavía no se ha enviado nada en esta campaña.</p>')}
    ${r.noSeEnvia.length ? `<details class="sec plegada"><summary>No se envían por correo (${r.noSeEnvia.length})</summary>
      <p class="ayuda">En el maestro de correos tienen NADA en EMAIL. La app no les envía nada.</p>
      <ul class="lista">${r.noSeEnvia.map((cl) => fila(cl, { extra: '<span class="pil">Maestro: NADA</span>' })).join('')}</ul></details>` : ''}
    <footer class="pie">Carpetas: ${d.c.carpetas.map((x) => `<code>${esc(x)}</code>`).join(' · ')} · ${plural(d.datos.nFicheros, 'PDF', 'PDF')} · Registro: <code>${esc(d.c.registroEnvios)}</code></footer>`;
}

// ---- Envío ---------------------------------------------------------------------------------
async function enviar() {
  if (d.enviando) return;
  const r = calcular();
  const sel = seleccion(r);
  if (!sel.length) return;
  if (d.modo !== 'real') {
    const cuando = new Date().toISOString();
    for (const cl of sel) d.datos.enviosApp[cl.nif] = { cuando, quien: 'demostración' };
    d.confirmando = false;
    d.aviso = `Demostración: ${plural(sel.length, 'correo marcado', 'correos marcados')} como enviados. No ha salido ningún correo real.`;
    ctx.dibujar(); return;
  }
  const yo = ctx.usuario()?.correo;
  const prueba = d.prueba;
  if (prueba && !yo) { d.aviso = 'No sé cuál es tu buzón: vuelve a iniciar sesión.'; ctx.dibujar(); return; }
  d.enviando = true; d.informe = []; d.aviso = null;
  const desde = new Date(Date.now() - 5 * 60000).toISOString();
  const logo = { bytes: new Uint8Array(await (await fetch('assets/logo-firma.jpg')).arrayBuffer()), cid: CID_LOGO };
  const salidos = [];
  for (const [i, cl] of sel.entries()) {
    d.cargando = `${prueba ? 'Prueba: e' : 'E'}nviando ${i + 1} de ${sel.length}: ${cl.titular}…`; ctx.dibujar();
    const fila2 = { nif: cl.nif, titular: cl.titular, email: cl.email, ok: false, detalle: '' };
    d.informe.push(fila2);
    try {
      if (textoIncompleto(cl.texto)) throw new Error('El texto tiene partes por completar');
      if (!emailValido(cl.email)) throw new Error('Correo no válido');
      const adjuntos = await descargarAdjuntos(cl.adjuntos);
      for (const a of adjuntos) if (new TextDecoder().decode(a.bytes.slice(0, 5)) !== '%PDF-') throw new Error(`${a.nombre} no es un PDF válido`);
      const cc = prueba ? [] : cl.cc.split(/[;,]/).map((x) => x.trim()).filter(Boolean);
      const asunto = prueba ? `[PRUEBA para ${cl.email}${cc.length ? ` CC ${cc.join(', ')}` : ''}] ${cl.asunto}` : cl.asunto;
      const para = prueba ? yo : cl.email;
      await graph.enviarCorreo({ para, cc, asunto, html: cuerpoHtml(cl.texto), adjuntos, logo });
      const nombres = adjuntos.map((a) => a.nombre);
      salidos.push({ cl, asunto, para, nombres, fila: fila2 });
      fila2.ok = true;
      fila2.detalle = `${plural(nombres.length, 'adjunto', 'adjuntos')}; comprobando en Enviados…`;
      if (!prueba) {
        try {
          d.datos.enviosApp = await registrarEnvio(d.c, cl.nif, {
            cuando: new Date().toISOString(), quien: yo ?? '', para: cl.email, cc: cl.cc, asunto: cl.asunto,
            adjuntos: cl.adjuntos.map((a) => ({ nombre: a.nombre, id: a.id, modificado: a.modificado })),
            total: cl.totalCargo,
          });
        } catch (e) {
          fila2.detalle += ` · OJO: enviado pero no se ha podido apuntar en el registro (${e.message})`;
        }
      }
    } catch (e) {
      fila2.detalle = e.message;
      d.aviso = `Se ha detenido en ${cl.titular}. Los anteriores sí han salido. Revisa el error antes de seguir.`;
      break;
    }
  }
  d.cargando = 'Comprobando en Enviados…'; ctx.dibujar();
  await new Promise((res) => setTimeout(res, 4000));
  for (const s of salidos) {
    let vistos = null;
    for (let intento = 0; intento < 3 && !vistos; intento++) {
      try { vistos = await graph.buscarEnviado(s.asunto, s.para, desde); } catch { vistos = null; }
      if (!vistos) await new Promise((res) => setTimeout(res, 3000));
    }
    const extra = s.fila.detalle.includes('OJO') ? s.fila.detalle.slice(s.fila.detalle.indexOf(' · OJO')) : '';
    if (!vistos) { s.fila.detalle = `Enviado, pero todavía no aparece en Enviados: compruébalo en Outlook${extra}`; continue; }
    const faltan = s.nombres.filter((n) => !vistos.includes(n));
    s.fila.ok = !faltan.length;
    s.fila.detalle = (faltan.length ? `En Enviados faltan adjuntos: ${faltan.join(', ')}` : `Comprobado en Enviados con sus ${plural(s.nombres.length, 'adjunto', 'adjuntos')}`) + extra;
  }
  d.enviando = false; d.confirmando = false; d.cargando = null;
  const bien = d.informe.filter((x) => x.ok).length;
  if (!d.aviso) d.aviso = prueba ? `Prueba terminada: ${plural(bien, 'correo', 'correos')} en tu buzón. A los clientes no les ha llegado nada.` : `${plural(bien, 'correo enviado', 'correos enviados')} a los clientes.`;
  ctx.dibujar();
}

// ---- Acciones ------------------------------------------------------------------------------
export function accion(acc, el) {
  const id = el.dataset.id;
  if (acc === 'decl-cargar') { cargar(document.getElementById('sel-campana')?.value); return; }
  if (acc === 'decl-enviar') { enviar(); return; }
  const r = calcular();
  if (acc === 'decl-abrir') d.abiertos.has(id) ? d.abiertos.delete(id) : d.abiertos.add(id);
  else if (acc === 'decl-marcar') {
    const cl = r.clientes.find((x) => x.nif === id);
    if (porDefectoFuera(cl)) { el.checked ? d.incluidos.add(id) : d.incluidos.delete(id); } else { el.checked ? d.excluidos.delete(id) : d.excluidos.add(id); }
  } else if (acc === 'decl-revisar') { d.confirmando = true; d.informe = null; } else if (acc === 'decl-volver') d.confirmando = false;
  else if (acc === 'decl-editar') { d.editando = id; d.abiertos.add(id); } else if (acc === 'decl-cancelar-texto') d.editando = null;
  else if (acc === 'decl-restaurar-texto') { delete d.textos[id]; d.editando = null; } else return;
  ctx.dibujar();
}

export function enviarFormulario(form) {
  if (form.dataset.accion !== 'decl-guardar-texto') return false;
  const texto = String(new FormData(form).get('texto')).replace(/\r\n/g, '\n').trim();
  d.textos[form.dataset.id] = texto;
  d.editando = null;
  d.aviso = textoIncompleto(texto) ? 'Texto guardado, pero todavía tiene partes entre [corchetes]: no se podrá enviar así.' : 'Texto guardado. Revísalo en la vista previa.';
  ctx.dibujar();
  return true;
}
