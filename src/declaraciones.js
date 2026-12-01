// Envío de declaraciones presentadas (trimestrales y 202) a cada cliente.
//
// Funciones puras: leen el texto de los PDF de la AEAT, deciden a quién se envía qué y redactan el correo.
// No leen OneDrive ni envían nada; así se prueban enteras sin riesgo.
//
// Regla de oro (RGPD): cada PDF se asigna al cliente por el NIF del DECLARANTE que figura dentro del PDF,
// nunca por el nombre del fichero. Lo que no se lee con seguridad no se envía: se pregunta.

import { lineas } from './dividir.js?v=mx4hnosh';

export const RE_NIF = /\b([0-9]{8}[A-Z]|[XYZKLM][0-9]{7}[A-Z]|[ABCDEFGHJNPQRSUVW][0-9]{7}[0-9A-J])\b/;
const RE_IMPORTE = /^-?\d{1,3}(?:\.\d{3})*,\d{2}$/;
const RE_IBAN = /\bES\d{2}(?: ?\d{4}){5}\b/;

const ORDINAL = { 1: 'primer', 2: 'segundo', 3: 'tercer', 4: 'cuarto' };
const MESES_MIN = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** Modelos que se presentan en las campañas trimestrales. */
export const MODELOS_TRIMESTRALES = ['111', '115', '123', '124', '130', '131', '136', '216', '303', '309', '349'];
const INFORMATIVOS = ['349'];

/** Nombre de cada modelo en el correo. */
export const NOMBRE_MODELO = {
  111: 'retenciones', 115: 'retenciones del alquiler', 123: 'retenciones de capital mobiliario',
  124: 'retenciones de capital mobiliario', 130: 'pago fraccionado del IRPF', 131: 'pago fraccionado del IRPF',
  136: 'gravamen especial sobre premios', 202: 'pago fraccionado del Impuesto sobre Sociedades',
  216: 'retenciones de no residentes', 303: 'IVA', 309: 'IVA no periódico', 349: 'operaciones intracomunitarias',
};

// ---- Números y fechas -------------------------------------------------------------------

export function aNumero(t) {
  return Number(String(t).replace(/\./g, '').replace(',', '.'));
}

export function euros(n) {
  const [ent, dec] = Math.abs(n).toFixed(2).split('.');
  return `${n < 0 ? '-' : ''}${ent.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${dec} €`;
}

/** IBAN en bloques de 4: ES09 0081 1543 8300 0148 7057 */
export function ibanBonito(iban) {
  return String(iban).replace(/\s+/g, '').replace(/(.{4})(?=.)/g, '$1 ');
}

const iso = (d) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;

/** Domingo de Pascua (algoritmo de Meeus). */
function pascua(anio) {
  const a = anio % 19, b = Math.floor(anio / 100), c = anio % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31), dia = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(anio, mes - 1, dia));
}

/** Festivos nacionales comunes a toda España (los que mueven los plazos de la AEAT). */
export function festivosNacionales(anio) {
  const viernesSanto = new Date(pascua(anio).getTime() - 2 * 86400000);
  return new Set([`${anio}-01-01`, `${anio}-01-06`, iso(viernesSanto), `${anio}-05-01`, `${anio}-08-15`,
    `${anio}-10-12`, `${anio}-11-01`, `${anio}-12-06`, `${anio}-12-08`, `${anio}-12-25`]);
}

/** Si el día cae en sábado, domingo o festivo nacional, pasa al siguiente día hábil. Devuelve 'AAAA-MM-DD'. */
export function diaHabil(anio, mes, dia) {
  const d = new Date(Date.UTC(anio, mes - 1, dia));
  for (;;) {
    const s = d.getUTCDay();
    if (s !== 0 && s !== 6 && !festivosNacionales(d.getUTCFullYear()).has(iso(d))) return iso(d);
    d.setUTCDate(d.getUTCDate() + 1);
  }
}

export function fechaLarga(isoFecha) {
  const [, m, d] = isoFecha.split('-').map(Number);
  return `${d} de ${MESES_MIN[m - 1]}`;
}

// ---- Campañas -------------------------------------------------------------------------

/**
 * Campaña: qué se presenta, en qué carpetas está y dónde se lleva el control.
 * @param {{ trimestre?: number, p202?: number, anio: number }} c  anio = año del periodo
 */
