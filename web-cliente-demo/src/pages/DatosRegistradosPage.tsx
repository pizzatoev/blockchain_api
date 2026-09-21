import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { IconChevronDown, IconGitBranch, IconHistory, IconRefresh, IconShield } from '@tabler/icons-react'
import { useAppStore } from '../context/AppStoreContext'
import { clienteLedgerEstadoResumen } from '../lib/clienteLedgerEstado'
import { filtrarDatos, opcionesFiltroDato, type FiltrosDato } from '../lib/datoFiltros'
import {
  agruparDatosRegistrados,
  entradaContieneDatoId,
  rutaAuditoriaProceso,
  rutaTrazabilidadGrupo,
  type DatoInventarioEntrada,
  type DatoInventarioGrupo,
} from '../lib/datoGrupos'
import { etiquetaEvento, identidadTrazabilidad, rutaTrazabilidad } from '../lib/datoTimeline'
import { formatShortDate } from '../lib/format'
import type { ClienteApi } from '../types/api'

const PAGE_SIZE = 25
const FILTROS_VACIOS: FiltrosDato = { busqueda: '', sistemaOrigen: '', proceso: '', evento: '' }

function formatRelativeTime(date: Date | null): string {
  if (!date) return 'sin registrar'
  const diffMs = Date.now() - date.getTime()
  const mins = Math.floor(diffMs / 60000)
  if (mins < 1) return 'hace un momento'
  if (mins === 1) return 'hace 1 min'
  if (mins < 60) return `hace ${mins} min`
  const hours = Math.floor(mins / 60)
  if (hours === 1) return 'hace 1 h'
  return `hace ${hours} h`
}

function resumenTipos(rows: ClienteApi[]): string {
  const tipos = [...new Set(rows.map((r) => r.tipoDocumento).filter(Boolean))].sort()
  if (tipos.length === 0) return '—'
  if (tipos.length <= 3) return tipos.join(', ')
  return `${tipos.slice(0, 3).join(', ')} +${tipos.length - 3}`
}

function etiquetaEstado(c: ClienteApi): { label: string; cls: string } {
  const s = clienteLedgerEstadoResumen(c)
  if (s === 'activo') return { label: c.estado || 'Activo', cls: 'consola-badge consola-badge--ok' }
  if (s === 'baja') return { label: c.estado || 'Dado de baja', cls: 'consola-badge consola-badge--warn' }
  return { label: c.estado || 'Inactivo', cls: 'consola-badge' }
}

function AccionesEvento({ row }: { row: ClienteApi }) {
  const trazabilidad = identidadTrazabilidad(row)
  return (
    <div className="consola-inventario-acciones">
      {trazabilidad ? (
        <Link
          to={rutaTrazabilidad(trazabilidad)}
          className="consola-btn consola-btn--secondary consola-btn--sm consola-inventario-historial-btn"
        >
          <IconGitBranch size={14} stroke={1.75} aria-hidden />
          Ver trazabilidad
        </Link>
      ) : null}
      {row.correlacionId ? (
        <Link
          to={rutaAuditoriaProceso(row.correlacionId)}
          className="consola-btn consola-btn--secondary consola-btn--sm consola-inventario-historial-btn"
        >
          <IconShield size={14} stroke={1.75} aria-hidden />
          Auditar
        </Link>
      ) : null}
      <Link
        to={`/app/historial-dato/${encodeURIComponent(row.clienteId)}`}
        className="consola-btn consola-btn--primary consola-btn--sm consola-inventario-historial-btn"
      >
        <IconHistory size={14} stroke={1.75} aria-hidden />
        Historial del registro
      </Link>
    </div>
  )
}

function FilaEvento({
  row,
  focusId,
  idPrefix = 'dato-row',
}: {
  row: ClienteApi
  focusId?: string
  idPrefix?: string
}) {
  const estado = etiquetaEstado(row)
  return (
    <tr
      key={row.clienteId}
      id={`${idPrefix}-${row.clienteId}`}
      className={focusId === row.clienteId ? 'consola-inventario-row--focus' : undefined}
    >
      <td className="consola-inventario-id" title={row.clienteId}>
        {row.clienteId}
      </td>
      <td className="consola-inventario-nombre" title={row.nombre}>
        {row.nombre || '—'}
      </td>
      <td>{etiquetaEvento(row.evento || row.tipoDocumento || '')}</td>
      <td>
        <span className="consola-inventario-origen">{row.sistemaOrigen || 'Sin identificar'}</span>
        <span className="consola-inventario-correlacion" title={row.correlacionId || undefined}>
          {row.correlacionId || '—'}
        </span>
      </td>
      <td>
        <span className={estado.cls}>{estado.label}</span>
      </td>
      <td className="consola-inventario-fecha">{row.fechaAlta ? formatShortDate(row.fechaAlta) : '—'}</td>
      <td>
        <AccionesEvento row={row} />
      </td>
    </tr>
  )
}

