// Reúne de Microsoft 365 todo lo que necesita el envío de declaraciones de una campaña:
// los PDF presentados (leídos con pdf.js), el maestro de correos, el control de la skill, el registro de
// descargas de Quantum, el registro de envíos de la app y lo que hay en Enviados.
// Escribe una sola cosa: el registro de envíos de la app (JSON), y solo tras enviar un correo.
import * as graph from './graph.js?v=mx4hfqwu';
import { leerXlsx } from './xlsx.js?v=mx4hfqwu';
import { leerPaginas } from './dividir.js?v=mx4hfqwu';
import { analizarDeclaracion, lineasDePaginas, leerMaestroDecl, leerControlDecl } from './declaraciones.js?v=mx4hfqwu';

export const RAIZ_DECLARACIONES = 'PROTINCAL ASESORES/AGENCIA TRIBUTARIA/DECLARACIONES';
export const MAESTRO_DECL = 'MAESTRO emails declaraciones.xlsx';

let pdfjs = null;
async function cargarPdfjs() {
  if (!pdfjs) {
    pdfjs = await import('../vendor/pdf.min.mjs?v=mx4hfqwu');
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdf.worker.min.mjs', import.meta.url).href;
  }
  return pdfjs;
}

let baseCache = null;
export async function baseDeclaraciones() {
  if (!baseCache) baseCache = await graph.carpetaPorRuta(RAIZ_DECLARACIONES);
  return baseCache;
}

// Lo leído de cada PDF se guarda solo en memoria (contiene importes y cuentas), por id + fecha de modificación.
const lecturas = new Map();

async function leerPdf(f) {
  const clave = `${f.id}:${f.modificado}`;
  if (lecturas.has(clave)) return lecturas.get(clave);
  let r;
  try {
    const paginas = await leerPaginas(await graph.descargar(f), await cargarPdfjs());
    r = analizarDeclaracion(lineasDePaginas(paginas));
  } catch (e) {
    r = { ok: false, error: `No se puede abrir el PDF: ${e.message}` };
  }
  lecturas.set(clave, r);
  return r;
}

async function listarPdfs(base, ruta, profundidad = 2) {
  const elementos = await graph.listar(base, ruta);
  if (!elementos) return null;
  const salida = [];
  for (const it of elementos) {
    if (it.esCarpeta && profundidad > 0) salida.push(...((await listarPdfs(base, `${ruta}/${it.nombre}`, profundidad - 1)) ?? []));
    else if (!it.esCarpeta && /\.pdf$/i.test(it.nombre)) salida.push({ ...it, ruta: `${ruta}/${it.nombre}` });
  }
  return salida;
}

async function leerExcel(base, ruta) {
  const carpeta = ruta.includes('/') ? ruta.slice(0, ruta.lastIndexOf('/')) : '';
  const nombre = ruta.slice(ruta.lastIndexOf('/') + 1);
  const lista = await graph.listar(base, carpeta);
  const f = (lista ?? []).find((x) => !x.esCarpeta && x.nombre.toLowerCase() === nombre.toLowerCase());
  if (!f) return null;
  const hojas = await leerXlsx(await graph.descargar(f));
  return Object.values(hojas)[0] ?? null;
}

/** Registro de descargas de Quantum (CSV con ;): devuelve [{ nif, modelo, periodo }] */
async function leerRegistroDescargas(base, anio) {
  const lista = await graph.listar(base, String(anio));
  const f = (lista ?? []).find((x) => !x.esCarpeta && /^REGISTRO DESCARGAS QUANTUM\.csv$/i.test(x.nombre));
  if (!f) return [];
  const texto = new TextDecoder('utf-8').decode(await graph.descargar(f)).replace(/^﻿/, '');
  const [cab, ...filas] = texto.split(/\r?\n/).filter(Boolean).map((l) => l.split(';'));
  const i = (n) => cab.findIndex((c) => c.trim().toLowerCase() === n);
  const [iNif, iMod, iPer] = [i('nif'), i('modelo'), i('periodo')];
  const iNom = i('nombre');
  return filas.map((f2) => ({ nif: (f2[iNif] ?? '').trim().toUpperCase(), nombre: (f2[iNom] ?? '').trim(), modelo: (f2[iMod] ?? '').trim(), periodo: (f2[iPer] ?? '').trim().toUpperCase() }))
    .filter((r) => r.nif && r.nif !== '0');
}

async function enTandas(lista, tamano, tarea) {
  for (let i = 0; i < lista.length; i += tamano) await Promise.all(lista.slice(i, i + tamano).map(tarea));
}

/**
 * Carga todo lo de una campaña.
 * @param {object} c  Campaña (declaraciones.js → campana())
 */