export function campana({ trimestre = null, p202 = null, anio }) {
  const carpetas = [];
  const partes = [];
  if (trimestre) { carpetas.push(`${anio}/${trimestre}T`); partes.push(`${trimestre}T ${anio}`); }
  if (p202) { carpetas.push(`${anio}/IMPUESTO SOBRE SOCIEDADES/${p202}P 202 ${anio}`); partes.push(`202 ${p202}P ${anio}`); }
  // Mes en que se presenta: 1T abril, 2T julio, 3T octubre, 4T enero del año siguiente; 202: abril, octubre, diciembre.
  const mesPres = trimestre ? [4, 7, 10, 1][trimestre - 1] : [4, 10, 12][p202 - 1];
  const anioPres = trimestre === 4 ? anio + 1 : anio;
  const clave = partes.join(' + ');
  const carpetaControl = trimestre ? `${anio}/${trimestre}T` : `${anio}/IMPUESTO SOBRE SOCIEDADES`;
  const control = trimestre ? `${carpetaControl}/CONTROL ENVIOS DECLARACIONES ${trimestre}T ${anio}.xlsx`
    : `${carpetaControl}/CONTROL ENVIOS 202 ${p202}P ${anio}.xlsx`;
  const modelos = [...(trimestre ? MODELOS_TRIMESTRALES : []), ...(p202 ? ['202'] : [])];
  // Periodo anterior, para saber qué presentó cada cliente la última vez.
  const anterior = {
    trimestre: trimestre ? (trimestre === 1 ? { t: 4, anio: anio - 1 } : { t: trimestre - 1, anio }) : null,
    p202: p202 ? (p202 === 1 ? { p: 3, anio: anio - 1 } : { p: p202 - 1, anio }) : null,
  };
  return {
    clave, trimestre, p202, anio, carpetas, carpetaControl, control, modelos, anterior,
    mesPresentacion: { mes: mesPres, anio: anioPres },
    registroEnvios: `${carpetaControl}/ENVIOS APP ${clave}.json`,
  };
}

/** Campaña que toca según el mes en que se está (null fuera de campaña). */
export function campanaDelMes(mes, anio) {
  switch (mes) {
    case 1: return campana({ trimestre: 4, anio: anio - 1 });
    case 4: return campana({ trimestre: 1, p202: 1, anio });
    case 7: return campana({ trimestre: 2, anio });
    case 10: return campana({ trimestre: 3, p202: 2, anio });
    case 12: return campana({ p202: 3, anio });
    default: return null;
  }
}

/** Campañas que se pueden elegir en la pantalla: las del año en curso y el anterior, la más reciente primero. */
export function campanasElegibles(hoy = new Date()) {
  const lista = [];
  for (const anio of [hoy.getFullYear() - 1, hoy.getFullYear()]) {
    for (const mes of [1, 4, 7, 10, 12]) {
      const presentacion = new Date(anio, mes - 1, 1);
      if (presentacion <= hoy) lista.push(campanaDelMes(mes, anio));
    }
  }
  return lista.reverse();
}

/** La campaña por defecto: la del mes, o la última que ha empezado. */
export function campanaPorDefecto(hoy = new Date()) {
  return campanaDelMes(hoy.getMonth() + 1, hoy.getFullYear()) ?? campanasElegibles(hoy)[0];
}

/** Día de cargo de una autoliquidación domiciliada: último día del plazo, corrido al siguiente hábil. */
export function fechaCargo(modelo, c) {
  if (String(modelo) === '202') {
    const mes = [4, 10, 12][c.p202 - 1];
    return diaHabil(c.anio, mes, 20);
  }
  if (c.trimestre === 4) {
    // 4T: retenciones (111, 115, 123…) hasta el 20 de enero; IVA, IRPF y 349 hasta el 30 de enero.
    const dia = ['111', '115', '123', '124', '216'].includes(String(modelo)) ? 20 : 30;
    return diaHabil(c.anio + 1, 1, dia);
  }
  return diaHabil(c.anio, [4, 7, 10][c.trimestre - 1], 20);
}

// ---- Lectura del PDF --------------------------------------------------------------------

/** Texto de cada página como lista de líneas (de arriba abajo). */
export function lineasDePaginas(paginas) {
  return paginas.map((items) => lineas(items).map((f) => f.items.map((i) => i.str.trim()).join(' ').replace(/\s+/g, ' ').trim()));
}

/**
 * Lee una autoliquidación presentada (justificante de la AEAT tal como lo descarga Quantum).
 * @param {string[][]} pags  Líneas de texto por página (ver lineasDePaginas)
 * @returns {{ ok: boolean, error?: string, modelo, nif, titular, ejercicio, periodo, resultado, importe, iban, pago, nrc, complementaria, aplazamiento }}
 */
