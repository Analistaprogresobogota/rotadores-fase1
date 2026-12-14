// Regenera los datos embebidos del modo local (InfinityFree) a partir del
// Excel de la planta (Seg Rotacion OK.xlsm):
//   - src/datos/modulosDemo.js        -> una posicion por CADA fila de la hoja
//                                         "Conteos" (Orden = numero de fila de datos).
//   - src/datos/conteosActualesDemo.js -> lo digitado en cada fila (si tiene algo).
//   - src/datos/skusDemo.js           -> hoja "Codigos" (+ los que ya estaban).
//
// Regla: la hoja Conteos manda. Cada fila es una posicion propia aunque el
// nombre del modulo se repita (ej. 45 filas "M_KPASILLO__" = 45 posiciones).
// Los nombres se guardan EXACTOS (con espacios y signos) para que el Excel
// que descarga la app salga igual al de la planta.
//
// Uso: node scripts/regenerar-desde-excel-planta.mjs "/ruta/Seg Rotacion OK.xlsm"
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import XLSX from 'xlsx';

const raiz = dirname(dirname(fileURLToPath(import.meta.url)));
const rutaExcel = process.argv[2];
if (!rutaExcel) {
  console.error('Uso: node scripts/regenerar-desde-excel-planta.mjs "/ruta/Seg Rotacion OK.xlsm"');
  process.exit(1);
}
const wb = XLSX.read(readFileSync(rutaExcel), { type: 'buffer', cellDates: false });

// Serie de Excel -> fecha (UTC, sin zona) y -> ISO
const serieAFecha = (n) => new Date(Math.round((n - 25569) * 86400000));
const serieAISO = (n) => serieAFecha(n).toISOString().slice(0, 10);

// ---------- Conteos ----------
const ws = wb.Sheets.Conteos;
if (!ws) throw new Error('El archivo no tiene la hoja "Conteos"');
const celda = (col, fila) => ws[`${col}${fila}`];
const texto = (col, fila) => {
  const c = celda(col, fila);
  if (!c || c.f !== undefined && c.t === 'e') return '';
  return c.v === undefined || c.v === null ? '' : String(c.v);
};
// Celda digitada (no formula). Los espacios sueltos se toman como vacio.
const digitado = (col, fila) => {
  const c = celda(col, fila);
  if (!c || c.f) return '';
  const v = c.v === undefined || c.v === null ? '' : String(c.v);
  return v.trim() === '' ? '' : v;
};
// Cantidades: si el rotador escribio una cuenta (ej. "=11-4") se toma el
// resultado que muestra la celda.
const numero = (col, fila) => {
  const c = celda(col, fila);
  if (!c || typeof c.v !== 'number') return Number(digitado(col, fila)) || 0;
  return c.v;
};

const FILA_INICIO = 9;
const ultima = XLSX.utils.decode_range(ws['!ref']).e.r + 1;
const filas = [];
for (let r = FILA_INICIO; r <= ultima; r++) {
  const modulo = texto('A', r);
  if (modulo.trim() !== '') filas.push(r);
}

// Hora de la toma del archivo (C5) para la fecha de la carga inicial
const c5 = celda('C', 5);
const fechaToma = c5 && typeof c5.v === 'number' ? serieAFecha(c5.v) : new Date();

const modulos = [];
const conteos = [];
filas.forEach((r, i) => {
  const orden = i + 1;
  const Modulo = texto('A', r);
  modulos.push({ Modulo, Bodega: digitado('AE', r), Fase: digitado('AF', r), Orden: orden, Activo: 'Si' });
  const Codigo = digitado('B', r);
  const Observaciones = digitado('K', r);
  const Estatus = digitado('L', r);
  if (!Codigo && !Observaciones && !Estatus) return; // posicion vacia
  const g = celda('G', r);
  conteos.push({
    id: `seed-${orden}`,
    Orden: orden,
    Modulo,
    Codigo,
    Estibas: Codigo ? numero('D', r) : 0,
    Cajas: Codigo ? numero('E', r) : 0,
    Unidades: Codigo ? numero('F', r) : 0,
    FechaVencimiento: Codigo && g && !g.f && typeof g.v === 'number' ? serieAISO(g.v) : '',
    Estatus,
    Observaciones,
    Bloquear: 'No',
    Usuario: 'carga.inicial@rotadores.local',
    Rol: 'Rotador',
    Turno: '',
    FechaToma: fechaToma.toISOString(),
    Sede: 'Tocancipá',
  });
});

