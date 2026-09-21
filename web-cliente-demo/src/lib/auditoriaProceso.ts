import { parseDatoDatos } from './datoApiAdapter'
import { claveAgrupacion } from './datoGrupos'
import { construirTimeline, type DatoTimelineEvento } from './datoTimeline'

export type EventoAuditoria = DatoTimelineEvento & {
  revision: number | null
}

export function rutaHistorialDato(datoId: string): string {
  return `/app/historial-dato/${encodeURIComponent(datoId.trim())}`
}

export function revisionDeRegistro(row: unknown): number | null {
  if (!row || typeof row !== 'object') return null
  const revision = (row as Record<string, unknown>).revision
  return typeof revision === 'number' && Number.isFinite(revision) ? revision : null
}

/**
 * Resuelve la clave de proceso a auditar.
 * Prefiere `correlacionId`; si la consulta es un datoId, usa la correlación de esa fila.
 * No usa `origenes` como clave raíz.
 */
export function resolverClaveAuditoria(consulta: string, rawDatos: unknown[]): string {
  const q = consulta.trim()
  if (!q) return ''

  for (const row of rawDatos) {
    const parsed = parseDatoDatos(row)
    if (!parsed) continue
    if ((parsed.correlacionId ?? '').trim() === q) return parsed.correlacionId!.trim()
  }

  for (const row of rawDatos) {
    const parsed = parseDatoDatos(row)
    if (!parsed) continue
    if (parsed.clienteId === q) return claveAgrupacion(parsed) || parsed.clienteId
  }

  return q
}

export function eventosAuditoriaProceso(rawDatos: unknown[], correlacionId: string): EventoAuditoria[] {
  const timeline = construirTimeline(rawDatos, correlacionId)
  const revisionPorDato = new Map<string, number | null>()
  for (const row of rawDatos) {
    const parsed = parseDatoDatos(row)
    if (!parsed) continue
    revisionPorDato.set(parsed.clienteId, revisionDeRegistro(row))
  }
  return timeline.map((evento) => ({
    ...evento,
    revision: revisionPorDato.get(evento.datoId) ?? null,
  }))
}

export function correlacionRaizEvento(evento: DatoTimelineEvento): string {
  return evento.correlacionId.trim()
}
