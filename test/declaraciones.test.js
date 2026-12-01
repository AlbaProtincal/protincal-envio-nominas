// Envío de declaraciones. Datos INVENTADOS (NIF, nombres, importes y cuentas ficticios).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  analizarDeclaracion, campana, campanaDelMes, fechaCargo, diaHabil, prechequeoDecl, redactarCorreo,
  leerMaestroDecl, textoIncompleto, euros, ibanBonito,
} from '../src/declaraciones.js';

const HOJA = ['INFORMACIÓN DE LA PRESENTACIÓN DE LA DECLARACIÓN', 'Modelo 202', 'NIF Presentador: B00000000', 'Apellidos y Nombre / Razón social: ASESORIA FICTICIA SL'];
const pag202 = ({ nif = 'B12345678', razon = 'EMPRESA UNO SL', periodo = '3P', ingreso = ['Forma de pago : Domiciliación', 'Código IBAN', 'Importe (casilla [34] ó [03]): I', '936,55 ES0000000000000000000001'], extra = [] } = {}) => [
  HOJA,
  ['Pago fraccionado Modelo', 'Identificación (1) Devengo (2)', 'NIF Apellidos y nombre o Razón social Ejercicio ......... 2026', `${nif} ${razon}`, '(*)', `Período ........ ${periodo}`],
  ['Modelo', 'NIF Apellidos y nombre o razón social', `${nif} ${razon} Página 2`, 'Negativa (7)', ...extra, 'Declaración negativa', 'Ingreso (8)', ...ingreso],
];

test('lee un 202 domiciliado: NIF del declarante (no el del presentador), periodo, importe y cuenta', () => {
  const r = analizarDeclaracion(pag202());
  assert.equal(r.ok, true);
  assert.equal(r.modelo, '202');
  assert.equal(r.nif, 'B12345678');
  assert.equal(r.titular, 'EMPRESA UNO SL');
  assert.equal(r.ejercicio, '2026');
  assert.equal(r.periodo, '3P');
  assert.equal(r.resultado, 'INGRESO');
  assert.equal(r.importe, 936.55);
  assert.equal(r.iban, 'ES0000000000000000000001');
  assert.equal(r.pago, 'DOMICILIACION');
});

test('202 negativo y 202 pagado con NRC en efectivo', () => {
  const neg = analizarDeclaracion(pag202({ extra: ['X Declaración negativa'], ingreso: ['Forma de pago :', 'Importe (casilla [34] ó [03]): I', 'ES0000000000000000000001'] }));
  assert.equal(neg.resultado, 'CERO');
  const nrc = pag202({ ingreso: ['Forma de pago : Efectivo', 'Importe (casilla [34] ó [03]): I', '475,53'] });
  nrc[0] = [...HOJA, 'NRC: 2026502563425CL5YKCY9F IMPORTE: 475,53'];
  const r = analizarDeclaracion(nrc);
  assert.equal(r.resultado, 'INGRESO');
  assert.equal(r.pago, 'NRC');
  assert.equal(r.nrc, '2026502563425CL5YKCY9F');
});

test('303 a compensar, 111 negativo con la casilla tras un número y 349 informativo', () => {
  const p303 = [['INFORMACIÓN DE LA PRESENTACIÓN DE LA DECLARACIÓN', 'Modelo 303'], ['Devengo (2) Ejercicio 2026 Período 3T', 'NIF Apellidos y nombre o Razón social', 'B11111111 EMPRESA DOS SL'],
    ['Si resulta [71] negativa consignar el importe a compensar', '72', 'C 3.299,29', 'Importe: I']];
  const r = analizarDeclaracion(p303);
  assert.deepEqual([r.resultado, r.importe, r.periodo], ['COMPENSAR', 3299.29, '3T']);
  const p111 = [['INFORMACIÓN DE LA PRESENTACIÓN DE LA DECLARACIÓN', 'Modelo 111'], ['Ejercicio ... Período ..... 3T', 'NIF Apellidos y nombre', '12345678Z PEREZ PEREZ ANA', '(5) X Autoliquidación negativa', 'Importe del ingreso ...... I Negativa']];
  assert.equal(analizarDeclaracion(p111).resultado, 'CERO');
  const p349 = [['INFORMACIÓN DE LA PRESENTACIÓN DE LA DECLARACIÓN', 'Modelo 349'], ['Ejercicio (con 4 cifras) .... 2026', 'Período ...... 3T', 'B22222222 EMPRESA TRES SL']];
  assert.equal(analizarDeclaracion(p349).resultado, 'INFORMATIVA');
});

