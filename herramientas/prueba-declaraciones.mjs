// Lee con el mismo código de la app los PDF de declaraciones de una o varias carpetas y saca una línea por PDF.
// Los datos se quedan fuera del repositorio: ejecutar en el equipo donde están los PDF.
//   node herramientas/prueba-declaraciones.mjs <carpeta>... > resultado.tsv
// Necesita pdfjs-dist instalado (npm i pdfjs-dist).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { analizarDeclaracion, lineasDePaginas } from '../src/declaraciones.js';

function pdfs(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return pdfs(p);
    return /\.pdf$/i.test(n) ? [p] : [];
  });
}

console.log(['fichero', 'ok', 'modelo', 'nif', 'titular', 'ejercicio', 'periodo', 'resultado', 'importe', 'iban', 'pago', 'nrc', 'complementaria', 'error'].join('\t'));
for (const dir of process.argv.slice(2)) {
  for (const p of pdfs(dir)) {
    let r;
    try {
      const tarea = pdfjs.getDocument({ data: new Uint8Array(readFileSync(p)), verbosity: 0 });
      const doc = await tarea.promise;
      const paginas = [];
      for (let n = 1; n <= doc.numPages; n++) {
        const c = await (await doc.getPage(n)).getTextContent();
        paginas.push(c.items.map((it) => ({ str: it.str, x: it.transform[4], y: it.transform[5] })));
      }
      await tarea.destroy();
      r = analizarDeclaracion(lineasDePaginas(paginas));
    } catch (e) { r = { ok: false, error: `No se abre: ${e.message}` }; }
    console.log([p.split('/').slice(-2).join('/'), r.ok, r.modelo, r.nif, r.titular, r.ejercicio, r.periodo, r.resultado, r.importe, r.iban, r.pago, r.nrc, r.complementaria, r.error]
      .map((x) => (x ?? '')).join('\t'));
  }
}
