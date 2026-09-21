import type { ClienteApi } from '../types/api'
import {
  etiquetaEvento,
  extraerLoteIdDeCorrelacion,
  rutaTrazabilidad,
  timestampConHora,
} from './datoTimeline'

export type DatoInventarioGrupo = {
  kind: 'grupo'
  correlacionId: string
  eventos: ClienteApi[]
  titulo: string
  sistemaOrigen: string
  proceso: string
  entidadTipo: string
  entidadId: string
  nombreActual: string
  ultimoEvento: string
  ultimaFecha: string
  cantidad: number
}

export type DatoInventarioIndividual = {
  kind: 'individual'
  evento: ClienteApi
}

export type DatoInventarioEntrada = DatoInventarioGrupo | DatoInventarioIndividual

export function claveAgrupacion(row: ClienteApi): string | null {
  const correlacionId = row.correlacionId?.trim() ?? ''
  return correlacionId || null
}

function tiempoOrden(fecha: string): number {
  const stamp = timestampConHora(fecha) || fecha.trim()
  if (!stamp) return Number.POSITIVE_INFINITY
  const parsed = Date.parse(stamp)
  return Number.isNaN(parsed) ? Number.POSITIVE_INFINITY : parsed
}

function compararEventos(a: ClienteApi, b: ClienteApi): number {
  const byFecha = tiempoOrden(a.fechaAlta) - tiempoOrden(b.fechaAlta)
  if (byFecha !== 0) return byFecha
  return a.clienteId.localeCompare(b.clienteId)
}

function nombrePresentable(row: ClienteApi): string {
  const nombre = row.nombre?.trim() ?? ''
  if (!nombre || nombre === row.clienteId) return ''
  return nombre
}

function campoMasReciente(eventos: ClienteApi[], leer: (row: ClienteApi) => string): string {
  for (let i = eventos.length - 1; i >= 0; i -= 1) {
    const valor = leer(eventos[i]!).trim()
    if (valor) return valor
  }
  return ''
}

function etiquetaEntidad(tipo: string): string {
  const t = tipo.trim()
  if (!t) return 'Proceso'
  if (t === 'lote') return 'Lote'
  return t.replaceAll('_', ' ').replace(/^\w/, (letra) => letra.toUpperCase())
}

export function tituloGrupo(eventos: ClienteApi[], correlacionId: string): string {
  const nombreActual = nombreActualGrupo(eventos)
  const entidadTipo = campoMasReciente(eventos, (row) => row.entidadTipo ?? '')
  const entidadId = campoMasReciente(eventos, (row) => row.entidadId ?? '')
  const loteId = extraerLoteIdDeCorrelacion(correlacionId) || (entidadTipo === 'lote' ? entidadId : '')

  if (loteId) {
    return nombreActual ? `Lote ${loteId} · ${nombreActual}` : `Lote ${loteId}`
  }
  if (entidadTipo && entidadId) {
    const tipoLabel = etiquetaEntidad(entidadTipo)
    return nombreActual && nombreActual !== correlacionId
      ? `${tipoLabel} ${entidadId} · ${nombreActual}`
      : `${tipoLabel} ${entidadId}`
  }
  return nombreActual && nombreActual !== correlacionId ? nombreActual : correlacionId
}

export function nombreActualGrupo(eventos: ClienteApi[]): string {
  for (let i = eventos.length - 1; i >= 0; i -= 1) {
    const nombre = nombrePresentable(eventos[i]!)
    if (nombre) return nombre
  }
  return ''
}

function armarGrupo(correlacionId: string, eventos: ClienteApi[]): DatoInventarioGrupo {
  const ordenados = [...eventos].sort(compararEventos)
  const ultimo = ordenados[ordenados.length - 1]!
  return {
    kind: 'grupo',
    correlacionId,
    eventos: ordenados,
    titulo: tituloGrupo(ordenados, correlacionId),
    sistemaOrigen: campoMasReciente(ordenados, (row) => row.sistemaOrigen ?? ''),
    proceso: campoMasReciente(ordenados, (row) => row.proceso ?? ''),
    entidadTipo: campoMasReciente(ordenados, (row) => row.entidadTipo ?? ''),
    entidadId: campoMasReciente(ordenados, (row) => row.entidadId ?? ''),
    nombreActual: nombreActualGrupo(ordenados),
    ultimoEvento: etiquetaEvento(ultimo.evento || ultimo.tipoDocumento || ''),
    ultimaFecha: ultimo.fechaAlta,
    cantidad: ordenados.length,
  }
}

function fechaEntrada(entrada: DatoInventarioEntrada): string {
  return entrada.kind === 'grupo' ? entrada.ultimaFecha : entrada.evento.fechaAlta
}

function idEntrada(entrada: DatoInventarioEntrada): string {
  return entrada.kind === 'grupo' ? entrada.correlacionId : entrada.evento.clienteId
}

/**
 * Agrupa evidencias por `correlacionId` cuando hay más de un evento.
 * No usa `origenes`: un envío y un lote con correlaciones distintas no se fusionan.
 * Un registro sin correlación, o un proceso con un solo evento, permanece individual.
 */
export function agruparDatosRegistrados(rows: ClienteApi[]): DatoInventarioEntrada[] {
  const porCorrelacion = new Map<string, ClienteApi[]>()
  const individuales: ClienteApi[] = []

  for (const row of rows) {
    const clave = claveAgrupacion(row)
    if (!clave) {
      individuales.push(row)
      continue
    }
    const grupo = porCorrelacion.get(clave)
    if (grupo) grupo.push(row)
    else porCorrelacion.set(clave, [row])
  }

  const entradas: DatoInventarioEntrada[] = individuales.map((evento) => ({
    kind: 'individual',
    evento,
  }))

  for (const [correlacionId, eventos] of porCorrelacion) {
    if (eventos.length === 1) {
      entradas.push({ kind: 'individual', evento: eventos[0]! })
      continue
    }
    entradas.push(armarGrupo(correlacionId, eventos))
  }

  return entradas.sort((a, b) => {
    const byFecha = tiempoOrden(fechaEntrada(b)) - tiempoOrden(fechaEntrada(a))
    if (byFecha !== 0) return byFecha
    return idEntrada(a).localeCompare(idEntrada(b))
  })
}

export function rutaTrazabilidadGrupo(grupo: DatoInventarioGrupo): string {
  return rutaTrazabilidad(grupo.correlacionId)
}

export function rutaAuditoriaProceso(correlacionId: string): string {
  return `/app/auditoria?correlacionId=${encodeURIComponent(correlacionId.trim())}`
}

export function entradaContieneDatoId(entrada: DatoInventarioEntrada, datoId: string): boolean {
  if (!datoId) return false
  if (entrada.kind === 'individual') return entrada.evento.clienteId === datoId
  return entrada.eventos.some((evento) => evento.clienteId === datoId)
}