export function analizarDeclaracion(pags) {
  if (!pags.length || !pags.some((p) => p.length)) return { ok: false, error: 'El PDF no tiene texto (¿escaneado o vacío?)' };
  const todo = pags.flat();
  // La primera página es la hoja de la presentación (datos del PRESENTADOR). El modelo empieza en la segunda.
  const esHojaPresentacion = pags.length > 1 && pags[0].some((l) => /INFORMACI[ÓO]N DE LA PRESENTACI[ÓO]N/i.test(l));
  const form = esHojaPresentacion ? pags.slice(1).flat() : todo;
  const texto = form.join('\n');

  const modelo = (todo.join('\n').match(/Modelo\s+(\d{3})\b/) ?? [])[1] ?? null;
  if (!modelo) {
    // Solicitudes y concesiones de aplazamiento: no son una autoliquidación; se identifican para avisar.
    if (/aplazamiento|fraccionamiento/i.test(todo.join(' '))) {
      const nifs = todo.join(' ').match(new RegExp(RE_NIF.source, 'g')) ?? [];
      return { ok: false, tipo: 'APLAZAMIENTO', nif: nifs.find((n) => n !== 'B84860295') ?? null, error: 'Documento de aplazamiento, no es una autoliquidación' };
    }
    return { ok: false, error: 'No encuentro el número de modelo' };
  }

  const ejercicio = (texto.match(/Ejercicio[^0-9\n]{0,80}?(20\d{2})\b/) ?? [])[1] ?? null;
  const periodo = (texto.match(/Per[íi]odo[^A-Z0-9\n]{0,80}?\b([1-4]T|[1-3]P|0A|0[1-9]|1[0-2])\b/) ?? [])[1] ?? null;

  // NIF del declarante: la primera línea del modelo que empieza por un NIF (debajo del rótulo "NIF / Apellidos y nombre…").
  let nif = null, titular = '';
  for (const l of form) {
    if (/presentador|representante/i.test(l)) continue;
    const m = l.match(new RegExp(`^${RE_NIF.source}\\s*(.*)$`));
    if (m) {
      nif = m[1];
      titular = m[2].split(/\s\(\d\)|\sP[áa]gina\s|\sEjercicio\b|\sPer[íi]odo\b/)[0].trim();
      break;
    }
  }
  if (!nif) return { ok: false, modelo, error: 'No encuentro el NIF del declarante' };

  // Casilla marcada: "X Declaración negativa" o "(5) X Autoliquidación negativa".
  const marcada = (re) => form.some((l) => new RegExp(`(?:^|\\s)X\\s*${re.source}`, 'i').test(l));
  const negativa = marcada(/(Declaraci[óo]n |Autoliquidaci[óo]n )?negativa\b/);
  const sinActividad = marcada(/Sin actividad\b/);
  const complementaria = form.some((l) => /^X\b.*complementaria/i.test(l));
  const aplazamiento = /aplazamiento|reconocimiento de deuda/i.test(texto);

  // Bloque de ingreso: "Importe … I 936,55" o "Importe … I" con el importe en la línea siguiente.
  let ingreso = null, iLineaIngreso = -1;
  for (let i = 0; i < form.length; i++) {
    const l = form[i];
    if (!/Importe/i.test(l)) continue;
    const m = l.match(/\sI\s+(-?\d{1,3}(?:\.\d{3})*,\d{2})\b/) ?? l.match(/\sI(?:\s+A deducir)?\s*$/);
    if (!m) continue;
    iLineaIngreso = i;
    if (m[1]) ingreso = aNumero(m[1]);
    else {
      const sig = (form[i + 1] ?? '').split(/\s+/)[0];
      if (RE_IMPORTE.test(sig)) ingreso = aNumero(sig);
    }
    break;
  }
  let compensar = null, devolver = null;
  for (const l of form) {
    const c = l.match(/^C\s+(-?\d{1,3}(?:\.\d{3})*,\d{2})$/);
    if (c) compensar = Math.abs(aNumero(c[1]));
    const d = l.match(/(?:^|\s)D\s+(\d{1,3}(?:\.\d{3})*,\d{2})$/);
    if (d) devolver = aNumero(d[1]);
  }

  const ibanes = [];
  form.forEach((l, i) => { const m = l.match(RE_IBAN); if (m) ibanes.push({ i, iban: m[0].replace(/\s/g, '') }); });
  const ibanCerca = (desde) => (ibanes.find((x) => x.i >= desde) ?? ibanes[0] ?? {}).iban ?? null;

  const nrc = (todo.join('\n').match(/NRC:\s*([A-Z0-9]{10,})/) ?? [])[1] ?? null;
  let forma = null;
  const iForma = form.findIndex((l) => /Forma de pago/i.test(l));
  if (iForma >= 0) {
    const ventana = form.slice(iForma, iForma + 3).join(' ');
    if (/Domiciliaci[óo]n/i.test(ventana)) forma = 'DOMICILIACION';
    else if (/Efectivo/i.test(ventana)) forma = 'EFECTIVO';
    else if (/Adeudo en cuenta/i.test(ventana)) forma = 'ADEUDO';
    else if (/Reconocimiento de deuda/i.test(ventana)) forma = 'DEUDA';
  }

  let resultado, importe = null, iban = null, pago = null;
  if (INFORMATIVOS.includes(modelo)) resultado = 'INFORMATIVA';
  else if (sinActividad) resultado = 'SIN_ACTIVIDAD';
  else if (compensar !== null) { resultado = 'COMPENSAR'; importe = compensar; }
  else if (devolver !== null) { resultado = 'DEVOLVER'; importe = devolver; iban = ibanCerca(0); }
  else if (ingreso !== null && ingreso > 0) {
    resultado = 'INGRESO'; importe = ingreso; iban = ibanCerca(iLineaIngreso);
    pago = nrc ? 'NRC' : forma ?? (iban ? 'DOMICILIACION' : null);
  } else if (negativa || ingreso === 0 || iLineaIngreso >= 0) resultado = 'CERO';
  else return { ok: false, modelo, nif, error: 'No consigo leer el resultado (a ingresar, a compensar, a devolver o cero)' };

  return { ok: true, modelo, nif, titular, ejercicio, periodo, resultado, importe, iban, pago, nrc, complementaria, aplazamiento };
}

