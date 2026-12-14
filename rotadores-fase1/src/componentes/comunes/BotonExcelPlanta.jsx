import { useState } from 'react';
import { descargarExcelPlanta } from '../../utilidades/excelPlanta';

// Descarga el Excel que usa la planta (Seg Rotacion, con su macro) ya
// digitado con los conteos actuales de la app. Ver utilidades/excelPlanta.js.
export function BotonExcelPlanta({ conteos, obtenerModulos }) {
  const [generando, setGenerando] = useState(false);
  const [error, setError] = useState('');

  async function descargar() {
    setGenerando(true);
    setError('');
    try {
      const modulos = await obtenerModulos();
      await descargarExcelPlanta(modulos || [], conteos);
    } catch (err) {
      setError(err.message || 'No se pudo generar el Excel de la planta.');
    } finally {
      setGenerando(false);
    }
  }

  return (
    <div style={{ display: 'grid', gap: 4, justifyItems: 'start' }}>
      <button className="boton-secundario boton-descarga" disabled={generando || conteos.length === 0} onClick={descargar}>
        {generando ? 'Generando Excel de la planta…' : '⬇ Descargar Excel de la planta (con macro)'}
      </button>
      <span className="texto-sub">El mismo Excel de rotación de siempre, ya digitado con los conteos de la app. Al abrirlo, habilita las macros.</span>
      {error && <span className="texto-sub" style={{ color: 'var(--rojo, #c0392b)', fontWeight: 700 }}>{error}</span>}
    </div>
  );
}