test('un documento de aplazamiento no es una autoliquidación', () => {
  const r = analizarDeclaracion([['SOLICITUD DE APLAZAMIENTO O FRACCIONAMIENTO', 'NIF: B33333333 EMPRESA CUATRO SL']]);
  assert.equal(r.ok, false);
  assert.equal(r.tipo, 'APLAZAMIENTO');
  assert.equal(r.nif, 'B33333333');
});

test('fechas de cargo: festivos y fines de semana pasan al siguiente día hábil', () => {
  assert.equal(diaHabil(2026, 12, 20), '2026-12-21'); // domingo
  assert.equal(fechaCargo('202', campana({ p202: 3, anio: 2026 })), '2026-12-21');
  const t4 = campana({ trimestre: 4, anio: 2026 });
  assert.equal(fechaCargo('111', t4), '2027-01-20');
  assert.equal(fechaCargo('303', t4), '2027-02-01'); // 30/01/2027 es sábado
  assert.equal(fechaCargo('303', campana({ trimestre: 1, anio: 2027 })), '2027-04-20');
});

test('campaña según el mes', () => {
  assert.equal(campanaDelMes(12, 2026).clave, '202 3P 2026');
  assert.equal(campanaDelMes(1, 2027).clave, '4T 2026');
  assert.equal(campanaDelMes(10, 2026).clave, '3T 2026 + 202 2P 2026');
  assert.equal(campanaDelMes(11, 2026), null);
  assert.equal(campanaDelMes(12, 2026).registroEnvios, '2026/IMPUESTO SOBRE SOCIEDADES/ENVIOS APP 202 3P 2026.json');
});

// ---- Pre-chequeo ----
const c3p = campana({ p202: 3, anio: 2026 });
const maestro = leerMaestroDecl([
  ['NIF', 'TITULAR', 'EMAIL', 'CC', 'NOMBRE SALUDO', 'VERIFICADO (fecha)', 'NOTAS', 'MODELOS ESPERADOS'],
  ['B12345678', 'EMPRESA UNO SL', 'uno@ejemplo.es', null, 'Laura', null, null, '303, 111'],
  ['B11111111', 'EMPRESA DOS SL', 'dos@ejemplo', null, 'Pepe', null, null, null],
  ['B22222222', 'EMPRESA TRES SL', 'tres@ejemplo.es', 'copia@ejemplo.es', null, null, null, null],
]).filas;
let id = 0;
const decl = (nif, o = {}) => ({ ok: true, modelo: '202', nif, titular: 'X', ejercicio: '2026', periodo: '3P', resultado: 'INGRESO', importe: 100, iban: 'ES0000000000000000000001', pago: 'DOMICILIACION',
  fichero: { id: `f${++id}`, nombre: `3P 202 ${nif}.pdf`, bytes: 1000, modificado: Date.parse('2026-12-02T10:00:00Z') }, ...o });

test('listo, correo mal escrito, cliente fuera del maestro y esperado sin presentar', () => {
  const r = prechequeoDecl({ c: c3p, maestro, declaraciones: [decl('B12345678'), decl('B11111111'), decl('B99999999')],
    anteriores: new Map([['B22222222', new Set(['202'])]]) });
  assert.deepEqual(r.listos.map((x) => x.nif), ['B12345678']);
  assert.equal(r.listos[0].asunto, 'Pago fraccionado Impuesto sobre Sociedades');
  const inc = new Map(r.incidencias.map((x) => [x.nif, x.avisos[0]]));
  assert.match(inc.get('B11111111'), /Correo mal escrito/);
  assert.match(inc.get('B99999999'), /No está en el maestro/);
  assert.deepEqual(r.esperando.map((x) => [x.nif, x.faltan]), [['B22222222', ['202']]]);
});