// ---- Maestro de correos ------------------------------------------------------------------

const normaCab = (t) => String(t ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
export const emailValido = (e) => /^[^\s@;,]+@[^\s@;,]+\.[^\s@;,]+$/.test(e);

/** Lista de modelos de un texto como "130, 303 y 349" → ['130', '303', '349']. */
export function listaModelos(t) {
  return [...new Set((String(t ?? '').match(/\b\d{3}\b/g) ?? []))];
}

/**
 * Lee el maestro de correos de declaraciones (primera hoja).
 * @returns {{ filas: Map<string, object>, errores: Array<{fila, detalle}> }}  filas por NIF
 */
export function leerMaestroDecl(tabla) {
  const iCab = tabla.findIndex((f) => f && f.some((c) => normaCab(c) === 'NIF'));
  if (iCab < 0) return { filas: new Map(), errores: [{ fila: 1, detalle: 'No encuentro la columna NIF en el maestro de correos' }] };
  const cab = tabla[iCab].map(normaCab);
  const col = (nombre) => cab.findIndex((c) => c.startsWith(nombre));
  const c = { nif: col('NIF'), titular: col('TITULAR'), email: col('EMAIL'), cc: col('CC'), saludo: col('NOMBRE SALUDO'), notas: col('NOTAS'), esperados: col('MODELOS ESPERADOS') };
  const filas = new Map(), errores = [];
  tabla.slice(iCab + 1).forEach((f, i) => {
    if (!f) return;
    const v = (k) => (c[k] >= 0 && f[c[k]] != null ? String(f[c[k]]).trim() : '');
    const nif = v('nif').toUpperCase().replace(/[\s.-]/g, '');
    if (!nif) return;
    const fila = { nif, titular: v('titular'), email: v('email'), cc: v('cc'), saludo: v('saludo'), notas: v('notas'),
      esperados: listaModelos(v('esperados')), filaExcel: iCab + i + 2 };
    if (filas.has(nif)) errores.push({ fila: fila.filaExcel, detalle: `NIF ${nif} repetido en el maestro` });
    else filas.set(nif, fila);
  });
  return { filas, errores };
}

/** Del Excel de control de la campaña: NIF → { estado, fechaEnvio } */
export function leerControlDecl(tabla) {
  const salida = new Map();
  if (!tabla) return salida;
  const iCab = tabla.findIndex((f) => f && f.some((c) => normaCab(c) === 'NIF'));
  if (iCab < 0) return salida;
  const cab = tabla[iCab].map(normaCab);
  const iNif = cab.indexOf('NIF'), iEstado = cab.indexOf('ESTADO'), iFecha = cab.findIndex((x) => x.startsWith('FECHA ENVIO'));
  for (const f of tabla.slice(iCab + 1)) {
    const nif = String(f?.[iNif] ?? '').toUpperCase().trim();
    if (nif) salida.set(nif, { estado: String(f[iEstado] ?? '').toUpperCase().trim(), fechaEnvio: f[iFecha] ?? null });
  }
  return salida;
}

// ---- Texto del correo --------------------------------------------------------------------

/** "Modelo 303 (IVA)"; el 202 va solo como "Modelo 202" (la frase de entrada ya dice qué es). */
function nombreLinea(modelo) {
  return modelo === '202' ? 'Modelo 202' : `Modelo ${modelo} (${NOMBRE_MODELO[modelo] ?? 'autoliquidación'})`;
}

function lineaModelo(d, detalleCargo) {
  const nombre = nombreLinea(d.modelo);
  switch (d.resultado) {
    case 'INGRESO':
      return `${nombre}: ${euros(d.importe)} a pagar.${detalleCargo ? ` Se cargará el ${fechaLarga(d.fechaCargo)} en la cuenta ${ibanBonito(d.iban)}.` : ''}`;
    case 'COMPENSAR': return `${nombre}: sale a compensar ${euros(d.importe)}. No hay cargo; lo descontaremos en las próximas declaraciones.`;
    case 'DEVOLVER': return `${nombre}: sale a devolver ${euros(d.importe)}. Hacienda lo ingresará en la cuenta ${ibanBonito(d.iban ?? '')} (suele tardar unas semanas).`;
    case 'SIN_ACTIVIDAD': return `${nombre}: sin actividad, no hay que pagar nada.`;
    case 'INFORMATIVA': return `${nombre}: es solo informativo, no hay pago.`;
    default: return `${nombre}: sale a cero, no hay que pagar nada.`;
  }
}

const ORDEN = { INGRESO: 0, DEVOLVER: 1, COMPENSAR: 2, CERO: 3, SIN_ACTIVIDAD: 3, INFORMATIVA: 4 };

/**
 * Asunto y texto del correo de un cliente. Si alguna línea no se puede redactar con seguridad
 * (pago sin domiciliar, complementaria, aplazamiento), el texto lleva [corchetes] para que se complete a mano.
 */
/**
 * Interpreta la columna NOMBRE SALUDO: "Laura" → Hola Laura; "(genérico: "Hola,", plural)" → Hola, en plural;
 * "chicos" o "Ana y Luis" → plural. Vacío → Buenos días.
 */
export function interpretarSaludo(s) {
  const t = String(s ?? '').trim();
  if (!t) return { inicio: 'Buenos días,', plural: false };
  if (t.startsWith('(')) return { inicio: 'Hola,', plural: /plural/i.test(t) };
  // Saludo completo escrito en el maestro: "Buenos días Saulo Fabricio" → tal cual, con coma.
  if (/^(buenos d[íi]as|buenas tardes|buenas|hola|estimad[oa]s?)\b/i.test(t)) {
    return { inicio: t.endsWith(',') ? t : `${t},`, plural: /\s(y|e)\s/i.test(t) || /\b(chic[oa]s|a tod[oa]s|equipo)\b/i.test(t) };
  }
  const plural = /^(chic[oa]s|a tod[oa]s|equipo)$/i.test(t) || /\s(y|e)\s/i.test(t);
  return { inicio: `Hola ${t},`, plural };
}

export function redactarCorreo({ saludo, decls, c }) {
  const sal = interpretarSaludo(saludo);
  const v = sal.plural ? { adjunto: 'Os adjunto', revisa: 'revisad', tienes: 'nos tenéis' } : { adjunto: 'Te adjunto', revisa: 'revisa', tienes: 'nos tienes' };
  const solo202 = decls.every((d) => d.modelo === '202');
  const asunto = solo202 ? 'Pago fraccionado Impuesto sobre Sociedades' : 'Declaraciones trimestrales';
  const ordenadas = [...decls].sort((a, b) => ORDEN[a.resultado] - ORDEN[b.resultado] || a.modelo.localeCompare(b.modelo));
  const domiciliados = ordenadas.filter((d) => d.resultado === 'INGRESO' && d.pago === 'DOMICILIACION');
  const cuentas = new Set(domiciliados.map((d) => `${d.iban}|${d.fechaCargo}`));
  const detallePorLinea = cuentas.size > 1;
  const pendientesTexto = [];

  const vinetas = ordenadas.map((d) => {
    if (d.resultado === 'INGRESO' && d.pago !== 'DOMICILIACION') {
      const como = d.pago === 'NRC' ? `pagado con NRC ${d.nrc}` : d.pago === 'EFECTIVO' ? 'forma de pago: efectivo'
        : d.pago === 'DEUDA' ? 'con reconocimiento de deuda' : 'sin domiciliación';
      pendientesTexto.push(`Modelo ${d.modelo}: ${como}`);
      return `${nombreLinea(d.modelo)}: ${euros(d.importe)}. [${como}: escribe cómo se paga]`;
    }
    return lineaModelo(d, detallePorLinea);
  });
  for (const d of ordenadas) {
    if (d.complementaria) pendientesTexto.push(`Modelo ${d.modelo}: es complementaria`);
    if (d.aplazamiento) pendientesTexto.push(`Modelo ${d.modelo}: menciona un aplazamiento`);
  }

  const intro = solo202
    ? `${v.adjunto} el pago fraccionado del Impuesto sobre Sociedades del ${ORDINAL[c.p202]} periodo de ${c.anio}, ya presentado:`
    : `${v.adjunto} las declaraciones del ${ORDINAL[c.trimestre]} trimestre de ${c.anio}, ya presentadas:`;
  const partes = [sal.inicio, intro, vinetas.map((x) => `• ${x}`).join('\n')];
  if (domiciliados.length && !detallePorLinea) {
    const total = domiciliados.reduce((s, d) => s + d.importe, 0);
    const d = domiciliados[0];
    partes.push(domiciliados.length > 1
      ? `En total se cargarán ${euros(total)} el ${fechaLarga(d.fechaCargo)} en la cuenta ${ibanBonito(d.iban)}.`
      : `Se cargará el ${fechaLarga(d.fechaCargo)} en la cuenta ${ibanBonito(d.iban)}.`);
  }
  const hayCuenta = ordenadas.some((d) => d.iban && ['INGRESO', 'DEVOLVER'].includes(d.resultado));
  partes.push(`${hayCuenta ? `Por favor, ${v.revisa} que la cuenta bancaria es correcta. ` : ''}Cualquier asunto, ${v.tienes} a ${sal.plural ? 'vuestra' : 'tu'} disposición.`);
  if (pendientesTexto.length && !vinetas.some((v) => v.includes('['))) partes.push('[Revisa el texto: ' + pendientesTexto.join('; ') + ']');
  return { asunto, texto: partes.join('\n\n'), pendientesTexto, totalCargo: domiciliados.reduce((s, d) => s + d.importe, 0) };
}

/** ¿El texto todavía tiene algo por completar entre corchetes? */
export const textoIncompleto = (t) => /\[[^\]]*\]/.test(t);

