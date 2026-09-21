import { parseDatoDatos } from './datoApiAdapter'
import { extraerPayloadDato } from './datoPayload'

export type HistorialFilaVista = {
  txId: string
  timestamp: string
  isDelete: boolean
  resumen: string
  cliente?: unknown
  record?: unknown
  restauradoDesdeTxId?: string
}

export type AccionLineaTiempo = {
  tipo: 'creado' | 'editado' | 'baja' | 'restaurado'
  etiqueta: string
  fecha: string
  txId: string
  restauradoDesdeTxId?: string
}

export type LineaTiempoRespuesta = {
  ok: boolean
  clienteId: string
  acciones: AccionLineaTiempo[]
}

function tiempoMs(timestamp: string): number {
  const parsed = Date.parse(timestamp)
  return Number.isNaN(parsed) ? Number.NEGATIVE_INFINITY : parsed
}

function restauradoDesdeItem(item: Record<string, unknown>, record: unknown): string | undefined {
  if (typeof item.restauradoDesdeTxId === 'string' && item.restauradoDesdeTxId.trim()) {
    return item.restauradoDesdeTxId.trim()
  }
  const payload = extraerPayloadDato(record)
  const meta = payload && typeof payload._baasMeta === 'object' && payload._baasMeta && !Array.isArray(payload._baasMeta)
    ? (payload._baasMeta as Record<string, unknown>)
    : null
  const desde = meta && typeof meta.restauradoDesdeTxId === 'string' ? meta.restauradoDesdeTxId.trim() : ''
  return desde || undefined
}

/**
 * Revisión vigente = la más reciente por timestamp (desempate por txId).
 * No asume que el API venga ordenado ni un índice fijo.
 */
export function txIdRevisionVigente(filas: HistorialFilaVista[]): string | null {
  if (filas.length === 0) return null
  const vigente = filas.reduce((best, fila) => {
    const byTime = tiempoMs(fila.timestamp) - tiempoMs(best.timestamp)
    if (byTime > 0) return fila
    if (byTime < 0) return best
    return fila.txId.localeCompare(best.txId) > 0 ? fila : best
  })
  return vigente.txId.trim() || null
}

/**
 * Una revisión es restaurable si el historial tiene más de una entrada,
 * no es baja (`isDelete`) y no es la revisión vigente.
 */
export function revisionEsRestaurable(fila: HistorialFilaVista, historial: HistorialFilaVista[]): boolean {
  if (historial.length < 2) return false
  if (!fila.txId.trim()) return false
  if (fila.isDelete) return false
  const vigente = txIdRevisionVigente(historial)
  return Boolean(vigente) && fila.txId !== vigente
}

export function historialTieneRestaurables(filas: HistorialFilaVista[]): boolean {
  return filas.some((fila) => revisionEsRestaurable(fila, filas))
}

/** Normaliza la respuesta de GET /datos/{datoId}/historial. */
export function operacionesHistorialDesdeRespuesta(datos: unknown): HistorialFilaVista[] {
  const raw = Array.isArray(datos) ? datos : []
  return raw
    .map((op: unknown) => {
      const item = op && typeof op === 'object' ? (op as Record<string, unknown>) : {}
      const rec = parseDatoDatos(item.record)
      return {
        txId: String(item.txId ?? ''),
        timestamp: String(item.timestamp ?? ''),
        isDelete: Boolean(item.isDelete),
        resumen: rec
          ? `${rec.nombre} (${rec.estado})`
          : item.isDelete
            ? 'Baja / borrado lógico'
            : String((item.record as Record<string, unknown> | undefined)?.datoId ?? 'Sin registro'),
        cliente: item.record ?? null,
        record: item.record ?? null,
        restauradoDesdeTxId: restauradoDesdeItem(item, item.record),
      } satisfies HistorialFilaVista
    })
    .filter((x) => x.txId)
    .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime())
}

export function historialConPayloads(datos: unknown): {
  filas: HistorialFilaVista[]
  payloads: Array<Record<string, unknown> | null>
} {
  const raw = Array.isArray(datos) ? datos : []
  const combinado = raw
    .map((op: unknown) => {
      const item = op && typeof op === 'object' ? (op as Record<string, unknown>) : {}
      const rec = parseDatoDatos(item.record)
      const fila: HistorialFilaVista = {
        txId: String(item.txId ?? ''),
        timestamp: String(item.timestamp ?? ''),
        isDelete: Boolean(item.isDelete),
        resumen: rec
          ? `${rec.nombre} (${rec.estado})`
          : item.isDelete
            ? 'Baja / borrado lógico'
            : String((item.record as Record<string, unknown> | undefined)?.datoId ?? 'Sin registro'),
        cliente: item.record ?? null,
        record: item.record ?? null,
        restauradoDesdeTxId: restauradoDesdeItem(item, item.record),
      }
      return { fila, payload: extraerPayloadDato(item.record) }
    })
    .filter((x) => x.fila.txId)
    .sort((a, b) => new Date(a.fila.timestamp).getTime() - new Date(b.fila.timestamp).getTime())
  return {
    filas: combinado.map((x) => x.fila),
    payloads: combinado.map((x) => x.payload),
  }
}
