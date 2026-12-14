// Prueba local: genera el Excel de la planta con los datos embebidos.
// Uso: node scripts/probar-excel-planta.mjs <plantilla.xlsm> <salida.xlsm>
import { readFileSync, writeFileSync } from 'node:fs';
import { generarExcelPlanta, filasPlanta } from '../src/utilidades/excelPlanta.js';
import { MODULOS_DEMO } from '../src/datos/modulosDemo.js';
import { CONTEOS_ACTUALES_DEMO } from '../src/datos/conteosActualesDemo.js';

const [plantilla, salida] = process.argv.slice(2);
const filas = filasPlanta(MODULOS_DEMO, CONTEOS_ACTUALES_DEMO);
const bytes = generarExcelPlanta(readFileSync(plantilla), filas, new Date());
writeFileSync(salida, bytes);
console.log(`filas: ${filas.length} · sin producto: ${filas.filter((f) => !f.Codigo).length} · bytes: ${bytes.length}`);