test('ya enviado por la app; si después cambia el PDF, se propone reenviar', () => {
  const d = decl('B12345678');
  const env = { B12345678: { cuando: '2026-12-03T09:00:00Z', quien: 'alba@protincal.es' } };
  assert.equal(prechequeoDecl({ c: c3p, maestro, declaraciones: [d], enviosApp: env }).yaEnviados.length, 1);
  const cambiado = { ...d, fichero: { ...d.fichero, modificado: Date.parse('2026-12-04T09:00:00Z') } };
  const r = prechequeoDecl({ c: c3p, maestro, declaraciones: [cambiado], enviosApp: env });
  assert.equal(r.listos[0].reenvio, true);
});

test('enviado por la skill (control) o posible envío manual en Enviados', () => {
  const ctl = new Map([['B12345678', { estado: 'ENVIADO', fechaEnvio: '07/12/2026' }]]);
  assert.equal(prechequeoDecl({ c: c3p, maestro, declaraciones: [decl('B12345678')], control: ctl }).yaEnviados.length, 1);
  const r = prechequeoDecl({ c: c3p, maestro, declaraciones: [decl('B12345678')],
    enviadosOutlook: [{ para: 'UNO@ejemplo.es', asunto: 'Pago fraccionado Impuesto sobre Sociedades', cuando: '2026-12-02T08:00:00Z' }] });
  assert.equal(r.manuales.length, 1);
});

test('dos PDF del mismo modelo o de otro periodo bloquean el envío', () => {
  const r = prechequeoDecl({ c: c3p, maestro, declaraciones: [decl('B12345678'), decl('B12345678')] });
  assert.match(r.incidencias[0].avisos[0], /dos PDF del modelo 202/);
  const r2 = prechequeoDecl({ c: c3p, maestro, declaraciones: [decl('B12345678', { periodo: '2P' })] });
  assert.match(r2.incidencias[0].avisos[0], /periodo 2P/);
});

test('trimestral: espera hasta tener todos los modelos esperados del maestro', () => {
  const t3 = campana({ trimestre: 3, anio: 2026 });
  const d303 = decl('B12345678', { modelo: '303', periodo: '3T', importe: 312.74 });
  const r = prechequeoDecl({ c: t3, maestro, declaraciones: [d303] });
  assert.deepEqual(r.esperando[0].faltan, ['111']);
  const d111 = decl('B12345678', { modelo: '111', periodo: '3T', importe: 48.46 });
  assert.equal(prechequeoDecl({ c: t3, maestro, declaraciones: [d303, d111] }).listos.length, 1);
});

test('texto del correo: viñetas, total con fecha y cuenta, y corchetes si hay que completar', () => {
  const t3 = campana({ trimestre: 3, anio: 2026 });
  const fc = '2026-10-20';
  const decls = [
    { modelo: '349', resultado: 'INFORMATIVA' },
    { modelo: '303', resultado: 'INGRESO', importe: 312.74, iban: 'ES0200000000000000000001', pago: 'DOMICILIACION', fechaCargo: fc },
    { modelo: '111', resultado: 'INGRESO', importe: 48.46, iban: 'ES0200000000000000000001', pago: 'DOMICILIACION', fechaCargo: fc },
  ];
  const { asunto, texto } = redactarCorreo({ saludo: 'Laura', decls, c: t3 });
  assert.equal(asunto, 'Declaraciones trimestrales');
  assert.equal(texto, [
    'Hola Laura,',
    'Te adjunto las declaraciones del tercer trimestre de 2026, ya presentadas:',
    '• Modelo 111 (retenciones): 48,46 € a pagar.\n• Modelo 303 (IVA): 312,74 € a pagar.\n• Modelo 349 (operaciones intracomunitarias): es solo informativo, no hay pago.',
    'En total se cargarán 361,20 € el 20 de octubre en la cuenta ES02 0000 0000 0000 0000 0001.',
    'Por favor, revisa que la cuenta bancaria es correcta. Cualquier asunto, nos tienes a tu disposición.',
  ].join('\n\n'));
  assert.equal(textoIncompleto(texto), false);
  const efectivo = redactarCorreo({ saludo: '', decls: [{ modelo: '202', resultado: 'INGRESO', importe: 475.53, pago: 'NRC', nrc: 'ABC1234567' }], c: c3p });
  assert.match(efectivo.texto, /^Buenos días,/);
  assert.equal(textoIncompleto(efectivo.texto), true);
});

