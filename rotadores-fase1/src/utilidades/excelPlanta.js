import * as XLSX from 'xlsx';

// En el navegador (Vite) xlsx trae CFB como export; en Node (pruebas) viene
// dentro de default.
const CFB = XLSX.CFB || XLSX.default?.CFB;

// "Excel de la planta": toma el MISMO libro que usa la planta (Seg Rotacion,
// .xlsm con macro, dinamicas y formulas) como plantilla y solo reescribe las
// columnas que antes se digitaban a mano en la hoja "Conteos". Todo lo demas
// (formulas, macro, dinamicas, formatos, hojas ocultas) queda intacto: la
// planta abre el archivo, habilita macros y lo usa como siempre.
//
// No se usa XLSX.read/write (perderia la macro y las dinamicas): se edita el
// XML de la hoja directamente dentro del zip.

const HOJA = 'Conteos';
const FILA_TITULOS = 8;
const FILA_INICIO = 9;

// Columnas de digitacion de la hoja Conteos (fila 8 de la plantilla).
const COL = {
  modulo: 'A', codigo: 'B', estibas: 'D', cajas: 'E', unidades: 'F', vence: 'G',
  observaciones: 'K', estatus: 'L', bodega: 'AE', fase: 'AF',
};
const COLUMNAS_DIGITACION = Object.values(COL);

const dec = new TextDecoder();
const enc = new TextEncoder();

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const colANum = (c) => [...c].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);

// Fecha -> numero de serie de Excel (dias desde 1899-12-30)
function serieExcel(y, m, d, h = 0, mi = 0, s = 0) {
  return (Date.UTC(y, m - 1, d, h, mi, s) - Date.UTC(1899, 11, 30)) / 86400000;
}
export function fechaASerie(valor) {
  if (!valor) return null;
  const t = String(valor).trim();
  let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return serieExcel(+m[1], +m[2], +m[3]);
  m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return serieExcel(+m[3], +m[2], +m[1]);
  return null;
}

// CFB guarda las rutas como "/xl/...".
const buscar = (zip, ruta) => CFB.find(zip, ruta.startsWith('/') ? ruta : `/${ruta}`);

function leer(zip, ruta) {
  const e = buscar(zip, ruta);
  if (!e) throw new Error(`La plantilla no tiene ${ruta}`);
  return dec.decode(e.content);
}
function escribir(zip, ruta, texto) {
  buscar(zip, ruta).content = enc.encode(texto);
}

// Busca el archivo XML de la hoja "Conteos" (por nombre, no por numero, por si
// la planta reordena hojas en una version nueva del Excel).
function rutaHoja(zip, nombre) {
  const wb = leer(zip, 'xl/workbook.xml');
  const hoja = wb.match(new RegExp(`<sheet [^>]*name="${nombre}"[^>]*>`));
  if (!hoja) throw new Error(`La plantilla no tiene la hoja "${nombre}"`);
  const rid = hoja[0].match(/r:id="([^"]+)"/)[1];
  const rels = leer(zip, 'xl/_rels/workbook.xml.rels');
  const rel = rels.match(new RegExp(`<Relationship [^>]*Id="${rid}"[^>]*>`))[0];
  const destino = rel.match(/Target="([^"]+)"/)[1].replace(/^\/?xl\//, '');
  const indice = [...wb.matchAll(/<sheet /g)].findIndex((x) => x.index === hoja.index);
  return { ruta: `xl/${destino}`, indice };
}

const RE_CELDA = /<c r="([A-Z]+)(\d+)"[^>]*?(?:\/>|>[\s\S]*?<\/c>)/g;

function celdas(filaXml) {
  return [...filaXml.matchAll(RE_CELDA)].map((m) => ({ col: m[1], xml: m[0] }));
}
const estilo = (xml) => xml?.match(/ s="(\d+)"/)?.[0] || '';

