// Convierte el Excel de la planta (Seg Rotacion OK.xlsm, hoja "Conteos") al
// formato sencillo que acepta el boton del Admin «Actualizar Conteos desde
// Excel»: una hoja, titulos en la fila 1, una fila por cada fila de la hoja
// Conteos (en el mismo orden, incluidas las posiciones vacias).
//
// Uso: node scripts/excel-planta-a-carga-admin.mjs "/ruta/Seg Rotacion OK.xlsm" "/ruta/salida.xlsx"
import { readFileSync } from 'node:fs';
import XLSX from 'xlsx';

const [entrada, salida] = process.argv.slice(2);
if (!entrada || !salida) {
  console.error('Uso: node scripts/excel-planta-a-carga-admin.mjs "<Excel de la planta>" "<salida.xlsx>"');
  process.exit(1);
}
const wb = XLSX.read(readFileSync(entrada), { type: 'buffer', cellDates: false });
const ws = wb.Sheets.Conteos;
if (!ws) throw new Error('El archivo no tiene la hoja "Conteos"');

const celda = (col, fila) => ws[`${col}${fila}`];
// Valor que muestra la celda; los espacios sueltos cuentan como vacio
const texto = (col, fila) => {
  const c = celda(col, fila);
  const v = c?.v === undefined || c?.v === null ? '' : String(c.v);
  return v.trim() === '' ? '' : v;
};
const digitado = (col, fila) => (celda(col, fila)?.f ? '' : texto(col, fila));
const numero = (col, fila) => {
  const c = celda(col, fila);
  return c && typeof c.v === 'number' ? c.v : Number(digitado(col, fila)) || 0;
};
const fecha = (fila) => {
  const c = celda('G', fila);
  if (!c || c.f || typeof c.v !== 'number') return '';
  const d = new Date(Math.round((c.v - 25569) * 86400000));
  return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;
};

const ultima = XLSX.utils.decode_range(ws['!ref']).e.r + 1;
const filas = [];
for (let r = 9; r <= ultima; r++) {
  const Modulo = celda('A', r)?.v;
  if (Modulo === undefined || String(Modulo).trim() === '') continue;
  const Codigo = digitado('B', r);
  filas.push({
    Modulo: String(Modulo),
    'Código': Codigo,
    Estibas: Codigo ? numero('D', r) : 0,
    Cajas: Codigo ? numero('E', r) : 0,
    Unidades: Codigo ? numero('F', r) : 0,
    'Fecha de vencimiento': Codigo ? fecha(r) : '',
    Observaciones: digitado('K', r),
    Estatus: digitado('L', r),
  });
}

const libro = XLSX.utils.book_new();
const hoja = XLSX.utils.json_to_sheet(filas, {
  header: ['Modulo', 'Código', 'Estibas', 'Cajas', 'Unidades', 'Fecha de vencimiento', 'Observaciones', 'Estatus'],
});
// Codigos siempre como texto (ej. "3128+", "162P", "22001")
for (let i = 0; i < filas.length; i++) {
  const ref = `B${i + 2}`;
  if (hoja[ref]) hoja[ref] = { t: 's', v: String(filas[i]['Código']) };
}
hoja['!cols'] = [{ wch: 22 }, { wch: 10 }, { wch: 8 }, { wch: 8 }, { wch: 9 }, { wch: 20 }, { wch: 28 }, { wch: 20 }];
XLSX.utils.book_append_sheet(libro, hoja, 'Conteos');
XLSX.writeFile(libro, salida);
console.log(`filas: ${filas.length} · con producto: ${filas.filter((f) => f['Código']).length} · vacias: ${filas.filter((f) => !f['Código'] && !f.Estatus && !f.Observaciones).length}`);
