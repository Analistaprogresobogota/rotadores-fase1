import { useState } from 'react';
import { useSession } from '../../contexto/useSession';
import { useDatos } from '../../hooks/useDatos';
import { CONFIG } from '../../config';
import { formatoISODatetime } from '../../utilidades/fechas';
import { leerExcelConteos } from '../../utilidades/importarConteos';
import { SectionTitle } from '../comunes/SectionTitle';

// Sincroniza Conteos desde un Excel con las mismas columnas que produce
// "Descargar Excel" (no el Excel real completo, pesado y con hojas que no
// aplican) — pensado para retomar la informacion mas actualizada si el
// aplicativo dejo de usarse un tiempo.
//
// Por cada Modulo que SI existe en el catalogo (MODULOS_DEMO): las filas
// del Excel para ese modulo reemplazan por completo lo que hay guardado
// ahi (se actualiza lo que coincide por Codigo, se crea lo nuevo, y se
// borra lo que ya no viene en el Excel) — asi funciona bien tanto para
// posiciones normales como mixtas (2+ productos), sin dejar registros
// huerfanos.
//
// Los Modulo que NO existen en el catalogo se listan aparte: eso significa
// que el layout fisico de la bodega cambio de verdad, y ese caso si
// requiere actualizar el catalogo por codigo (no se puede resolver solo
// subiendo un Excel), ver scripts/actualizar-desde-excel.mjs.
export function ActualizarConteosExcel() {
  const { usuario } = useSession();
  const { obtenerModulos, obtenerConteos, guardarConteo, eliminarConteo, crearHistorial } = useDatos();
  const [procesando, setProcesando] = useState(false);
  const [resultado, setResultado] = useState(null);
  const [error, setError] = useState(null);

  async function subirArchivo(e) {
    const archivo = e.target.files?.[0];
    e.target.value = '';
    if (!archivo) return;

    setProcesando(true);
    setError(null);
    setResultado(null);
    try {
      const filasExcel = await leerExcelConteos(archivo);
      const [modulos, conteosActuales] = await Promise.all([obtenerModulos(), obtenerConteos()]);

      // Un nombre puede repetirse en varias posiciones (ej. M_KPASILLO__): la
      // 1a fila del Excel con ese nombre va a la 1a posicion, la 2a a la 2a...
      // Si el Excel trae mas filas que posiciones, las sobrantes quedan en la
      // ultima (como producto adicional).
      const ordenesPorModulo = new Map();
      [...modulos]
        .sort((a, b) => Number(a.Orden) - Number(b.Orden))
        .forEach((m) => {
          const k = m.Modulo.trim();
          if (!ordenesPorModulo.has(k)) ordenesPorModulo.set(k, []);
          ordenesPorModulo.get(k).push(m.Orden);
        });
      const usados = new Map();

      const porModulo = new Map();
      const sinCoincidencia = [];
      filasExcel.forEach((f) => {
        const lista = ordenesPorModulo.get(f.Modulo.trim());
        const n = usados.get(f.Modulo.trim()) || 0;
        usados.set(f.Modulo.trim(), n + 1);
        const orden = lista ? lista[Math.min(n, lista.length - 1)] : undefined;
        if (orden === undefined) {
          sinCoincidencia.push(f.Modulo);
          return;
        }
        if (!porModulo.has(orden)) porModulo.set(orden, []);
        porModulo.get(orden).push(f);
      });

      let actualizados = 0;
      let creados = 0;
      let borrados = 0;

      for (const [orden, filasLeidas] of porModulo) {
        // Una fila con solo el modulo (sin producto, estatus ni observacion)
        // significa "posicion vacia": se borra lo que habia y no se crea
        // nada, para que quede pendiente (no "revisada").
        const filasDelModulo = filasLeidas.filter((f) => f.Codigo || f.Estatus || f.Observaciones);
        const existentes = conteosActuales.filter((c) => c.Orden === orden);
        // Cada registro guardado se reusa una sola vez, por codigo (una
        // posicion puede tener el mismo codigo dos veces); lo que sobra se borra.
        const disponibles = new Map();
        for (const c of existentes) {
          if (!disponibles.has(c.Codigo)) disponibles.set(c.Codigo, []);
          disponibles.get(c.Codigo).push(c);
        }
        const asignados = filasDelModulo.map((f) => disponibles.get(f.Codigo)?.shift() || null);
        const usados = new Set(asignados.filter(Boolean).map((c) => c.id));

        // Borra lo que ya no viene en el Excel para esta posicion.
        for (const c of existentes) {
          if (!usados.has(c.id)) {
            await eliminarConteo(c.id);
            borrados += 1;
          }
        }

        // Actualiza o crea cada fila del Excel para esta posicion.
        for (const [i, f] of filasDelModulo.entries()) {
          const existente = asignados[i];
          const datos = {
            Modulo: modulos.find((m) => m.Orden === orden)?.Modulo ?? f.Modulo,
            Orden: orden,
            Codigo: f.Codigo,
            Estibas: f.Estibas,
            Cajas: f.Cajas,
            Unidades: f.Unidades,
            FechaVencimiento: f.FechaVencimiento,
            Estatus: f.Estatus,
            Observaciones: f.Observaciones,
            Bloquear: 'No',
            Usuario: usuario,
            Rol: 'Admin',
            Turno: '',
            FechaToma: formatoISODatetime(new Date()),
            Sede: CONFIG.sede,
          };
          await guardarConteo(datos, existente?.id);
          await crearHistorial(datos);
          if (existente) actualizados += 1;
          else creados += 1;
        }
      }

      setResultado({
        posiciones: porModulo.size,
        actualizados,
        creados,
        borrados,
        sinCoincidencia: [...new Set(sinCoincidencia)],
      });
    } catch (err) {
      setError(err.message || 'No se pudo procesar el archivo.');
    } finally {
      setProcesando(false);
    }
  }

  return (
    <div className="panel" style={{ display: 'grid', gap: 12 }}>
      <SectionTitle
        icono="🔄"
        titulo="Actualizar Conteos desde Excel"
        sub="Sube un Excel con las mismas columnas que produce “Descargar Excel” en Conteos — no el Excel real completo."
      />

      <label className="boton-secundario" style={{ justifySelf: 'start', cursor: procesando ? 'default' : 'pointer' }}>
        {procesando ? 'Procesando…' : '📤 Subir Excel de Conteos'}
        <input type="file" accept=".xlsx,.xls" onChange={subirArchivo} disabled={procesando} style={{ display: 'none' }} />
      </label>

      {error && (
        <div className="texto-sub" style={{ color: 'var(--error)' }}>
          {error}
        </div>
      )}

      {resultado && (
        <div style={{ display: 'grid', gap: 6, fontSize: 13 }}>
          <div>
            ✅ {resultado.posiciones} posiciones procesadas — {resultado.actualizados} actualizadas, {resultado.creados} creadas,{' '}
            {resultado.borrados} borradas (ya no venían en el Excel).
          </div>
          {resultado.sinCoincidencia.length > 0 && (
            <div style={{ color: 'var(--warn)' }}>
              ⚠ {resultado.sinCoincidencia.length} módulo(s) del Excel no existen en el catálogo actual — el layout de
              bodega pudo haber cambiado, esto requiere actualizar el catálogo con código, no se resuelve solo con este
              botón: {resultado.sinCoincidencia.join(', ')}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