function celdaTexto(ref, s, texto) {
  return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${esc(texto)}</t></is></c>`;
}
function celdaNumero(ref, s, n) {
  return `<c r="${ref}"${s}><v>${n}</v></c>`;
}
const celdaVacia = (ref, s) => `<c r="${ref}"${s}/>`;

// Formula con su valor guardado borrado: Excel la recalcula al abrir.
function limpiarFormula(xml) {
  if (!xml.includes('<f')) return xml;
  return xml.replace(/<v>[\s\S]*?<\/v>|<v\/>/g, '').replace(/ t="(str|e|n|b)"/, '');
}

// Formulas de una fila "modelo" pasadas a otra fila (solo referencias relativas
// de esa misma fila, que es lo que usa la hoja Conteos).
function moverFormula(formula, desde, hasta) {
  return formula.replace(new RegExp(`(^|[^A-Za-z$])(\\$?[A-Z]{1,3})${desde}(?!\\d)`, 'g'), `$1$2${hasta}`);
}

/**
 * @param {Uint8Array|ArrayBuffer} plantilla  bytes del .xlsm de la planta
 * @param {Array} filas  [{ Modulo, Codigo, Estibas, Cajas, Unidades, FechaVencimiento, Observaciones, Estatus, Bodega, Fase }]
 * @param {Date} ahora   hora de la toma (celda "Hora" de la hoja)
 * @returns {Uint8Array} el .xlsm listo para descargar
 */
export function generarExcelPlanta(plantilla, filas, ahora = new Date()) {
  const zip = CFB.read(plantilla instanceof Uint8Array ? plantilla : new Uint8Array(plantilla), { type: 'array' });
  const { ruta, indice } = rutaHoja(zip, HOJA);
  let xml = leer(zip, ruta);

  const reFila = /<row r="(\d+)"([^>]*)>([\s\S]*?)<\/row>|<row r="(\d+)"([^>]*)\/>/g;
  const filasXml = new Map();
  for (const m of xml.matchAll(reFila)) filasXml.set(+(m[1] || m[4]), { attrs: m[2] ?? m[5], cuerpo: m[3] ?? '' });
  const ultimaPlantilla = Math.max(...filasXml.keys());

  // Fila modelo para estilos y para crear filas nuevas si hay mas datos que
  // filas con formulas en la plantilla. Formulas compartidas -> se toman de la
  // fila donde estan escritas completas (la primera que las define).
  const modelo = filasXml.get(FILA_INICIO + 1) || filasXml.get(FILA_INICIO);
  const formulasModelo = {};
  const filaModeloNum = FILA_INICIO + 1;
  for (const c of celdas(modelo.cuerpo)) {
    const f = c.xml.match(/<f[^>]*>([\s\S]*?)<\/f>/);
    if (f) formulasModelo[c.col] = { formula: f[1], s: estilo(c.xml) };
  }
  // Las compartidas que en la fila modelo no traen texto: buscar su definicion
  for (const m of xml.matchAll(/<c r="([A-Z]+)(\d+)"[^>]*>\s*<f t="shared" ref="[^"]*"[^>]*si="(\d+)"[^>]*>([\s\S]*?)<\/f>/g)) {
    const [, col, fila, , formula] = m;
    if (!formulasModelo[col] || !formulasModelo[col].formula) {
      formulasModelo[col] = { formula: moverFormula(formula, fila, filaModeloNum), s: formulasModelo[col]?.s || '' };
    }
  }
  const estilosModelo = Object.fromEntries(celdas(modelo.cuerpo).map((c) => [c.col, estilo(c.xml)]));

  const total = Math.max(filas.length, 1);
  const ultimaNueva = FILA_INICIO + total - 1;
  const hasta = Math.max(ultimaPlantilla, ultimaNueva);

  for (let r = FILA_INICIO; r <= hasta; r++) {
    const dato = filas[r - FILA_INICIO];
    let fila = filasXml.get(r);
    let lista;
    if (fila) {
      lista = celdas(fila.cuerpo);
      // Fila de la plantilla que sobra y no tiene digitacion: se deja tal cual
      if (!dato && !lista.some((c) => COLUMNAS_DIGITACION.includes(c.col) && c.col !== COL.bodega && c.col !== COL.fase && /<v>|<is>/.test(c.xml))) continue;
      lista = lista.map((c) => ({ col: c.col, xml: limpiarFormula(c.xml) }));
    } else {
      if (!dato) continue;
      // Fila nueva: mismas formulas que la fila modelo, movidas a esta fila
      lista = Object.entries(formulasModelo).map(([col, { formula, s }]) => ({
        col, xml: `<c r="${col}${r}"${s}><f>${moverFormula(formula, filaModeloNum, r)}</f></c>`,
      }));
      fila = { attrs: modelo.attrs.replace(/ spans="[^"]*"/, '') };
    }
    const porCol = new Map(lista.map((c) => [c.col, c.xml]));
    const s = (col) => estilo(porCol.get(col)) || estilosModelo[col] || '';
    const poner = (col, valor, tipo) => {
      const ref = `${col}${r}`;
      if (valor === null || valor === undefined || valor === '') porCol.set(col, celdaVacia(ref, s(col)));
      else if (tipo === 'n') porCol.set(col, celdaNumero(ref, s(col), valor));
      else porCol.set(col, celdaTexto(ref, s(col), valor));
    };
    if (dato) {
      const num = (v) => (v === null || v === undefined || v === '' || Number(v) === 0 ? null : Number(v));
      poner(COL.modulo, dato.Modulo || '');
      poner(COL.codigo, dato.Codigo ? String(dato.Codigo) : '');
      const conProducto = Boolean(dato.Codigo);
      poner(COL.estibas, conProducto ? num(dato.Estibas) : null, 'n');
      poner(COL.cajas, conProducto ? num(dato.Cajas) : null, 'n');
      poner(COL.unidades, conProducto ? num(dato.Unidades) : null, 'n');
      poner(COL.vence, conProducto ? fechaASerie(dato.FechaVencimiento) : null, 'n');
      poner(COL.observaciones, dato.Observaciones || '');
      poner(COL.estatus, dato.Estatus || '');
      poner(COL.bodega, dato.Bodega || '');
      poner(COL.fase, dato.Fase || '');
      // Toda fila con datos lleva las formulas de la hoja (en la plantilla
      // algunas celdas quedaron escritas a mano, ej. H9 "Dias para vencer").
      for (const [col, { formula }] of Object.entries(formulasModelo)) {
        if (!(porCol.get(col) || '').includes('<f')) {
          porCol.set(col, `<c r="${col}${r}"${s(col)}><f>${moverFormula(formula, filaModeloNum, r)}</f></c>`);
        }
      }
    } else {
      // Fila de la plantilla que sobra: se borra la digitacion vieja (Bodega y
      // Fase se dejan: son datos fijos de la fila, no del conteo del dia)
      for (const col of COLUMNAS_DIGITACION) if (porCol.has(col) && col !== COL.bodega && col !== COL.fase) poner(col, null);
    }
    const cuerpo = [...porCol.entries()].sort((a, b) => colANum(a[0]) - colANum(b[0])).map(([, x]) => x).join('');
    filasXml.set(r, { attrs: fila.attrs, cuerpo });
  }

  // Encabezado: hora de la toma (C5). La fecha (C4) ya es =HOY() en la plantilla.
  const hora = serieExcel(ahora.getFullYear(), ahora.getMonth() + 1, ahora.getDate(), ahora.getHours(), ahora.getMinutes(), ahora.getSeconds());
  const f5 = filasXml.get(5);
  if (f5) {
    const lista = celdas(f5.cuerpo);
    const c5 = lista.find((c) => c.col === 'C');
    const nueva = celdaNumero('C5', estilo(c5?.xml), hora);
    f5.cuerpo = c5 ? f5.cuerpo.replace(c5.xml, nueva) : f5.cuerpo + nueva;
  }

  // Reconstruir sheetData con las filas en orden
  const nuevasFilas = [...filasXml.entries()].sort((a, b) => a[0] - b[0])
    .map(([r, f]) => (f.cuerpo ? `<row r="${r}"${f.attrs}>${f.cuerpo}</row>` : `<row r="${r}"${f.attrs}/>`)).join('');
  xml = xml.replace(/<sheetData>[\s\S]*<\/sheetData>|<sheetData\/>/, `<sheetData>${nuevasFilas}</sheetData>`);

  // El filtro de la hoja cubre las filas con datos
  const ultimaDatos = FILA_INICIO + total - 1;
  xml = xml.replace(/(<autoFilter ref="A)(\d+)(:[A-Z]+)\d+"/, `$1${FILA_TITULOS}$3${ultimaDatos}"`);
  xml = xml.replace(/<dimension ref="([A-Z]+\d+):([A-Z]+)\d+"\/>/, (m, a, b) => `<dimension ref="${a}:${b}${Math.max(hasta, 9)}"/>`);
  escribir(zip, ruta, xml);

  // Libro: recalcular todo al abrir y quitar la cadena de calculo vieja
  let wb = leer(zip, 'xl/workbook.xml');
  wb = wb.replace(/<calcPr([^>]*?)\/>/, (m, a) => `<calcPr${a.replace(/ fullCalcOnLoad="[^"]*"| calcCompleted="[^"]*"/g, '')} fullCalcOnLoad="1"/>`);
  wb = wb.replace(
    new RegExp(`(<definedName name="_xlnm\\._FilterDatabase" localSheetId="${indice}"[^>]*>${HOJA}!\\$A\\$)(\\d+)(:\\$[A-Z]+\\$)\\d+`),
    `$1${FILA_TITULOS}$3${ultimaDatos}`
  );
  escribir(zip, 'xl/workbook.xml', wb);
  if (buscar(zip, 'xl/calcChain.xml')) {
    CFB.utils.cfb_del(zip, '/xl/calcChain.xml');
    escribir(zip, 'xl/_rels/workbook.xml.rels', leer(zip, 'xl/_rels/workbook.xml.rels').replace(/<Relationship [^>]*calcChain[^>]*\/>/, ''));
    escribir(zip, '[Content_Types].xml', leer(zip, '[Content_Types].xml').replace(/<Override [^>]*calcChain[^>]*\/>/, ''));
  }

  return CFB.write(zip, { type: 'array', fileType: 'zip', compression: true });
}

