# protincal-envio-nominas

Aplicación interna de PROTINCAL para el envío mensual a cada cliente de su nómina + RNT + RLC y, en la pestaña
**Declaraciones**, de sus declaraciones presentadas (trimestrales y 202).

**En este repositorio va solo código. Nunca datos de clientes** (ni el maestro, ni PDF, ni listados de carpetas).
Los documentos y el maestro viven en el OneDrive de PROTINCAL.

## Dónde está

Publicada en https://albaprotincal.github.io/protincal-envio-nominas/ (se actualiza sola al subir cambios a `main`).
Sin iniciar sesión muestra una demostración con datos inventados. Con sesión de Microsoft 365 de PROTINCAL lee las
carpetas reales. Las librerías de terceros están copiadas en `vendor/` para no depender de servidores externos.

## Estado

| Pieza | Estado |
|---|---|
| Motor de emparejamiento y pre-chequeo (`src/motor.js`) | Hecho y probado |
| División de nóminas en individuales (`src/dividir.js`) | Hecho y probado |
| Inicio de sesión con Microsoft y lectura de carpetas, maestro y Enviados (`src/graph.js`, `src/datos.js`) | Hecho, en solo lectura; pendiente de probar con la cuenta real |
| Envío de correos y verificación en Enviados | Pendiente |
| Pantalla del pre-chequeo (`index.html`, `src/app.js`) | Hecha con datos de demostración (`src/demo.js`) |
| División de RLC/RNT conjuntos (`src/seguros.js`) | Hecha; primera función que escribe en OneDrive |
| Alta de empresas nuevas desde la pantalla | Hecha en la demostración; falta escribir en el maestro real |

## Qué hace el motor

Recibe el maestro y los listados de las tres carpetas del mes y devuelve, por cliente:

- **LISTO**: tiene todos sus documentos y no se le ha enviado. Lleva la lista exacta de adjuntos.
- **PENDIENTE**: le falta algún documento. No se envía a medias.
- **YA_ENVIADO**: consta en el registro del mes o en Enviados (mismo destinatario y asunto).
- **INCIDENCIA**: sin correo, correo mal escrito, dos nóminas candidatas o un fichero que casa con dos filas.
- **NO_SE_ENVIA**: el maestro dice `NADA`.

Además lista los **huérfanos**: ficheros que no casan con ninguna fila del maestro y que no se adjuntan a nadie.

### Reglas

- El emparejamiento sale solo del maestro (`MAESTRO clientes nominas.xlsx`, hoja `Maestro`), nunca por parecido.
- Nómina: PDF de `Nóminas/MMAAAA` cuyo nombre contiene el alias (por palabras completas) y termina en ` MM`.
  Los ficheros de importación a Quantum nunca se envían. Los de costes tampoco, salvo a los clientes con
  `SI` en la columna `RESUMEN DE COSTES` del maestro (columna G): a esos se les adjunta además el Excel de
  costes de la raíz del mes cuyo nombre contiene su alias y el mes. Si falta, el cliente queda pendiente;
  si hay más de uno, queda como incidencia.
- Si existe una subcarpeta con el nombre exacto de un alias, se envían las nóminas individuales que contiene
  en lugar de la nómina conjunta.
- RNT y RLC: PDF de `Seguros Sociales/AAAA/MM.AAAA/RNT|RLC` (mes anterior al de la nómina) cuyo nombre es la
  razón social del maestro, o la razón social seguida de un número de cuenta (`(2)`).
  Solo se tolera la puntuación; una razón social parecida no casa.
- Si dos clientes comparten correo, el asunto lleva el nombre de la empresa.
- Comprobación final: ningún fichero puede quedar asignado a dos correos.

## Seguros sociales: dividir los PDF conjuntos

Los RLC y RNT llegan cada mes en `Seguros Sociales/AAAA/MM.AAAA/`, en un PDF por tipo (`RLC.PDF`, `RNT.PDF`) con
todas las empresas y sin subcarpetas. La app crea las subcarpetas `RLC` y `RNT`. Paso previo al envío:

1. Se lee cada página: razón social, cuenta de cotización, número de liquidación, periodo, calificador y paginación.
2. Se corta un PDF por liquidación, con el nombre de la razón social. Si una empresa tiene varias liquidaciones,
   la normal (L00) va sin número y las demás (vacaciones, atrasos…) con `(2)`, `(3)`…, igual en RLC y RNT.
3. Se guardan en `RLC/` y `RNT/` sin sobrescribir nada, y los PDF conjuntos se apartan en la subcarpeta `Originales`.

No se divide nada si alguna página no se lee, si el periodo no es el esperado, si una liquidación está incompleta o
repetida, o si parte de los ficheros ya existen. Probado con septiembre de 2026: los 80 ficheros coinciden en nombre
y contenido con los que se renombraron entonces.

## Empresas nuevas