// ---------- Codigos (maestro de SKUs) ----------
const wc = wb.Sheets.Codigos;
const crudo = XLSX.utils.sheet_to_json(wc, { header: 1, defval: null, raw: true });
const iTit = crudo.findIndex((f) => f && String(f[0] ?? '').trim().toUpperCase() === 'CÓDIGO');
const tit = crudo[iTit].map((t) => String(t ?? '').trim());
const col = (nombre) => tit.indexOf(nombre);
const C = {
  Codigo: col('CÓDIGO'), Descripcion: col('DESCRIPCIÓN'), Familia: col('Familia'),
  FactorCajas: col('Factor Cajas'), CajXEstiba: col('Caj x Estiba'), Contenido: col('Contenido'),
  VidaUtil: col('Vida Útil'), FLimiteDesp: col('F.Límite Desp'), MinimoT1: col('Minimo T1'),
  MinimoT2: col('Minimo T2'), MinimoKA: col('Minimo KA'),
};
for (const [k, v] of Object.entries(C)) if (v < 0) throw new Error(`Codigos: no se encontro la columna de ${k}`);
const num = (v) => (v === null || v === '' || Number.isNaN(Number(v)) ? 0 : Math.round(Number(v) * 1e6) / 1e6);
const skusExcel = crudo.slice(iTit + 1)
  .filter((f) => f && f[C.Codigo] !== null && String(f[C.Codigo]).trim() !== '')
  .map((f) => ({
    Codigo: String(f[C.Codigo]).trim(),
    Descripcion: String(f[C.Descripcion] ?? '').trim(),
    Familia: String(f[C.Familia] ?? '').trim(),
    FactorCajas: num(f[C.FactorCajas]), CajXEstiba: num(f[C.CajXEstiba]), Contenido: num(f[C.Contenido]),
    VidaUtil: num(f[C.VidaUtil]), FLimiteDesp: num(f[C.FLimiteDesp]),
    MinimoT1: num(f[C.MinimoT1]), MinimoT2: num(f[C.MinimoT2]), MinimoKA: num(f[C.MinimoKA]),
  }));
const { SKUS_DEMO: skusAntes } = await import(join(raiz, 'src/datos/skusDemo.js'));
const enExcel = new Set(skusExcel.map((s) => s.Codigo));
const conservados = skusAntes.filter((s) => !enExcel.has(s.Codigo)); // ya no estan en Codigos: se dejan
const vistos = new Set();
const skus = [...skusExcel, ...conservados].filter((s) => (vistos.has(s.Codigo) ? false : vistos.add(s.Codigo)));

// ---------- Escribir ----------
const hoy = new Date().toISOString().slice(0, 10);
const nombreArchivo = rutaExcel.split('/').pop();
writeFileSync(join(raiz, 'src/datos/modulosDemo.js'),
`// Posiciones fisicas de bodega, una por CADA fila de la hoja "Conteos" del
// Excel de la planta (${nombreArchivo}), en el mismo orden (Orden = fila).
// Un nombre repetido (ej. M_KPASILLO__) son posiciones distintas, como en el
// Excel. Nombres exactos, con sus espacios. Regenerado ${hoy} con
// scripts/regenerar-desde-excel-planta.mjs — no editar a mano.
export const MODULOS_DEMO = ${JSON.stringify(modulos, null, 2)};
`);
writeFileSync(join(raiz, 'src/datos/conteosActualesDemo.js'),
`// Estado inicial de cada posicion = lo digitado en la hoja "Conteos" del
// Excel de la planta (${nombreArchivo}), un registro por fila con datos
// (mismo Orden que modulosDemo.js). Regenerado ${hoy} con
// scripts/regenerar-desde-excel-planta.mjs — no editar a mano.
export const CONTEOS_ACTUALES_DEMO = ${JSON.stringify(conteos, null, 2)};
`);
writeFileSync(join(raiz, 'src/datos/skusDemo.js'),
`// Maestro de SKUs, embebido (sin fetch) para que la app funcione como
// archivo local. Fuente: hoja "Codigos" de ${nombreArchivo} (${skusExcel.length}),
// mas ${conservados.length} codigos de la version anterior que ya no estan en esa hoja.
// Regenerado ${hoy} con scripts/regenerar-desde-excel-planta.mjs.
export const SKUS_DEMO = ${JSON.stringify(skus, null, 1)};
`);

const sinFicha = [...new Set(conteos.map((c) => c.Codigo).filter((c) => c && !vistos.has(c)))];
console.log(`posiciones: ${modulos.length} (filas ${filas[0]}-${filas.at(-1)}) · con datos: ${conteos.length} · con producto: ${conteos.filter((c) => c.Codigo).length}`);
console.log(`nombres distintos: ${new Set(modulos.map((m) => m.Modulo.trim())).size} · skus: ${skus.length} (Codigos ${skusExcel.length} + conservados ${conservados.length})`);
console.log(`codigos de conteos sin ficha: ${sinFicha.length ? sinFicha.join(', ') : 'ninguno'}`);
console.log(`fecha de toma usada: ${fechaToma.toISOString()}`);