// Arma las filas en el orden de la hoja: cada posicion (Orden) con sus
// productos; una posicion sin conteo sale con solo el Modulo, igual que en
// el Excel digitado a mano.
export function filasPlanta(modulos, conteos) {
  const porOrden = new Map();
  for (const c of conteos) {
    const k = Number(c.Orden);
    if (!porOrden.has(k)) porOrden.set(k, []);
    porOrden.get(k).push(c);
  }
  const ordenados = [...modulos].filter((m) => m.Activo !== 'No').sort((a, b) => Number(a.Orden) - Number(b.Orden));
  const salida = [];
  const vistos = new Set();
  for (const m of ordenados) {
    const lista = porOrden.get(Number(m.Orden)) || [{ Modulo: m.Modulo, Codigo: '' }];
    vistos.add(Number(m.Orden));
    // Cada registro lleva su nombre de modulo (un modulo añadido puede tener
    // otro nombre); si no trae, el de la posicion, exacto como en el Excel.
    for (const c of lista) salida.push({ ...c, Modulo: c.Modulo || m.Modulo, Bodega: m.Bodega, Fase: m.Fase });
  }
  // Conteos de posiciones que ya no estan en el catalogo: al final, sin perderlos
  for (const [orden, lista] of porOrden) if (!vistos.has(orden)) salida.push(...lista);
  return salida;
}

export async function descargarExcelPlanta(modulos, conteos) {
  const resp = await fetch(`${import.meta.env.BASE_URL}plantilla-planta.xlsm`);
  if (!resp.ok) throw new Error('No se encontró la plantilla del Excel de la planta.');
  const bytes = generarExcelPlanta(new Uint8Array(await resp.arrayBuffer()), filasPlanta(modulos, conteos));
  const hoy = new Date();
  const dd = String(hoy.getDate()).padStart(2, '0');
  const mm = String(hoy.getMonth() + 1).padStart(2, '0');
  const blob = new Blob([bytes], { type: 'application/vnd.ms-excel.sheet.macroEnabled.12' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Seg Rotacion ${dd}-${mm}-${hoy.getFullYear()}.xlsm`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