// ---- Pre-chequeo -----------------------------------------------------------------------

export const ESTADO_D = {
  LISTO: 'LISTO', ESPERANDO: 'ESPERANDO', YA_ENVIADO: 'YA_ENVIADO', INCIDENCIA: 'INCIDENCIA', MANUAL: 'POSIBLE_MANUAL', NO_SE_ENVIA: 'NO_SE_ENVIA',
};

const ASUNTO_DECL = /declaraci|impuesto|trimestr|pago fraccionado|modelo \d{3}|\b[1-4]t\b/i;

/**
 * Decide qué se envía a quién.
 * @param {object} e
 * @param {object} e.c              Campaña (ver campana())
 * @param {Map}    e.maestro        NIF → fila del maestro (leerMaestroDecl)
 * @param {Array}  e.declaraciones  [{ fichero: { id, nombre, ruta, bytes, modificado }, ...analizarDeclaracion() }]
 * @param {Array}  e.ilegibles      [{ fichero, error }]
 * @param {Map}    e.anteriores     NIF → Set de modelos presentados en el periodo anterior
 * @param {object} e.enviosApp      NIF → { cuando, quien, para, adjuntos: [{ nombre, modificado }] }
 * @param {Map}    e.control        NIF → { estado, fechaEnvio } (Excel de control de la skill)
 * @param {Array}  e.enviadosOutlook [{ para, asunto, cuando }] desde el día 1 del mes de presentación
 */
