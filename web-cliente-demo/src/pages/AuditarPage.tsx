import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import { IconGitBranch, IconHistory, IconRefresh, IconShield } from '@tabler/icons-react'
import { useSettings } from '../context/SettingsContext'
import { describeApiError } from '../lib/apiErrorMessage'
import {
  agruparDatosRegistrados,
  rutaAuditoriaProceso,
  tituloGrupo,
  type DatoInventarioEntrada,
  type DatoInventarioGrupo,
} from '../lib/datoGrupos'
import { parseDatoDatos } from '../lib/datoApiAdapter'
import { etiquetaEvento, resumenEvento, rutaTrazabilidad } from '../lib/datoTimeline'
import { formatFechaTimeline, formatShortDate } from '../lib/format'
import {
  eventosAuditoriaProceso,
  resolverClaveAuditoria,
  rutaHistorialDato,
  type EventoAuditoria,
} from '../lib/auditoriaProceso'
import { fetchHistorialDato, listarDatosApi } from '../services/apiDatos'
import { historialConPayloads, type HistorialFilaVista } from '../lib/historialDato'
import type { ClienteApi } from '../types/api'
import type { AuditarLocationState } from './auditarNav'

export type { AuditarLocationState }

const PAGE_SIZE = 25

function tituloProceso(
  correlacionId: string,
  procesos: DatoInventarioEntrada[],
  timeline: EventoAuditoria[],
): string {
  const entrada = procesos.find((item) => {
    if (item.kind === 'grupo') return item.correlacionId === correlacionId
    return (item.evento.correlacionId ?? '').trim() === correlacionId
  })
  if (entrada?.kind === 'grupo') return entrada.titulo
  if (entrada?.kind === 'individual') return tituloGrupo([entrada.evento], correlacionId)
  const ultimo = timeline[timeline.length - 1]
  const nombre =
    ultimo?.payload && typeof ultimo.payload === 'object'
      ? String((ultimo.payload as { lote?: { nombre?: string } }).lote?.nombre ?? '')
      : ''
  return nombre ? `${correlacionId} · ${nombre}` : correlacionId
}