test('formato de importes y cuentas', () => {
  assert.equal(euros(1245.3), '1.245,30 €');
  assert.equal(ibanBonito('ES0900811543830001487057'), 'ES09 0081 1543 8300 0148 7057');
});

test('saludo genérico, en plural y NADA en el maestro', async () => {
  const { interpretarSaludo } = await import('../src/declaraciones.js');
  assert.deepEqual(interpretarSaludo('(genérico: "Hola,", plural)'), { inicio: 'Hola,', plural: true });
  assert.deepEqual(interpretarSaludo('chicos'), { inicio: 'Hola chicos,', plural: true });
  assert.deepEqual(interpretarSaludo('Laura'), { inicio: 'Hola Laura,', plural: false });
  const r = redactarCorreo({ saludo: 'chicos', decls: [{ modelo: '202', resultado: 'INGRESO', importe: 10, iban: 'ES0000000000000000000001', pago: 'DOMICILIACION', fechaCargo: '2026-12-21' }], c: c3p });
  assert.match(r.texto, /^Hola chicos,\n\nOs adjunto/);
  assert.match(r.texto, /revisad que la cuenta bancaria es correcta\. Cualquier asunto, nos tenéis a vuestra disposición\.$/);
  const m = leerMaestroDecl([['NIF', 'EMAIL'], ['B12345678', 'NADA']]).filas;
  const x = prechequeoDecl({ c: c3p, maestro: m, declaraciones: [decl('B12345678')] });
  assert.equal(x.noSeEnvia.length, 1);
  assert.equal(x.listos.length, 0);
});

test('dos clientes con el mismo correo: el asunto lleva el nombre de la empresa', () => {
  const m = leerMaestroDecl([['NIF', 'TITULAR', 'EMAIL'], ['B12345678', 'EMPRESA UNO SL', 'comun@ejemplo.es'], ['B11111111', 'EMPRESA DOS SL', 'comun@ejemplo.es']]).filas;
  const r = prechequeoDecl({ c: c3p, maestro: m, declaraciones: [decl('B12345678'), decl('B11111111')] });
  assert.deepEqual(r.listos.map((x) => x.asunto).sort(), ['Pago fraccionado Impuesto sobre Sociedades - EMPRESA DOS SL', 'Pago fraccionado Impuesto sobre Sociedades - EMPRESA UNO SL']);
});

test('saludo completo del maestro y línea del 202 sin descripción', async () => {
  const { interpretarSaludo } = await import('../src/declaraciones.js');
  assert.deepEqual(interpretarSaludo('Buenos días Saulo Fabricio'), { inicio: 'Buenos días Saulo Fabricio,', plural: false });
  const r = redactarCorreo({ saludo: 'Buenos días Saulo Fabricio', decls: [{ modelo: '202', resultado: 'INGRESO', importe: 3727.04, iban: 'ES0000000000000000000001', pago: 'DOMICILIACION', fechaCargo: '2026-12-21' }], c: c3p });
  assert.match(r.texto, /^Buenos días Saulo Fabricio,\n\nTe adjunto/);
  assert.match(r.texto, /\n• Modelo 202: 3\.727,04 € a pagar\.\n/);
});
