import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { IconHistory, IconRefresh } from '@tabler/icons-react'
import { describeApiError } from '../lib/apiErrorMessage'
import { formatFechaTimeline } from '../lib/format'
import {
  construirTimeline,
  estadoEvento,
  etiquetaEvento,
  identidadesDetectadas,
  resumenEvento,
  rutaTrazabilidad,
  type DatoTimelineEvento,
} from '../lib/datoTimeline'
import { listarDatosApi } from '../services/apiDatos'

function TxResumen({ txId, hash }: { txId: string; hash: string }) {
  if (txId) {
    return (
      <span className="font-mono text-xs text-ink-secondary" title={txId}>
        {txId.slice(0, 10)}…
      </span>
    )
  }
  if (hash) {
    return (
      <span className="font-mono text-xs text-ink-secondary" title={hash}>
        hash {hash.slice(0, 10)}…
      </span>
    )
  }
  return <span className="text-xs text-muted">sin txId en el listado</span>
}

function TimelineItem({ evento }: { evento: DatoTimelineEvento }) {
  const entidad = [evento.entidadTipo, evento.entidadId].filter(Boolean).join(' · ') || '—'
  const payloadJson = evento.payload ? JSON.stringify(evento.payload, null, 2) : 'Sin payload'

  return (
    <li className="consola-timeline-item">
      <div className="consola-timeline-marker" aria-hidden />
      <article className="consola-timeline-card">
        <header className="consola-timeline-card-head">
          <p className="consola-timeline-event">{etiquetaEvento(evento.evento)}</p>
          <time className="consola-timeline-date" dateTime={evento.fechaIso || undefined}>
            {evento.fechaIso ? formatFechaTimeline(evento.fechaIso) : 'Fecha no disponible'}
          </time>
        </header>
        <p className="consola-timeline-lead">{resumenEvento(evento)}</p>
        <dl className="consola-timeline-meta">
          <div>
            <dt>Entidad</dt>
            <dd>{entidad}</dd>
          </div>
          <div>
            <dt>Estado</dt>
            <dd>{estadoEvento(evento)}</dd>
          </div>
          <div>
            <dt>datoId</dt>
            <dd className="font-mono">{evento.datoId}</dd>
          </div>
          <div>
            <dt>txId / hash</dt>
            <dd>
              <TxResumen txId={evento.txId} hash={evento.hash} />
            </dd>
          </div>
        </dl>
        <div className="consola-timeline-actions">
          <Link
            to={`/app/historial-dato/${encodeURIComponent(evento.datoId)}`}
            className="consola-btn consola-btn--secondary consola-btn--sm"
          >
            <IconHistory size={14} stroke={1.75} aria-hidden />
            Historial del registro
          </Link>
        </div>
        <details className="consola-timeline-details">
          <summary>Detalles técnicos</summary>
          <pre className="consola-timeline-payload">{payloadJson}</pre>
        </details>
      </article>
    </li>
  )
}

export default function TrazabilidadPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const correlacionId = (searchParams.get('correlacionId') ?? '').trim()
  const [consulta, setConsulta] = useState(correlacionId)
  const [rows, setRows] = useState<unknown[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await listarDatosApi()
      setRows(Array.isArray(res.datos) ? res.datos : [])
    } catch (e) {
      setError(describeApiError(e))
      setRows([])
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    setConsulta(correlacionId)
  }, [correlacionId])

  const timeline = useMemo(
    () => (correlacionId ? construirTimeline(rows, correlacionId) : []),
    [rows, correlacionId],
  )
  const detectadas = useMemo(() => identidadesDetectadas(rows), [rows])

  function abrir(event: FormEvent) {
    event.preventDefault()
    const id = consulta.trim()
    if (!id) return
    setSearchParams({ correlacionId: id })
  }

  return (
    <div className="consola-timeline">
      <p className="consola-inventario-lead">
        Agrupa eventos del inventario por correlación de proceso. No reemplaza el historial de una clave
        (`GetHistoryForKey`): muestra la trazabilidad completa de una entidad o flujo.
      </p>

      {error ? (
        <div className="consola-alert consola-alert--error" role="alert">
          {error}{' '}
          <button type="button" className="consola-link consola-link-btn" onClick={() => void load()}>
            Reintentar
          </button>
        </div>
      ) : null}

      <section className="consola-panel consola-timeline-panel">
        <div className="consola-panel-head">
          <div>
            <h2 className="consola-panel-title">Correlación</h2>
            <p className="consola-panel-subtitle">
              {correlacionId ? correlacionId : 'Indica una correlación para construir la línea temporal'}
            </p>
          </div>
          <button
            type="button"
            className="consola-refresh-btn"
            title="Actualizar registros"
            aria-label="Actualizar registros"
            disabled={loading}
            onClick={() => void load()}
          >
            <IconRefresh size={18} stroke={1.75} className={loading ? 'animate-spin' : undefined} />
          </button>
        </div>
        <form className="consola-timeline-form" onSubmit={abrir}>
          <label className="consola-field consola-timeline-field">
            <span className="consola-field-label">correlacionId</span>
            <input
              className="consola-input"
              value={consulta}
              onChange={(e) => setConsulta(e.target.value)}
              placeholder="agrofusion:lote:32"
              autoComplete="off"
            />
          </label>
          <button type="submit" className="consola-btn consola-btn--primary">
            Ver trazabilidad
          </button>
        </form>
        {!correlacionId && detectadas.length > 0 ? (
          <div className="consola-timeline-suggestions">
            <p className="consola-timeline-suggestions-label">Correlaciones detectadas</p>
            <ul>
              {detectadas.slice(0, 12).map((id) => (
                <li key={id}>
                  <Link to={rutaTrazabilidad(id)} className="consola-link">
                    {id}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>

      {correlacionId ? (
        <section className="consola-panel consola-timeline-panel">
          <div className="consola-panel-head">
            <div>
              <h2 className="consola-panel-title">Línea temporal</h2>
              <p className="consola-panel-subtitle">
                {loading ? 'Cargando eventos…' : `${timeline.length} evento(s) · del más antiguo al más reciente`}
              </p>
            </div>
            <Link to="/app/datos-registrados" className="consola-btn consola-btn--secondary consola-btn--sm">
              Datos registrados
            </Link>
          </div>
          {loading ? (
            <p className="consola-empty">Cargando línea temporal…</p>
          ) : timeline.length === 0 ? (
            <p className="consola-empty">
              No hay eventos del inventario asociados a esta correlación. Los registros históricos sin
              identidad de lote inequívoca no se agrupan aquí.
            </p>
          ) : (
            <ol className="consola-timeline-list">
              {timeline.map((evento) => (
                <TimelineItem key={evento.datoId} evento={evento} />
              ))}
            </ol>
          )}
        </section>
      ) : null}
    </div>
  )
}