export default function AuditarPage() {
  const location = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()
  const { mode, apiKey } = useSettings()
  const puedeConsultarApi = mode === 'api' && apiKey.trim().length > 0
  const correlacionId = (searchParams.get('correlacionId') ?? '').trim()
  const [consulta, setConsulta] = useState(correlacionId)
  const [rawDatos, setRawDatos] = useState<unknown[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pagina, setPagina] = useState(1)
  const [evidenciaId, setEvidenciaId] = useState<string | null>(null)
  const [evidenciaFilas, setEvidenciaFilas] = useState<HistorialFilaVista[]>([])
  const [evidenciaLoading, setEvidenciaLoading] = useState(false)
  const [evidenciaError, setEvidenciaError] = useState<string | null>(null)
  const navegacionProcesada = useRef<string | null>(null)

  const load = useCallback(async () => {
    if (!puedeConsultarApi) {
      setError('En modo API hace falta una sesión o X-API-Key en Credenciales.')
      setRawDatos([])
      return
    }
    setLoading(true)
    setError(null)
    try {
      const res = await listarDatosApi()
      setRawDatos(Array.isArray(res.datos) ? res.datos : [])
    } catch (e) {
      setError(describeApiError(e))
      setRawDatos([])
    } finally {
      setLoading(false)
    }
  }, [puedeConsultarApi])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    setConsulta(correlacionId)
    setEvidenciaId(null)
    setEvidenciaFilas([])
    setEvidenciaError(null)
  }, [correlacionId])

  useEffect(() => {
    const st = location.state as AuditarLocationState | null
    if (!st || rawDatos.length === 0) return
    const id = st.recursoId?.trim() ?? ''
    const clave = `${location.key}:${id}`
    if (!id || navegacionProcesada.current === clave) return
    navegacionProcesada.current = clave
    const resuelta = resolverClaveAuditoria(id, rawDatos)
    if (resuelta) setSearchParams({ correlacionId: resuelta })
  }, [location.key, location.state, rawDatos, setSearchParams])

  const filas = useMemo(
    () => rawDatos.map((row) => parseDatoDatos(row)).filter((row): row is ClienteApi => row !== null),
    [rawDatos],
  )
  const procesos = useMemo(() => agruparDatosRegistrados(filas), [filas])
  const timeline = useMemo(
    () => (correlacionId ? eventosAuditoriaProceso(rawDatos, correlacionId) : []),
    [rawDatos, correlacionId],
  )
  const titulo = useMemo(
    () => (correlacionId ? tituloProceso(correlacionId, procesos, timeline) : ''),
    [correlacionId, procesos, timeline],
  )

  const totalPaginas = Math.max(1, Math.ceil(procesos.length / PAGE_SIZE))
  const paginaActual = Math.min(pagina, totalPaginas)
  const procesosPagina = useMemo(() => {
    const start = (paginaActual - 1) * PAGE_SIZE
    return procesos.slice(start, start + PAGE_SIZE)
  }, [procesos, paginaActual])

  function abrir(event: FormEvent) {
    event.preventDefault()
    const id = resolverClaveAuditoria(consulta, rawDatos)
    if (!id) return
    setSearchParams({ correlacionId: id })
  }

  async function toggleEvidencia(datoId: string) {
    if (evidenciaId === datoId) {
      setEvidenciaId(null)
      setEvidenciaFilas([])
      setEvidenciaError(null)
      return
    }
    setEvidenciaId(datoId)
    setEvidenciaFilas([])
    setEvidenciaError(null)
    setEvidenciaLoading(true)
    try {
      const r = await fetchHistorialDato(datoId)
      const { filas: hist } = historialConPayloads(r.datos)
      setEvidenciaFilas(hist)
    } catch (e) {
      setEvidenciaError(describeApiError(e))
    } finally {
      setEvidenciaLoading(false)
    }
  }

  return (
    <div className="consola-auditoria">
      <p className="consola-inventario-lead">
        Auditoría técnica del proceso por correlación. Cada evidencia conserva su <code>datoId</code>; el
        historial on-chain de una clave sigue en Historial del registro.
      </p>

      {!puedeConsultarApi ? (
        <div className="consola-alert consola-alert--error" role="alert">
          {mode !== 'api'
            ? 'Pasá a modo «Red / API» en Credenciales para consultar el middleware.'
            : 'No hay credencial de API. Revisá Credenciales.'}{' '}
          <Link to="/app/credenciales" className="consola-link">
            Abrir Credenciales
          </Link>
        </div>
      ) : null}

      {error ? (
        <div className="consola-alert consola-alert--error" role="alert">
          {error}{' '}
          <button type="button" className="consola-link consola-link-btn" onClick={() => void load()}>
            Reintentar
          </button>
        </div>
      ) : null}

      <section className="consola-panel">
        <div className="consola-panel-head">
          <div>
            <h2 className="consola-panel-title">Proceso a auditar</h2>
            <p className="consola-panel-subtitle">
              {correlacionId || 'Selecciona una correlación o un datoId para resolver el proceso'}
            </p>
          </div>
          <button
            type="button"
            className="consola-refresh-btn"
            title="Actualizar registros"
            aria-label="Actualizar registros"
            disabled={loading || !puedeConsultarApi}
            onClick={() => void load()}
          >
            <IconRefresh size={18} stroke={1.75} className={loading ? 'animate-spin' : undefined} />
          </button>
        </div>
        <form className="consola-timeline-form" onSubmit={abrir}>
          <label className="consola-field consola-timeline-field">
            <span className="consola-field-label">correlacionId o datoId</span>
            <input
              className="consola-input"
              value={consulta}
              onChange={(e) => setConsulta(e.target.value)}
              placeholder="agrofusion:lote:33"
              autoComplete="off"
            />
          </label>
          <button type="submit" className="consola-btn consola-btn--primary" disabled={!puedeConsultarApi}>
            Auditar proceso
          </button>
        </form>
      </section>

      {correlacionId ? (
        <section className="consola-panel">
          <div className="consola-panel-head consola-auditoria-head">
            <div>
              <h2 className="consola-panel-title">{titulo || correlacionId}</h2>
              <p className="consola-panel-subtitle font-mono">{correlacionId}</p>
              <p className="consola-panel-subtitle">
                {loading
                  ? 'Cargando evidencias…'
                  : `${timeline.length} evento(s) de proceso · incluye evidencias relacionadas por origenes`}
              </p>
            </div>
            <div className="consola-auditoria-head-acciones">
              <Link to={rutaTrazabilidad(correlacionId)} className="consola-btn consola-btn--secondary consola-btn--sm">
                <IconGitBranch size={14} stroke={1.75} aria-hidden />
                Ver trazabilidad
              </Link>
              <Link to="/app/datos-registrados" className="consola-btn consola-btn--secondary consola-btn--sm">
                Datos registrados
              </Link>
            </div>
          </div>

          {loading ? (
            <p className="consola-empty">Cargando línea de auditoría…</p>
          ) : timeline.length === 0 ? (
            <p className="consola-empty">No hay evidencias asociadas a esta correlación.</p>
          ) : (
            <div className="consola-table-wrap consola-inventario-table-scroll">
              <table className="consola-table consola-auditoria-table">
                <thead>
                  <tr>
                    <th>Fecha</th>
                    <th>Evento</th>
                    <th>Resumen</th>
                    <th>datoId</th>
                    <th>hash</th>
                    <th>Rev.</th>
                    <th>Acción</th>
                  </tr>
                </thead>
                <tbody>
                  {timeline.map((evento) => {
                    const abierta = evidenciaId === evento.datoId
                    return (
                      <EventoAuditoriaFilas
                        key={evento.datoId}
                        evento={evento}
                        abierta={abierta}
                        loading={abierta && evidenciaLoading}
                        error={abierta ? evidenciaError : null}
                        historial={abierta ? evidenciaFilas : []}
                        onToggle={() => void toggleEvidencia(evento.datoId)}
                      />
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : (
        <section className="consola-panel">
          <div className="consola-panel-head">
            <div>
              <h2 className="consola-panel-title">Procesos en el inventario</h2>
              <p className="consola-panel-subtitle">
                {loading ? 'Cargando…' : `${procesos.length} proceso(s) · ${filas.length} evidencia(s)`}
              </p>
            </div>
          </div>
          {loading ? (
            <p className="consola-empty">Cargando procesos…</p>
          ) : procesos.length === 0 ? (
            <p className="consola-empty">No hay registros para auditar.</p>
          ) : (
            <>
              <div className="consola-table-wrap consola-inventario-table-scroll">
                <table className="consola-table consola-auditoria-table">
                  <thead>
                    <tr>
                      <th>Proceso</th>
                      <th>Correlación</th>
                      <th>Evidencias</th>
                      <th>Última actividad</th>
                      <th>Acción</th>
                    </tr>
                  </thead>
                  <tbody>
                    {procesosPagina.map((entrada) =>
                      entrada.kind === 'grupo' ? (
                        <ProcesoFila key={entrada.correlacionId} grupo={entrada} />
                      ) : (
                        <tr key={entrada.evento.clienteId}>
                          <td>{entrada.evento.nombre || entrada.evento.clienteId}</td>
                          <td className="font-mono text-xs">{entrada.evento.correlacionId || '—'}</td>
                          <td>1</td>
                          <td>{entrada.evento.fechaAlta ? formatShortDate(entrada.evento.fechaAlta) : '—'}</td>
                          <td>
                            <div className="consola-inventario-acciones">
                              {entrada.evento.correlacionId ? (
                                <Link
                                  to={rutaAuditoriaProceso(entrada.evento.correlacionId)}
                                  className="consola-btn consola-btn--primary consola-btn--sm"
                                >
                                  <IconShield size={14} stroke={1.75} aria-hidden />
                                  Auditar
                                </Link>
                              ) : (
                                <Link
                                  to={rutaHistorialDato(entrada.evento.clienteId)}
                                  className="consola-btn consola-btn--secondary consola-btn--sm"
                                >
                                  Historial del registro
                                </Link>
                              )}
                            </div>
                          </td>
                        </tr>
                      ),
                    )}
                  </tbody>
                </table>
              </div>
              {totalPaginas > 1 ? (
                <div className="consola-inventario-pagination">
                  <button
                    type="button"
                    className="consola-btn consola-btn--secondary consola-btn--sm"
                    disabled={paginaActual <= 1}
                    onClick={() => setPagina((p) => Math.max(1, p - 1))}
                  >
                    Anterior
                  </button>
                  <span className="consola-inventario-pagination-meta">
                    Página {paginaActual} de {totalPaginas}
                  </span>
                  <button
                    type="button"
                    className="consola-btn consola-btn--secondary consola-btn--sm"
                    disabled={paginaActual >= totalPaginas}
                    onClick={() => setPagina((p) => Math.min(totalPaginas, p + 1))}
                  >
                    Siguiente
                  </button>
                </div>
              ) : null}
            </>
          )}
        </section>
      )}
    </div>
  )
}

function ProcesoFila({ grupo }: { grupo: DatoInventarioGrupo }) {
  return (
    <tr>
      <td>{grupo.titulo}</td>
      <td className="font-mono text-xs">{grupo.correlacionId}</td>
      <td>{grupo.cantidad}</td>
      <td>
        {grupo.ultimoEvento}
        {grupo.ultimaFecha ? ` · ${formatShortDate(grupo.ultimaFecha)}` : ''}
      </td>
      <td>
        <div className="consola-inventario-acciones">
          <Link to={rutaAuditoriaProceso(grupo.correlacionId)} className="consola-btn consola-btn--primary consola-btn--sm">
            <IconShield size={14} stroke={1.75} aria-hidden />
            Auditar
          </Link>
          <Link
            to={rutaTrazabilidad(grupo.correlacionId)}
            className="consola-btn consola-btn--secondary consola-btn--sm"
          >
            Ver trazabilidad
          </Link>
        </div>
      </td>
    </tr>
  )
}

function EventoAuditoriaFilas({
  evento,
  abierta,
  loading,
  error,
  historial,
  onToggle,
}: {
  evento: EventoAuditoria
  abierta: boolean
  loading: boolean
  error: string | null
  historial: HistorialFilaVista[]
  onToggle: () => void
}) {
  return (
    <>
      <tr>
        <td className="whitespace-nowrap">
          {evento.fechaIso ? formatFechaTimeline(evento.fechaIso) : '—'}
        </td>
        <td>{etiquetaEvento(evento.evento)}</td>
        <td>{resumenEvento(evento)}</td>
        <td className="consola-inventario-id" title={evento.datoId}>
          {evento.datoId}
        </td>
        <td className="font-mono text-xs" title={evento.hash || undefined}>
          {evento.hash ? `${evento.hash.slice(0, 12)}…` : '—'}
        </td>
        <td>{evento.revision ?? '—'}</td>
        <td>
          <div className="consola-inventario-acciones">
            <Link
              to={rutaHistorialDato(evento.datoId)}
              className="consola-btn consola-btn--secondary consola-btn--sm"
            >
              <IconHistory size={14} stroke={1.75} aria-hidden />
              Historial del registro
            </Link>
            <button type="button" className="consola-btn consola-btn--primary consola-btn--sm" onClick={onToggle}>
              {abierta ? 'Ocultar evidencia' : 'Ver evidencia'}
            </button>
          </div>
        </td>
      </tr>
      {abierta ? (
        <tr className="consola-inventario-eventos-row">
          <td colSpan={7}>
            {loading ? (
              <p className="consola-empty">Consultando GetHistoryForKey…</p>
            ) : error ? (
              <p className="consola-empty">{error}</p>
            ) : historial.length === 0 ? (
              <p className="consola-empty">Sin revisiones on-chain para esta clave.</p>
            ) : (
              <table className="consola-table consola-inventario-eventos-table">
                <thead>
                  <tr>
                    <th>txId</th>
                    <th>Fecha</th>
                    <th>Baja</th>
                  </tr>
                </thead>
                <tbody>
                  {historial.map((fila) => (
                    <tr key={fila.txId}>
                      <td className="font-mono text-xs">{fila.txId}</td>
                      <td>{fila.timestamp ? formatFechaTimeline(fila.timestamp) : '—'}</td>
                      <td>{fila.isDelete ? 'sí' : 'no'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </td>
        </tr>
      ) : null}
    </>
  )
}
