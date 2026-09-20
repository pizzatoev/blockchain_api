import type { ClienteApi } from '../types/api'

export interface FiltrosDato {
  busqueda: string
  sistemaOrigen: string
  proceso: string
  evento: string
}

export type CampoFiltroDato = 'sistemaOrigen' | 'proceso' | 'evento'

export function opcionesFiltroDato(rows: ClienteApi[], campo: CampoFiltroDato): string[] {
  return [...new Set(rows.map((row) => row[campo]?.trim()).filter((value): value is string => Boolean(value)))].sort(
    (a, b) => a.localeCompare(b, 'es', { sensitivity: 'base' }),
  )
}

export function filtrarDatos(rows: ClienteApi[], filtros: FiltrosDato): ClienteApi[] {
  const q = filtros.busqueda.trim().toLowerCase()

  return rows.filter((row) => {
    if (filtros.sistemaOrigen && row.sistemaOrigen !== filtros.sistemaOrigen) return false
    if (filtros.proceso && row.proceso !== filtros.proceso) return false
    if (filtros.evento && row.evento !== filtros.evento) return false
    if (!q) return true

    const haystack = [
      row.clienteId,
      row.nombre,
      row.numeroDocumento,
      row.notas,
      row.sistemaOrigen,
      row.proceso,
      row.evento,
      row.correlacionId,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()

    return haystack.includes(q)
  })
}