function TarjetaEvento({ row, focusId }: { row: ClienteApi; focusId?: string }) {
  const estado = etiquetaEstado(row)
  return (
    <li
      key={row.clienteId}
      id={`dato-row-mobile-${row.clienteId}`}
      className={`consola-inventario-card${focusId === row.clienteId ? ' consola-inventario-card--focus' : ''}`}
    >
      <div className="consola-inventario-card-head">
        <span className="consola-inventario-id">{row.clienteId}</span>
        <span className={estado.cls}>{estado.label}</span>
      </div>
      <p className="consola-inventario-card-nombre">{row.nombre || '—'}</p>
      <dl className="consola-inventario-card-meta">
        <div>
          <dt>Tipo</dt>
          <dd>{etiquetaEvento(row.evento || row.tipoDocumento || '')}</dd>
        </div>
        <div>
          <dt>Origen</dt>
          <dd>{row.sistemaOrigen || 'Sin identificar'}</dd>
        </div>
        <div>
          <dt>Correlación</dt>
          <dd>{row.correlacionId || '—'}</dd>
        </div>
        <div>
          <dt>Última actualización</dt>
          <dd>{row.fechaAlta ? formatShortDate(row.fechaAlta) : '—'}</dd>
        </div>
      </dl>
      <AccionesEvento row={row} />
    </li>
  )
}

function AccionesGrupo({
  grupo,
  abierto,
  onToggle,
}: {
  grupo: DatoInventarioGrupo
  abierto: boolean
  onToggle: () => void
}) {
  return (
    <div className="consola-inventario-acciones">
      <Link
        to={rutaTrazabilidadGrupo(grupo)}
        className="consola-btn consola-btn--secondary consola-btn--sm consola-inventario-historial-btn"
      >
        <IconGitBranch size={14} stroke={1.75} aria-hidden />
        Ver trazabilidad
      </Link>
      <Link
        to={rutaAuditoriaProceso(grupo.correlacionId)}
        className="consola-btn consola-btn--secondary consola-btn--sm consola-inventario-historial-btn"
      >
        <IconShield size={14} stroke={1.75} aria-hidden />
        Auditar
      </Link>
      <button
        type="button"
        className="consola-btn consola-btn--primary consola-btn--sm consola-inventario-historial-btn"
        aria-expanded={abierto}
        onClick={onToggle}
      >
        <IconChevronDown
          size={14}
          stroke={1.75}
          aria-hidden
          className={abierto ? 'consola-inventario-chevron consola-inventario-chevron--open' : 'consola-inventario-chevron'}
        />
        {abierto ? 'Ocultar eventos' : 'Ver eventos'}
      </button>
    </div>
  )
}

