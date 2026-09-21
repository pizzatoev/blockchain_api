import type { ClienteApiCacheRow } from '../types/api'
import {
  extraerCorrelacionIdsOrigenes,
  extraerEntidad,
  extraerLoteIdPayload,
} from './datoTimeline'

/** Normaliza `datos` de `GET /datos/:datoId` a una fila reutilizable en UI. */
export function parseDatoDatos(datos: unknown): ClienteApiCacheRow | null {
  if (!datos || typeof datos !== 'object') return null
  const o = datos as Record<string, unknown>
  const datoId = typeof o.datoId === 'string' ? o.datoId : ''
  if (!datoId.trim()) return null
  const payload = o.payload && typeof o.payload === 'object' ? (o.payload as Record<string, unknown>) : null
  const lote = payload?.lote && typeof payload.lote === 'object' ? (payload.lote as Record<string, unknown>) : null
  const certificacion =
    payload?.certificacion && typeof payload.certificacion === 'object'
      ? (payload.certificacion as Record<string, unknown>)
      : null
  const sistemaOrigen = payload && typeof payload.sistemaOrigen === 'string' ? payload.sistemaOrigen : ''
  const proceso = payload && typeof payload.proceso === 'string' ? payload.proceso : ''
  const entidad = extraerEntidad(payload)
  const loteId = entidad.tipo === 'lote' && entidad.id ? entidad.id : extraerLoteIdPayload(payload)
  const origenesCorrelacionIds = extraerCorrelacionIdsOrigenes(payload)
  const correlacionId =
    (payload && typeof payload.correlacionId === 'string' ? payload.correlacionId : '') ||
    (lote && typeof lote.codigoTrazabilidad === 'string' ? lote.codigoTrazabilidad : '')
  const evento = payload && typeof payload.evento === 'string' ? payload.evento : ''
  const nombre =
    (payload && typeof payload.nombre === 'string' ? payload.nombre : '') ||
    (lote && typeof lote.nombre === 'string' ? lote.nombre : '') ||
    (certificacion && typeof certificacion.codigoCertificado === 'string'
      ? certificacion.codigoCertificado
      : '') ||
    correlacionId ||
    (payload && typeof payload.codigo_trazabilidad === 'string' ? payload.codigo_trazabilidad : '') ||
    datoId
  const fechaAlta =
    (typeof o.fechaActualizacion === 'string' ? o.fechaActualizacion : '') ||
    (typeof o.fechaCreacion === 'string' ? o.fechaCreacion : '') ||
    (payload && typeof payload.fechacreacion === 'string' ? payload.fechacreacion : '') ||
    ''
  const estado =
    (payload && typeof payload.estado === 'string' ? payload.estado : '') ||
    evento ||
    (typeof o.tipo === 'string' ? o.tipo : '') ||
    'ACTIVO'
  const tipo = typeof o.tipo === 'string' ? o.tipo : 'dato'
  const codigo = payload && typeof payload.codigo_trazabilidad === 'string' ? payload.codigo_trazabilidad : ''
  const numeroDocumento = correlacionId || codigo
  const metadatos = [
    `tipo=${tipo}`,
    sistemaOrigen ? `origen=${sistemaOrigen}` : '',
    proceso ? `proceso=${proceso}` : '',
    evento ? `evento=${evento}` : '',
    numeroDocumento ? `correlacion=${numeroDocumento}` : '',
  ].filter(Boolean)
  const notas = payload ? metadatos.join(' · ') : undefined
  return {
    clienteId: datoId,
    nombre,
    tipoDocumento: tipo,
    numeroDocumento,
    fechaAlta,
    estado,
    notas,
    sistemaOrigen,
    proceso,
    correlacionId,
    evento,
    entidadTipo: entidad.tipo || undefined,
    entidadId: entidad.id || undefined,
    loteId: loteId || undefined,
    origenesCorrelacionIds: origenesCorrelacionIds.length > 0 ? origenesCorrelacionIds : undefined,
  }
}
