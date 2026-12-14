// "One Way · Fase B" o solo "One Way" si la fila no trae Fase
export function bodegaYFase(m) {
  return [m.Bodega, m.Fase ? `Fase ${m.Fase}` : ''].filter(Boolean).join(' · ');
}