export default function DatosRegistradosPage() {
  const location = useLocation()
  const focusId = useMemo(() => {
    const st = location.state as { focusId?: string } | null | undefined
    return typeof st?.focusId === 'string' && st.focusId.trim() ? st.focusId.trim() : undefined
  }, [location.state])

  const {
    datosLedger,
    datosLedgerLoading,
    datosLedgerError,
    datosLedgerAccessDenied,
    refreshDatosLedger,
  } = useAppStore()

  const [busqueda, setBusqueda] = useState('')
  const [sistemaOrigen, setSistemaOrigen] = useState('')
  const [proceso, setProceso] = useState('')
  const [evento, setEvento] = useState('')
  const [filtrosAplicados, setFiltrosAplicados] = useState<FiltrosDato>(FILTROS_VACIOS)
  const [ultimaActualizacion, setUltimaActualizacion] = useState<Date | null>(null)
  const [pagina, setPagina] = useState(1)
  const [gruposAbiertos, setGruposAbiertos] = useState<Record<string, boolean>>({})

  const load = useCallback(async () => {
    await refreshDatosLedger()
    setUltimaActualizacion(new Date())
  }, [refreshDatosLedger])

  useEffect(() => {
    void load()
  }, [load])

  const tiposUnicos = useMemo(
    () => [...new Set(datosLedger.map((r) => r.tipoDocumento).filter(Boolean))].sort(),
    [datosLedger],
  )

  const sistemasOrigen = useMemo(() => opcionesFiltroDato(datosLedger, 'sistemaOrigen'), [datosLedger])
  const procesos = useMemo(() => opcionesFiltroDato(datosLedger, 'proceso'), [datosLedger])
  const eventos = useMemo(() => opcionesFiltroDato(datosLedger, 'evento'), [datosLedger])
  const procesosTotales = useMemo(() => agruparDatosRegistrados(datosLedger).length, [datosLedger])

  const filasFiltradas = useMemo(() => filtrarDatos(datosLedger, filtrosAplicados), [datosLedger, filtrosAplicados])
  const entradas = useMemo(() => agruparDatosRegistrados(filasFiltradas), [filasFiltradas])

  const totalPaginas = Math.max(1, Math.ceil(entradas.length / PAGE_SIZE))
  const paginaActual = Math.min(pagina, totalPaginas)

  const entradasPagina = useMemo(() => {
    const start = (paginaActual - 1) * PAGE_SIZE
    return entradas.slice(start, start + PAGE_SIZE)
  }, [entradas, paginaActual])

  useEffect(() => {
    setPagina(1)
  }, [filtrosAplicados])

  useEffect(() => {
    if (!focusId) return
    const entrada = entradas.find((item) => entradaContieneDatoId(item, focusId))
    if (entrada?.kind === 'grupo') {
      setGruposAbiertos((prev) => ({ ...prev, [entrada.correlacionId]: true }))
    }
  }, [focusId, entradas])

  useEffect(() => {
    if (!focusId || datosLedgerLoading) return
    const el = document.getElementById(`dato-row-${focusId}`)
    if (el) requestAnimationFrame(() => el.scrollIntoView({ block: 'center', behavior: 'smooth' }))
  }, [focusId, datosLedgerLoading, gruposAbiertos, entradasPagina])

  function aplicarFiltros() {
    setFiltrosAplicados({ busqueda, sistemaOrigen, proceso, evento })
  }

  function limpiarFiltros() {
    setBusqueda('')
    setSistemaOrigen('')
    setProceso('')
    setEvento('')
    setFiltrosAplicados(FILTROS_VACIOS)
  }

  function toggleGrupo(correlacionId: string) {
    setGruposAbiertos((prev) => ({ ...prev, [correlacionId]: !prev[correlacionId] }))
  }

  function grupoAbierto(entrada: DatoInventarioEntrada): boolean {
    return entrada.kind === 'grupo' && Boolean(gruposAbiertos[entrada.correlacionId])
  }

  return (
    <div className="consola-inventario">
      <p className="consola-inventario-lead">
        Los procesos se agrupan por correlación. Cada evidencia individual conserva su historial de
        registro; la trazabilidad muestra el proceso completo.
      </p>

      {datosLedgerAccessDenied ? (
        <div className="consola-alert consola-alert--error" role="alert">
          {datosLedgerError ?? 'No se pudo acceder al inventario.'}{' '}
          <Link to="/app/credenciales" className="consola-link">
            Revisar credenciales
          </Link>
        </div>
      ) : datosLedgerError ? (
        <div className="consola-alert consola-alert--error" role="alert">
          {datosLedgerError}{' '}
          <button type="button" className="consola-link consola-link-btn" onClick={() => void load()}>
            Reintentar
          </button>
        </div>
      ) : null}

      <div className="consola-inventario-summary">
        <div className="consola-inventario-stat">
          <span className="consola-inventario-stat-label">Procesos</span>
          <span className="consola-inventario-stat-value">{datosLedgerLoading ? '…' : procesosTotales}</span>
        </div>
        <div className="consola-inventario-stat">
          <span className="consola-inventario-stat-label">Evidencias</span>
          <span className="consola-inventario-stat-value">{datosLedgerLoading ? '…' : datosLedger.length}</span>
        </div>
        <div className="consola-inventario-stat">
          <span className="consola-inventario-stat-label">Tipos detectados</span>
          <span className="consola-inventario-stat-value" title={tiposUnicos.join(', ') || undefined}>
            {datosLedgerLoading ? '…' : resumenTipos(datosLedger)}
          </span>
        </div>
      </div>

      <section className="consola-panel consola-inventario-panel">
        <div className="consola-panel-head consola-inventario-head">
          <div>
            <h2 className="consola-panel-title">Inventario en red</h2>
            <p className="consola-panel-subtitle">
              {datosLedgerLoading
                ? 'Cargando registros…'
                : `${entradas.length} proceso(s) · ${filasFiltradas.length} evidencia(s)`}
            </p>
          </div>
          <span className="consola-inventario-updated">
            Última actualización: {formatRelativeTime(ultimaActualizacion)}
          </span>
        </div>

        <div className="consola-panel-body consola-inventario-filters">
          <label className="consola-field consola-inventario-filter-field">
            <span className="consola-field-label">Búsqueda</span>
            <input
              type="search"
              className="consola-input"
              placeholder="Buscar por ID, nombre o resumen"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') aplicarFiltros()
              }}
            />
          </label>
          <label className="consola-field consola-inventario-filter-field">
            <span className="consola-field-label">Sistema de origen</span>
            <select className="consola-input" value={sistemaOrigen} onChange={(e) => setSistemaOrigen(e.target.value)}>
              <option value="">Todos</option>
              {sistemasOrigen.map((opcion) => (
                <option key={opcion} value={opcion}>{opcion}</option>
              ))}
            </select>
          </label>
          <label className="consola-field consola-inventario-filter-field">
            <span className="consola-field-label">Proceso</span>
            <select className="consola-input" value={proceso} onChange={(e) => setProceso(e.target.value)}>
              <option value="">Todos</option>
              {procesos.map((opcion) => (
                <option key={opcion} value={opcion}>{opcion}</option>
              ))}
            </select>
          </label>
          <label className="consola-field consola-inventario-filter-field">
            <span className="consola-field-label">Evento</span>
            <select className="consola-input" value={evento} onChange={(e) => setEvento(e.target.value)}>
              <option value="">Todos</option>
              {eventos.map((opcion) => (
                <option key={opcion} value={opcion}>{opcion}</option>
              ))}
            </select>
          </label>
          <div className="consola-inventario-filter-actions">
            <button type="button" className="consola-btn consola-btn--primary" onClick={aplicarFiltros}>
              Buscar
            </button>
            <button type="button" className="consola-btn consola-btn--secondary" onClick={limpiarFiltros}>
              Limpiar
            </button>
            <button
              type="button"
              className="consola-refresh-btn"
              title="Actualizar registros"
              aria-label="Actualizar registros"
              disabled={datosLedgerLoading}
              onClick={() => void load()}
            >
              <IconRefresh size={18} stroke={1.75} className={datosLedgerLoading ? 'animate-spin' : undefined} />
            </button>
          </div>
        </div>

        <div className="consola-inventario-table-area">
          {datosLedgerLoading ? (
            <div className="consola-inventario-loading" aria-busy="true">
              <div className="consola-inventario-skeleton" />
              <div className="consola-inventario-skeleton consola-inventario-skeleton--short" />
              <div className="consola-inventario-skeleton" />
            </div>
          ) : datosLedgerAccessDenied ? (
            <p className="consola-empty">Listado no disponible. Revise credenciales y vuelva a actualizar.</p>
          ) : datosLedger.length === 0 && !datosLedgerError ? (
            <p className="consola-empty">No hay registros disponibles en la red.</p>
          ) : entradas.length === 0 ? (
            <p className="consola-empty">No se encontraron registros con esos filtros.</p>
          ) : (
            <>
              <div className="consola-table-wrap consola-inventario-table-scroll consola-inventario-table-desktop">
                <table className="consola-table consola-inventario-table">
                  <thead>
                    <tr>
                      <th>Proceso / ID</th>
                      <th>Nombre / resumen</th>
                      <th>Tipo</th>
                      <th>Origen / correlación</th>
                      <th>Estado</th>
                      <th>Última actividad</th>
                      <th>Acción</th>
                    </tr>
                  </thead>
                  <tbody>
                    {entradasPagina.map((entrada) => {
                      if (entrada.kind === 'individual') {
                        return <FilaEvento key={entrada.evento.clienteId} row={entrada.evento} focusId={focusId} />
                      }

                      const abierto = grupoAbierto(entrada)
                      const enfocado = Boolean(focusId && entradaContieneDatoId(entrada, focusId))
                      return (
                        <GrupoFilas
                          key={entrada.correlacionId}
                          grupo={entrada}
                          abierto={abierto}
                          enfocado={enfocado}
                          focusId={focusId}
                          onToggle={() => toggleGrupo(entrada.correlacionId)}
                        />
                      )
                    })}
                  </tbody>
                </table>
              </div>

              <ul className="consola-inventario-cards consola-inventario-table-mobile">
                {entradasPagina.map((entrada) => {
                  if (entrada.kind === 'individual') {
                    return <TarjetaEvento key={entrada.evento.clienteId} row={entrada.evento} focusId={focusId} />
                  }

                  const abierto = grupoAbierto(entrada)
                  const enfocado = Boolean(focusId && entradaContieneDatoId(entrada, focusId))
                  return (
                    <li
                      key={entrada.correlacionId}
                      className={`consola-inventario-card consola-inventario-card--grupo${enfocado ? ' consola-inventario-card--focus' : ''}`}
                    >
                      <div className="consola-inventario-card-head">
                        <span className="consola-inventario-id" title={entrada.correlacionId}>
                          {entrada.correlacionId}
                        </span>
                        <span className="consola-badge consola-badge--ok">{entrada.cantidad} eventos</span>
                      </div>
                      <p className="consola-inventario-card-nombre">{entrada.titulo}</p>
                      <dl className="consola-inventario-card-meta">
                        <div>
                          <dt>Origen</dt>
                          <dd>{entrada.sistemaOrigen || 'Sin identificar'}</dd>
                        </div>
                        <div>
                          <dt>Última actividad</dt>
                          <dd>
                            {entrada.ultimoEvento}
                            {entrada.ultimaFecha ? ` · ${formatShortDate(entrada.ultimaFecha)}` : ''}
                          </dd>
                        </div>
                      </dl>
                      <AccionesGrupo
                        grupo={entrada}
                        abierto={abierto}
                        onToggle={() => toggleGrupo(entrada.correlacionId)}
                      />
                      {abierto ? (
                        <ul className="consola-inventario-eventos-lista">
                          {entrada.eventos.map((row) => (
                            <TarjetaEvento key={row.clienteId} row={row} focusId={focusId} />
                          ))}
                        </ul>
                      ) : null}
                    </li>
                  )
                })}
              </ul>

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
        </div>
      </section>
    </div>
  )
}