Si en las carpetas hay una nómina o unos seguros sociales que no casan con ninguna fila del maestro, la pantalla
los muestra como empresa nueva y pregunta a qué correo se envían. Hasta que no se responde, esos documentos no
se adjuntan a nadie. La respuesta se guarda como fila nueva del maestro (o como `NADA` si no se le envía).

## Nóminas individuales

Los clientes con `SI` en la columna F del maestro (`NÓMINAS INDIVIDUALES`) no reciben el PDF conjunto,
sino una nómina por trabajador. Paso previo al envío:

1. Se lee cada página del PDF conjunto: empresa, CIF, trabajador, DNI y periodo.
2. Se corta en un PDF por trabajador (las páginas consecutivas del mismo DNI van juntas), con el nombre
   `NOMBRE APELLIDOS nom MM.pdf`.
3. Se guardan en una subcarpeta con el alias del cliente en mayúsculas (`Nóminas/MMAAAA/ALIAS/`).

No se divide nada si alguna página no se lee con certeza, si el periodo no es el del mes, si el PDF mezcla
empresas o si dos trabajadores darían el mismo nombre de fichero. Mientras no esté dividido, el cliente queda
PENDIENTE y el PDF conjunto no se adjunta nunca. Si el conjunto se vuelve a guardar después de dividirlo,
hay que dividir otra vez.

## Nóminas enviadas a cada trabajador

Con `TRABAJADOR` en la columna F (y `RECIBE` = `NOMINA`), el PDF se divide igual, pero cada nómina se envía al
correo de su trabajador, que se toma de la hoja `Trabajadores` del maestro (empresa, nombre tal como sale en el
fichero de la nómina, correo). El nombre tiene que coincidir exactamente; si aparece un trabajador que no está
en la hoja, su nómina no se envía a nadie y la pantalla pide su correo.

## Declaraciones

Pestaña `#declaraciones`. Lee de OneDrive `PROTINCAL ASESORES/AGENCIA TRIBUTARIA/DECLARACIONES` y envía a cada cliente
las declaraciones presentadas de la campaña. La descarga desde Quantum la sigue haciendo la skill
`descarga-declaraciones-quantum`: la app empieza con los PDF ya guardados.

- **Campañas**: enero 4T (año anterior), abril 1T + 202 1P, julio 2T, octubre 3T + 202 2P, diciembre 202 3P.
  Carpetas `{AAAA}/{T}T/` (recorridas con sus subcarpetas) e `{AAAA}/IMPUESTO SOBRE SOCIEDADES/{n}P 202 {AAAA}/`.
- **Emparejamiento**: por el NIF del declarante que figura dentro del PDF (no el del presentador ni el nombre del
  fichero) contra `MAESTRO emails declaraciones.xlsx` (NIF, EMAIL, CC, NOMBRE SALUDO, MODELOS ESPERADOS). `NADA` en
  EMAIL = no se le envía.
- **Del PDF** (`src/declaraciones.js`, pdf.js): modelo, ejercicio, periodo, resultado (a ingresar, a compensar, a
  devolver, cero, sin actividad, informativo), importe, IBAN y forma de pago (domiciliación, NRC, efectivo).
  Probado con los 232 PDF del 3T 2026 y los 23 del 202 2P: los totales cuadran con el control de octubre.
- **Listo** cuando tiene todos los modelos esperados (maestro o, si no los tiene, los del periodo anterior según
  `REGISTRO DESCARGAS QUANTUM.csv`). Si no, **esperando**.
- **Ya enviado**: consta en `ENVIOS APP {campaña}.json` (lo escribe la app tras cada envío) o como ENVIADO en el
  control de la skill. Si en Enviados hay un correo de declaraciones a su dirección este mes, se pregunta.
  Si un PDF cambia después del envío, se propone reenviar.
- **Bloquea**: dos PDF del mismo modelo, periodo o ejercicio que no es de la campaña, NIF fuera del maestro, correo
  mal escrito, domiciliado sin cuenta legible.
- **Texto**: el de la skill, con viñetas por modelo, fecha de cargo (último día del plazo, corrido al siguiente
  hábil) y cuenta. Pagos no domiciliados, complementarias y aplazamientos dejan [corchetes] que hay que completar
  editando el texto antes de poder enviar.

Ensayo con datos reales, fuera del repositorio: `node herramientas/ensayo-declaraciones.mjs <maestro.json> <registro.csv> 3P-2026 <carpeta>`
y `node herramientas/prueba-declaraciones.mjs <carpeta>`.

## Pruebas

```
npm test
```

Usan datos inventados. Para probar contra un mes real, con los datos fuera del repositorio:

```
node herramientas/prueba-real.mjs <maestro.json> <listado.tsv> <mes> <año> [corte_epoch] [alias_ya_enviados]
node herramientas/prueba-dividir.mjs <mes> <año> <carpeta_salida> <pdf>...
node herramientas/prueba-seguros.mjs <mes> <año> <existentes.tsv|-> <pdf>...
```
