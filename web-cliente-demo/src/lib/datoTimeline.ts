import { esFechaSinHora } from './format'
import { extraerPayloadDato } from './datoPayload'

const LOTE_CORRELACION = /^agrofusion:lote:(\d+)$/i

export type FuenteFechaTimeline =
  | 'fechaEvento'
  | 'lote.fechaCreacion'
  | 'certificacion.fechaCertificacion'
  | 'fechaActualizacion'
  | 'fechaCreacion'
  | ''

export type DatoTimelineEvento = {
  datoId: string
  tipo: string
  correlacionId: string
  origenesCorrelacionIds: string[]
  sistemaOrigen: string
  proceso: string
  evento: string
  entidadTipo: string
  entidadId: string
  loteId: string
  /** Fecha de negocio para mostrar. Puede ser `YYYY-MM-DD` sin hora. */
  fechaIso: string
  fechaFuente: FuenteFechaTimeline
  /**
   * Timestamp técnico para ordenar. Si `fechaIso` no tiene hora, se usa
   * `fechaCreacion`/`fechaActualizacion` del registro `GET /datos`.
   */
  fechaOrdenIso: string
  fechaSinHora: boolean
  hash: string
  txId: string
  payload: Record<string, unknown> | null
}

export type IdentidadTrazabilidadInput = {
  correlacionId?: string
  entidadTipo?: string
  entidadId?: string
  loteId?: string
  origenesCorrelacionIds?: string[]
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

function texto(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function idTexto(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (typeof value === 'string' && value.trim() !== '') return value.trim()
  return ''
}

export function extraerEntidad(payload: Record<string, unknown> | null): { tipo: string; id: string } {
  const entidad = asRecord(payload?.entidad)
  return {
    tipo: texto(entidad?.tipo),
    id: idTexto(entidad?.id),
  }
}

export function extraerLoteIdPayload(payload: Record<string, unknown> | null): string {
  const lote = asRecord(payload?.lote)
  return idTexto(lote?.id) || idTexto(lote?.loteId)
}

export function extraerCorrelacionIdsOrigenes(payload: Record<string, unknown> | null): string[] {
  const origenes = payload?.origenes
  if (!Array.isArray(origenes)) return []
  const ids: string[] = []
  for (const item of origenes) {
    const correlacionId = texto(asRecord(item)?.correlacionId)
    if (correlacionId && !ids.includes(correlacionId)) ids.push(correlacionId)
  }
  return ids
}

export function extraerLoteIdDeCorrelacion(correlacionId: string): string {
  const match = correlacionId.trim().match(LOTE_CORRELACION)
  return match?.[1] ?? ''
}

export function correlacionLote(loteId: string): string {
  return `agrofusion:lote:${loteId}`
}

export function rutaTrazabilidad(correlacionId: string): string {
  return `/app/trazabilidad?correlacionId=${encodeURIComponent(correlacionId.trim())}`
}

export function identidadTrazabilidad(input: IdentidadTrazabilidadInput): string | null {
  const loteId = texto(input.loteId) || (texto(input.entidadTipo) === 'lote' ? texto(input.entidadId) : '')
  if (loteId) return correlacionLote(loteId)

  const correlacionId = texto(input.correlacionId)
  if (correlacionId) return correlacionId

  const origenes = (input.origenesCorrelacionIds ?? []).map((id) => id.trim()).filter(Boolean)
  const unicos = [...new Set(origenes)]
  if (unicos.length === 1) return unicos[0]
  return null
}

function fechaDeCampo(value: unknown): string {
  const trimmed = texto(value)
  if (!trimmed) return ''
  if (esFechaSinHora(trimmed)) return trimmed
  return Number.isNaN(Date.parse(trimmed)) ? '' : trimmed
}

/** Timestamp con hora real; una `YYYY-MM-DD` no cuenta. */
export function timestampConHora(value: unknown): string {
  const trimmed = texto(value)
  if (!trimmed || esFechaSinHora(trimmed)) return ''
  return Number.isNaN(Date.parse(trimmed)) ? '' : trimmed
}

export function fechaTimeline(
  row: Record<string, unknown>,
  payload: Record<string, unknown> | null,
): {
  fechaIso: string
  fechaFuente: FuenteFechaTimeline
  fechaOrdenIso: string
  fechaSinHora: boolean
} {
  const lote = asRecord(payload?.lote)
  const certificacion = asRecord(payload?.certificacion)
  const candidatos: Array<{ fechaIso: string; fechaFuente: FuenteFechaTimeline }> = [
    { fechaIso: fechaDeCampo(payload?.fechaEvento), fechaFuente: 'fechaEvento' },
    { fechaIso: fechaDeCampo(lote?.fechaCreacion), fechaFuente: 'lote.fechaCreacion' },
    { fechaIso: fechaDeCampo(certificacion?.fechaCertificacion), fechaFuente: 'certificacion.fechaCertificacion' },
    { fechaIso: fechaDeCampo(row.fechaActualizacion), fechaFuente: 'fechaActualizacion' },
    { fechaIso: fechaDeCampo(row.fechaCreacion), fechaFuente: 'fechaCreacion' },
  ]
  const presentacion = candidatos.find((item) => item.fechaIso) ?? { fechaIso: '', fechaFuente: '' as FuenteFechaTimeline }
  const fechaOrdenIso =
    timestampConHora(presentacion.fechaIso) ||
    timestampConHora(row.fechaCreacion) ||
    timestampConHora(row.fechaActualizacion)

  return {
    fechaIso: presentacion.fechaIso,
    fechaFuente: presentacion.fechaFuente,
    fechaOrdenIso,
    fechaSinHora: esFechaSinHora(presentacion.fechaIso),
  }
}

export function parseDatoTimelineEvento(row: unknown): DatoTimelineEvento | null {
  const o = asRecord(row)
  const datoId = texto(o?.datoId)
  if (!datoId) return null

  const payload = extraerPayloadDato(row)
  const entidad = extraerEntidad(payload)
  const loteId = entidad.tipo === 'lote' && entidad.id ? entidad.id : extraerLoteIdPayload(payload)
  const fecha = fechaTimeline(o ?? {}, payload)

  return {
    datoId,
    tipo: texto(o?.tipo),
    correlacionId: texto(payload?.correlacionId),
    origenesCorrelacionIds: extraerCorrelacionIdsOrigenes(payload),
    sistemaOrigen: texto(payload?.sistemaOrigen),
    proceso: texto(payload?.proceso),
    evento: texto(payload?.evento),
    entidadTipo: entidad.tipo,
    entidadId: entidad.id,
    loteId,
    fechaIso: fecha.fechaIso,
    fechaFuente: fecha.fechaFuente,
    fechaOrdenIso: fecha.fechaOrdenIso,
    fechaSinHora: fecha.fechaSinHora,
    hash: texto(payload?.hashRegistro),
    txId: texto(o?.txId) || texto(payload?.txId),
    payload,
  }
}

export function eventoPerteneceACorrelacion(evento: DatoTimelineEvento, correlacionId: string): boolean {
  const target = correlacionId.trim()
  if (!target) return false
  if (evento.correlacionId === target) return true
  if (evento.origenesCorrelacionIds.includes(target)) return true

  const loteId = extraerLoteIdDeCorrelacion(target)
  if (!loteId) return false
  if (evento.entidadTipo === 'lote' && evento.entidadId === loteId) return true
  if (evento.loteId === loteId) return true
  return false
}

function tiempoOrden(fechaOrdenIso: string): number {
  const stamp = timestampConHora(fechaOrdenIso)
  if (!stamp) return Number.POSITIVE_INFINITY
  const parsed = Date.parse(stamp)
  return Number.isNaN(parsed) ? Number.POSITIVE_INFINITY : parsed
}

export function construirTimeline(rows: unknown[], correlacionId: string): DatoTimelineEvento[] {
  return rows
    .map(parseDatoTimelineEvento)
    .filter((evento): evento is DatoTimelineEvento => evento !== null)
    .filter((evento) => eventoPerteneceACorrelacion(evento, correlacionId))
    .sort((a, b) => {
      const byFecha = tiempoOrden(a.fechaOrdenIso) - tiempoOrden(b.fechaOrdenIso)
      if (byFecha !== 0) return byFecha
      return a.datoId.localeCompare(b.datoId)
    })
}

const ETIQUETAS_EVENTO: Record<string, string> = {
  lote_creado: 'Lote creado',
  lote_actualizado: 'Lote actualizado',
  siembra_registrada: 'Siembra registrada',
  actividad_campo_completada: 'Actividad de campo completada',
  cosecha_registrada: 'Cosecha registrada',
  cosecha_almacenada: 'Ingreso a almacén',
  envio_planta_iniciado: 'Envío a planta',
  recepcion_planta_confirmada: 'Recepción en planta',
  certificacion_lote: 'Certificación',
}

export function etiquetaEvento(evento: string): string {
  const key = evento.trim()
  if (!key) return 'Evento'
  if (ETIQUETAS_EVENTO[key]) return ETIQUETAS_EVENTO[key]
  return key.replaceAll('_', ' ').replace(/^\w/, (letra) => letra.toUpperCase())
}

function valorCambio(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—'
  if (typeof value === 'object') {
    try {
      return JSON.stringify(value)
    } catch {
      return String(value)
    }
  }
  return String(value)
}

export function resumenEvento(evento: DatoTimelineEvento): string {
  if (evento.evento === 'lote_actualizado') {
    const cambios = asRecord(evento.payload?.cambios)
    const nombre = asRecord(cambios?.nombre)
    if (nombre) {
      return `${valorCambio(nombre.anterior)} → ${valorCambio(nombre.actual)}`
    }
    const campos = Array.isArray(evento.payload?.camposModificados)
      ? (evento.payload?.camposModificados as unknown[]).map((campo) => String(campo))
      : cambios
        ? Object.keys(cambios)
        : []
    if (campos.length === 1 && cambios) {
      const unico = asRecord(cambios[campos[0] ?? ''])
      if (unico) return `${campos[0]}: ${valorCambio(unico.anterior)} → ${valorCambio(unico.actual)}`
    }
    if (campos.length > 0) return campos.join(', ')
    return etiquetaEvento(evento.evento)
  }

  if (evento.evento === 'certificacion_lote') {
    const resultado = texto(asRecord(evento.payload?.certificacion)?.resultado)
    if (/certificado/i.test(resultado)) return 'Certificación aprobada'
    if (resultado) return resultado
  }

  return etiquetaEvento(evento.evento)
}

export function estadoEvento(evento: DatoTimelineEvento): string {
  const resultado = texto(asRecord(evento.payload?.certificacion)?.resultado)
  if (resultado) return resultado
  const envio = asRecord(evento.payload?.envio)
  const estadoEnvio = texto(envio?.estado)
  if (estadoEnvio) return estadoEnvio
  return evento.evento || evento.tipo || '—'
}

export function identidadesDetectadas(rows: unknown[]): string[] {
  const ids = new Set<string>()
  for (const row of rows) {
    const evento = parseDatoTimelineEvento(row)
    if (!evento) continue
    const identidad = identidadTrazabilidad(evento)
    if (identidad) ids.add(identidad)
  }
  return [...ids].sort((a, b) => a.localeCompare(b, 'es', { sensitivity: 'base' }))
}