function GrupoFilas({
  grupo,
  abierto,
  enfocado,
  focusId,
  onToggle,
}: {
  grupo: DatoInventarioGrupo
  abierto: boolean
  enfocado: boolean
  focusId?: string
  onToggle: () => void
}) {
  return (
    <>
      <tr className={enfocado ? 'consola-inventario-row--focus' : undefined}>
        <td className="consola-inventario-id" title={grupo.correlacionId}>
          {grupo.correlacionId}
        </td>
        <td className="consola-inventario-nombre" title={grupo.titulo}>
          {grupo.titulo}
        </td>
        <td>
          <span className="consola-inventario-tipo-proceso">Proceso</span>
          <span className="consola-inventario-correlacion">{grupo.cantidad} evidencias</span>
        </td>
        <td>
          <span className="consola-inventario-origen">{grupo.sistemaOrigen || 'Sin identificar'}</span>
          <span className="consola-inventario-correlacion" title={grupo.correlacionId}>
            {grupo.correlacionId}
          </span>
        </td>
        <td>
          <span className="consola-badge consola-badge--ok">{grupo.ultimoEvento}</span>
        </td>
        <td className="consola-inventario-fecha">
          {grupo.ultimaFecha ? formatShortDate(grupo.ultimaFecha) : '—'}
        </td>
        <td>
          <AccionesGrupo grupo={grupo} abierto={abierto} onToggle={onToggle} />
        </td>
      </tr>
      {abierto ? (
        <tr className="consola-inventario-eventos-row">
          <td colSpan={7}>
            <table className="consola-table consola-inventario-eventos-table">
              <thead>
                <tr>
                  <th>ID del dato</th>
                  <th>Nombre / resumen</th>
                  <th>Evento</th>
                  <th>Origen / correlación</th>
                  <th>Estado</th>
                  <th>Fecha</th>
                  <th>Acción</th>
                </tr>
              </thead>
              <tbody>
                {grupo.eventos.map((row) => (
                  <FilaEvento key={row.clienteId} row={row} focusId={focusId} />
                ))}
              </tbody>
            </table>
          </td>
        </tr>
      ) : null}
    </>
  )
}
