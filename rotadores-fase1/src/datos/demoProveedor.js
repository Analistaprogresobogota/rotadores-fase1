import { ROTADORES_DEMO_INICIALES } from './datosDemo';
import { CONTEOS_ACTUALES_DEMO } from './conteosActualesDemo';
import { SKUS_DEMO } from './skusDemo';
import { MODULOS_DEMO } from './modulosDemo';
import { leerLocal, guardarLocal } from '../utilidades/almacenLocal';

// Estado del modo local: arranca con los datos reales embebidos (Excel) y
// guarda lo que se capture en el navegador, para que sobreviva a recargas.
// conteos = estado ACTUAL de cada posicion (un item por Modulo/Orden).
// historial = log append-only de cada captura, nunca se edita ni se borra.
const CLAVE = 'rotadores-datos-v1';
const guardado = leerLocal(CLAVE, null);
let conteos = guardado?.conteos || [...CONTEOS_ACTUALES_DEMO];
let historial = guardado?.historial || [];
let rotadores = guardado?.rotadores || [...ROTADORES_DEMO_INICIALES];
let bloqueos = [];
// Version de la semilla: 2 = agrega los productos adicionales de las
// posiciones mixtas (ids seed-mix-*). Un navegador que ya tenia datos
// guardados los recibe UNA sola vez, sin tocar lo que ya se capturo ahi. Una
// posicion puede tener el mismo codigo dos veces (fechas distintas), asi que
// se completa hasta la cantidad de la semilla, sin pasarse.
// 3 = lista de posiciones nueva (Excel de la planta 2026-12-09: una posicion
// por fila, 969). El "Orden" de antes ya no significa la misma posicion, asi
// que los conteos guardados se reemplazan por los del Excel nuevo (el
// historial se conserva).
const VERSION_SEMILLA = 3;
let semilla = guardado?.semilla || 1;
if (guardado && semilla < 3) {
  conteos = [...CONTEOS_ACTUALES_DEMO];
  semilla = VERSION_SEMILLA;
  guardarLocal(CLAVE, { conteos, historial, rotadores, semilla });
}
if (guardado && semilla < 2) {
  const clave = (c) => `${c.Orden}|${c.Codigo}`;
  const hay = new Map();
  conteos.forEach((c) => hay.set(clave(c), (hay.get(clave(c)) || 0) + 1));
  const debe = new Map();
  CONTEOS_ACTUALES_DEMO.forEach((c) => debe.set(clave(c), (debe.get(clave(c)) || 0) + 1));
  const ids = new Set(conteos.map((c) => c.id));
  const nuevos = CONTEOS_ACTUALES_DEMO.filter((c) => {
    if (!c.id.startsWith('seed-mix-') || ids.has(c.id) || (hay.get(clave(c)) || 0) >= debe.get(clave(c))) return false;
    hay.set(clave(c), (hay.get(clave(c)) || 0) + 1);
    return true;
  });
  conteos = [...conteos, ...nuevos];
  semilla = VERSION_SEMILLA;
  guardarLocal(CLAVE, { conteos, historial, rotadores, semilla });
}
function persistir() {
  guardarLocal(CLAVE, { conteos, historial, rotadores, semilla: VERSION_SEMILLA });
}

// Skus y Modulos van embebidos como modulos JS (ver skusDemo.js/modulosDemo.js),
// no se descargan por fetch: asi la app funciona abierta como archivo local
// (file://) sin servidor, con doble clic sobre el .html.
function retrasoSimulado() {
  return new Promise((resolve) => setTimeout(resolve, 200));
}

export function crearDemoProveedor() {
  return {
    async obtenerSkus() {
      await retrasoSimulado();
      return SKUS_DEMO;
    },

    async obtenerModulos() {
      await retrasoSimulado();
      return MODULOS_DEMO;
    },

    async obtenerConteos() {
      await retrasoSimulado();
      return conteos;
    },

    async obtenerHistorial() {
      await retrasoSimulado();
      return historial;
    },

    async guardarConteo(datos, idExistente) {
      await retrasoSimulado();
      if (idExistente) {
        const actualizado = { id: idExistente, ...datos };
        conteos = conteos.map((c) => (c.id === idExistente ? actualizado : c));
        persistir();
        return actualizado;
      }
      const nuevo = { id: `demo-${Date.now()}`, ...datos };
      conteos = [...conteos, nuevo];
      persistir();
      return nuevo;
    },

    // Borra un conteo puntual (se usa al quitar un producto de una posicion
    // mixta, para que el registro viejo no quede huerfano).
    async eliminarConteo(id) {
      await retrasoSimulado();
      conteos = conteos.filter((c) => c.id !== id);
      persistir();
    },

    async crearHistorial(datos) {
      await retrasoSimulado();
      const nuevo = { id: `hist-${Date.now()}`, ...datos };
      historial = [nuevo, ...historial];
      persistir();
      return nuevo;
    },

    async obtenerRotadores() {
      await retrasoSimulado();
      return rotadores;
    },

    async crearRotador(datos) {
      await retrasoSimulado();
      const nuevo = { id: `rot-${Date.now()}`, Activo: 'Si', ...datos };
      rotadores = [...rotadores, nuevo];
      persistir();
      return nuevo;
    },

    async eliminarRotador(id) {
      await retrasoSimulado();
      rotadores = rotadores.filter((r) => r.id !== id);
      persistir();
    },

    // En modo demo solo hay un dispositivo, asi que los bloqueos de edicion
    // y el tiempo real no aplican de verdad, pero se implementan igual para
    // que el resto de la app (multi-rotador) funcione sin condicionales.
    async obtenerBloqueos() {
      await retrasoSimulado();
      return bloqueos;
    },
    async bloquearPosicion(orden, usuarioActual, turno) {
      await retrasoSimulado();
      bloqueos = [
        ...bloqueos.filter((b) => b.Orden !== orden),
        { Orden: orden, Usuario: usuarioActual, Turno: turno, CreadoEn: new Date().toISOString() },
      ];
    },
    async liberarPosicion(orden) {
      await retrasoSimulado();
      bloqueos = bloqueos.filter((b) => b.Orden !== orden);
    },
    suscribirseCambios() {
      return () => {};
    },
    async actualizarResultadoMacro() {},
  };
}
