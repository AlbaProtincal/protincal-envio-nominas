// Ensayo del pre-chequeo de una campaña con los datos reales, en el equipo donde están (no envía nada).
//   node herramientas/ensayo-declaraciones.mjs <maestro.json> <registro.csv|-> <campaña: 3P-2026 | 4T-2026 | 3T-2026> <carpeta>...
// maestro.json: filas del maestro de correos como matriz (primera fila = cabecera).
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { analizarDeclaracion, lineasDePaginas, leerMaestroDecl, prechequeoDecl, campana } from '../src/declaraciones.js';

const [maestroJson, registro, clave, ...carpetas] = process.argv.slice(2);
const m = clave.match(/^(\d)([PT])-(\d{4})$/);
const c = m[2] === 'P' ? campana({ p202: Number(m[1]), anio: Number(m[3]) }) : campana({ trimestre: Number(m[1]), p202: m[1] === '1' ? 1 : m[1] === '3' ? 2 : null, anio: Number(m[3]) });
const { filas: maestro, errores } = leerMaestroDecl(JSON.parse(readFileSync(maestroJson, 'utf8')));

const anteriores = new Map();
if (registro !== '-') {
  const [cab, ...filas] = readFileSync(registro, 'utf8').replace(/^﻿/, '').split(/\r?\n/).filter(Boolean).map((l) => l.split(';'));
  const i = (n) => cab.indexOf(n);
  const objetivo = c.p202 && !c.trimestre ? `${c.anterior.p202.p}P` : `${c.anterior.trimestre.t}T`;
  for (const f of filas) {
    if (f[i('periodo')] !== objetivo) continue;
    if (!anteriores.has(f[i('nif')])) anteriores.set(f[i('nif')], new Set());
    anteriores.get(f[i('nif')]).add(f[i('modelo')]);
  }
}

const pdfs = (dir) => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? pdfs(p) : /\.pdf$/i.test(n) ? [p] : []; });
const declaraciones = [], ilegibles = [], aplazamientos = [];
for (const dir of carpetas) {
  for (const p of pdfs(dir)) {
    const st = statSync(p);
    const fichero = { id: p, nombre: p.split('/').pop(), ruta: p.split('/').slice(-2).join('/'), bytes: st.size, modificado: st.mtimeMs };
    let r;
    try {
      const tarea = pdfjs.getDocument({ data: new Uint8Array(readFileSync(p)), verbosity: 0 });
      const doc = await tarea.promise;
      const pags = [];
      for (let n = 1; n <= doc.numPages; n++) pags.push((await (await doc.getPage(n)).getTextContent()).items.map((it) => ({ str: it.str, x: it.transform[4], y: it.transform[5] })));
      await tarea.destroy();
      r = analizarDeclaracion(lineasDePaginas(pags));
    } catch (e) { r = { ok: false, error: e.message }; }
    if (r.ok) declaraciones.push({ ...r, fichero });
    else if (r.tipo === 'APLAZAMIENTO') aplazamientos.push({ fichero, nif: r.nif });
    else ilegibles.push({ fichero, error: r.error });
  }
}

const r = prechequeoDecl({ c, maestro, declaraciones, ilegibles, aplazamientos, anteriores });
console.log(`Campaña ${c.clave}: ${declaraciones.length} declaraciones, ${ilegibles.length} ilegibles, ${aplazamientos.length} aplazamientos; errores maestro: ${errores.length}`);
for (const [titulo, lista] of [['LISTOS', r.listos], ['INCIDENCIAS', r.incidencias], ['ESPERANDO', r.esperando]]) {
  console.log(`\n== ${titulo} (${lista.length})`);
  for (const cl of lista) console.log(`- ${cl.titular} | ${cl.nif} | ${cl.email || 'sin correo'}${cl.cc ? ` CC ${cl.cc}` : ''} | saludo: ${cl.saludo || '—'} | ${cl.faltan.length ? `falta ${cl.faltan.join(',')} | ` : ''}${cl.avisos.join(' · ')}`);
}
if (r.listos[0]) console.log(`\n== Ejemplo de correo (${r.listos[0].titular})\nAsunto: ${r.listos[0].asunto}\n\n${r.listos[0].texto}`);