export async function cargarCampana(c, avisar = () => {}) {
  avisar('Buscando la carpeta DECLARACIONES…');
  const base = await baseDeclaraciones();
  const avisos = [];

  // PDF de la campaña.
  const ficheros = [];
  for (const carpeta of c.carpetas) {
    avisar(`Leyendo ${carpeta}…`);
    const pdfs = await listarPdfs(base, carpeta);
    if (pdfs === null) avisos.push(`No existe la carpeta ${carpeta}`);
    else ficheros.push(...pdfs);
  }

  avisar('Leyendo el maestro de correos y los controles…');
  const [tablaMaestro, tablaControl, envios] = await Promise.all([
    leerExcel(base, MAESTRO_DECL),
    leerExcel(base, c.control).catch(() => null),
    graph.leerJson(base, c.registroEnvios),
  ]);
  if (!tablaMaestro) return { ok: false, motivo: `No encuentro ${MAESTRO_DECL} en DECLARACIONES` };
  const { filas: maestro, errores: erroresMaestro } = leerMaestroDecl(tablaMaestro);
  const control = leerControlDecl(tablaControl);

  // Qué presentó cada cliente en el periodo anterior (del registro de descargas de Quantum).
  const anteriores = new Map(), nombres = new Map();
  const apuntar = (r, modelo) => {
    if (!anteriores.has(r.nif)) anteriores.set(r.nif, new Set());
    anteriores.get(r.nif).add(modelo);
    if (r.nombre) nombres.set(r.nif, r.nombre);
  };
  const ant = c.anterior;
  const anios = new Set();
  if (ant.trimestre) { anios.add(ant.trimestre.anio); anios.add(ant.trimestre.anio + 1); }
  if (ant.p202) anios.add(ant.p202.anio);
  const registros = new Map();
  for (const a of anios) registros.set(a, await leerRegistroDescargas(base, a).catch(() => []));
  if (ant.trimestre) {
    for (const a of [ant.trimestre.anio, ant.trimestre.anio + 1]) {
      for (const r of registros.get(a) ?? []) if (r.periodo === `${ant.trimestre.t}T` && r.modelo !== '202') apuntar(r, r.modelo);
    }
  }
  if (ant.p202) for (const r of registros.get(ant.p202.anio) ?? []) if (r.periodo === `${ant.p202.p}P` && r.modelo === '202') apuntar(r, '202');

  // Lectura de los PDF (4 a la vez).
  const declaraciones = [], ilegibles = [], aplazamientos = [];
  let hechos = 0;
  await enTandas(ficheros, 4, async (f) => {
    const r = await leerPdf(f);
    hechos += 1;
    avisar(`Leyendo los PDF: ${hechos} de ${ficheros.length}…`);
    const fichero = { id: f.id, nombre: f.nombre, ruta: f.ruta, bytes: f.bytes, modificado: f.modificado, descarga: f.descarga };
    if (r.ok) declaraciones.push({ ...r, fichero });
    else if (r.tipo === 'APLAZAMIENTO') aplazamientos.push({ fichero, nif: r.nif });
    else ilegibles.push({ fichero, error: r.error });
  });

  avisar('Mirando Enviados…');
  const { mes, anio } = c.mesPresentacion;
  const desde = `${anio}-${String(mes).padStart(2, '0')}-01T00:00:00Z`;
  const enviadosOutlook = await graph.enviadosDesde(desde).catch((e) => { avisos.push(`No se ha podido leer Enviados: ${e.message}`); return []; });

  return {
    ok: true, declaraciones, ilegibles, aplazamientos, maestro, erroresMaestro, control, anteriores, nombres,
    enviosApp: envios.datos?.envios ?? {}, enviadosOutlook, avisos, nFicheros: ficheros.length,
  };
}

/** Descarga los adjuntos de un cliente (por id: el enlace de descarga del listado caduca). */
export async function descargarAdjuntos(adjuntos) {
  const base = await baseDeclaraciones();
  const salida = [];
  for (const a of adjuntos) salida.push({ nombre: a.nombre, bytes: await graph.descargarPorId(base, a.id) });
  return salida;
}

/** Apunta un envío en el registro de la app. Relee antes de guardar para no pisar a nadie. */
export async function registrarEnvio(c, nif, datos) {
  const base = await baseDeclaraciones();
  for (let intento = 0; intento < 3; intento++) {
    const { datos: actual, etag } = await graph.leerJson(base, c.registroEnvios);
    const nuevo = actual ?? { version: 1, campana: c.clave, envios: {} };
    nuevo.envios[nif] = datos;
    try {
      await graph.guardarJson(base, c.registroEnvios, nuevo, etag);
      return nuevo.envios;
    } catch (e) {
      if (!(e instanceof graph.ErrorGraph) || ![409, 412].includes(e.estado) || intento === 2) throw e;
    }
  }
  throw new Error('No se ha podido guardar el registro de envíos');
}