export function prechequeoDecl({ c, maestro, declaraciones = [], ilegibles = [], aplazamientos = [], anteriores = new Map(), nombres = new Map(), enviosApp = {}, control = new Map(), enviadosOutlook = [] }) {
  const porNif = new Map();
  for (const d of declaraciones) {
    if (!porNif.has(d.nif)) porNif.set(d.nif, []);
    porNif.get(d.nif).push(d);
  }
  const nifs = new Set([...porNif.keys()]);
  // Quien presentó algo de esta campaña en el periodo anterior también debería aparecer ahora.
  for (const [nif, mods] of anteriores) if (nif && [...mods].some((m) => c.modelos.includes(m))) nifs.add(nif);

  const clientes = [];
  for (const nif of nifs) {
    const decls = (porNif.get(nif) ?? []).map((d) => ({ ...d, fechaCargo: d.resultado === 'INGRESO' ? fechaCargo(d.modelo, c) : null }));
    const fila = maestro.get(nif) ?? null;
    const cli = {
      nif, titular: fila?.titular || decls[0]?.titular || nombres.get(nif) || '', email: fila?.email ?? '', cc: fila?.cc ?? '',
      saludo: fila?.saludo ?? '', notasMaestro: fila?.notas ?? '', decls, avisos: [], faltan: [], esperados: [],
      estado: null, asunto: '', texto: '', reenvio: false, totalCargo: 0,
      adjuntos: decls.map((d) => d.fichero),
      bytes: decls.reduce((s, d) => s + (d.fichero.bytes ?? 0), 0),
    };
    clientes.push(cli);

    // Modelos que se esperan en esta campaña.
    const previos = anteriores.get(nif) ?? new Set();
    let esperados;
    if (fila?.esperados.length) {
      esperados = fila.esperados.filter((m) => c.modelos.includes(m) && m !== '202');
      if (c.p202 && (fila.esperados.includes('202') || previos.has('202'))) esperados.push('202');
    } else {
      esperados = [...previos].filter((m) => c.modelos.includes(m));
      if (decls.length && c.trimestre) cli.avisos.push('Modelos esperados sin validar en el maestro: se compara con el periodo anterior');
    }
    // En una campaña solo de 202 lo único que se espera es el 202.
    if (!c.trimestre) esperados = ['202'];
    cli.esperados = [...new Set(esperados)];
    const presentados = new Set(decls.map((d) => d.modelo));
    cli.faltan = cli.esperados.filter((m) => !presentados.has(m));

    // En el maestro con EMAIL = NADA (o NO ENVIAR): no se le envía por correo.
    if (fila && /^(nada|no enviar|no se envia|no se envía)$/i.test(fila.email)) {
      cli.estado = ESTADO_D.NO_SE_ENVIA;
      if (decls.length) Object.assign(cli, redactarCorreo({ saludo: '', decls: cli.decls, c }));
      continue;
    }

    // Bloqueos.
    const problemas = [];
    const repetidos = [...presentados].filter((m) => decls.filter((d) => d.modelo === m).length > 1);
    if (repetidos.length) problemas.push(`Hay dos PDF del modelo ${repetidos.join(', ')}: deja solo el bueno`);
    for (const d of decls) {
      const periodoOk = d.modelo === '202' ? (!d.periodo || d.periodo === `${c.p202}P`) : d.periodo === `${c.trimestre}T`;
      const ejercicioOk = !d.ejercicio || Number(d.ejercicio) === c.anio;
      if (!periodoOk || !ejercicioOk) problemas.push(`${d.fichero.nombre} es del periodo ${d.periodo ?? '?'} ${d.ejercicio ?? ''}, no de esta campaña`);
      if (d.modelo !== '202' && !c.modelos.includes(d.modelo)) problemas.push(`${d.fichero.nombre}: el modelo ${d.modelo} no es de esta campaña`);
      if (d.resultado === 'INGRESO' && d.pago === 'DOMICILIACION' && !d.iban) problemas.push(`Modelo ${d.modelo}: domiciliado pero no leo la cuenta`);
    }
    if (decls.length && !fila) problemas.push('No está en el maestro de correos: añádelo con su correo y vuelve a cargar');
    else if (decls.length && !emailValido(cli.email)) problemas.push(cli.email ? `Correo mal escrito: ${cli.email}` : 'Sin correo en el maestro');
    if (cli.cc && !cli.cc.split(/[;,]/).map((x) => x.trim()).filter(Boolean).every(emailValido)) problemas.push(`Copia (CC) mal escrita: ${cli.cc}`);
    if (decls.length && !cli.saludo) cli.avisos.push('Sin nombre para el saludo en el maestro: empieza por «Buenos días,»');

    if (decls.length) Object.assign(cli, redactarCorreo({ saludo: saludoValido(cli.saludo) ? cli.saludo : '', decls: cli.decls, c }));
    // Aplazamientos: no se redacta nada sin que lo decida Alba.
    cli.aplazamientos = aplazamientos.filter((a) => a.nif === nif).map((a) => a.fichero);
    if (decls.length && cli.aplazamientos.length) {
      cli.avisos.push(`Tiene documentos de aplazamiento: ${cli.aplazamientos.map((f) => f.nombre).join(', ')}`);
      cli.texto += `\n\n[Hay ${cli.aplazamientos.length === 1 ? 'un documento' : 'documentos'} de aplazamiento en la carpeta: escribe qué decir del aplazamiento o borra esta línea]`;
    }

    // ¿Ya enviado?
    const app = enviosApp[nif];
    const ctl = control.get(nif);
    const destinos = [cli.email, ...cli.cc.split(/[;,]/)].map((x) => x.trim().toLowerCase()).filter(Boolean);
    const enOutlook = destinos.length ? enviadosOutlook.filter((m) => destinos.includes(m.para.toLowerCase()) && ASUNTO_DECL.test(m.asunto)) : [];

    if (!decls.length) { cli.estado = ESTADO_D.ESPERANDO; cli.faltan = cli.esperados.length ? cli.esperados : [...previos]; continue; }
    if (problemas.length) { cli.estado = ESTADO_D.INCIDENCIA; cli.avisos.unshift(...problemas); continue; }
    if (app || ctl?.estado === 'ENVIADO') {
      const desde = app ? Date.parse(app.cuando) : null;
      const nuevos = desde ? decls.filter((d) => (d.fichero.modificado ?? 0) > desde) : [];
      if (nuevos.length) {
        cli.estado = ESTADO_D.LISTO; cli.reenvio = true;
        cli.avisos.unshift(`Ya se le envió el ${fechaCorta(app.cuando)}, pero después ha cambiado ${nuevos.map((d) => d.fichero.nombre).join(', ')}`);
      } else {
        cli.estado = ESTADO_D.YA_ENVIADO;
        cli.enviado = app ? { cuando: app.cuando, quien: app.quien, via: 'app' } : { cuando: ctl.fechaEnvio, via: 'control' };
      }
      continue;
    }
    if (enOutlook.length) {
      cli.estado = ESTADO_D.MANUAL;
      cli.avisos.unshift(`En Enviados hay un correo a ${enOutlook[0].para} del ${fechaCorta(enOutlook[0].cuando)}: «${enOutlook[0].asunto}»`);
      continue;
    }
    cli.estado = cli.faltan.length ? ESTADO_D.ESPERANDO : ESTADO_D.LISTO;
  }

  // Si varios clientes comparten correo, el asunto lleva el nombre de la empresa (como en las nóminas).
  const porCorreo = new Map();
  for (const cl of clientes) if (cl.decls.length && cl.email) porCorreo.set(cl.email.toLowerCase(), (porCorreo.get(cl.email.toLowerCase()) ?? 0) + 1);
  for (const cl of clientes) if (cl.asunto && porCorreo.get(cl.email.toLowerCase()) > 1) cl.asunto = `${cl.asunto} - ${cl.titular}`;

  // Comprobación final: ningún fichero en dos correos.
  const usados = new Map();
  for (const cl of clientes.filter((x) => x.estado === ESTADO_D.LISTO)) {
    for (const a of cl.adjuntos) {
      if (usados.has(a.id)) { cl.estado = ESTADO_D.INCIDENCIA; cl.avisos.unshift(`${a.nombre} también va a ${usados.get(a.id)}`); }
      usados.set(a.id, cl.nif);
    }
  }

  const orden = (a, b) => a.titular.localeCompare(b.titular, 'es');
  const de = (est) => clientes.filter((x) => x.estado === est).sort(orden);
  return {
    clientes,
    listos: de(ESTADO_D.LISTO),
    esperando: de(ESTADO_D.ESPERANDO),
    yaEnviados: de(ESTADO_D.YA_ENVIADO),
    incidencias: de(ESTADO_D.INCIDENCIA),
    manuales: de(ESTADO_D.MANUAL),
    noSeEnvia: de(ESTADO_D.NO_SE_ENVIA),
    ilegibles,
    aplazamientosSinCliente: aplazamientos.filter((a) => !a.nif || !nifs.has(a.nif)),
  };
}

function saludoValido(s) {
  return Boolean(s) && !/^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(s) && !/@/.test(s);
}

function fechaCorta(v) {
  if (!v) return '?';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return String(v);
  return `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`;
}
