import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { IconCheck, IconCopy, IconRefresh } from '@tabler/icons-react'
import RestaurarRevisionAviso from '../components/RestaurarRevisionAviso'
import { useSettings } from '../context/SettingsContext'
import { describeApiError } from '../lib/apiErrorMessage'
import { formatDemoDateTime } from '../lib/format'
import { fetchHistorialDato, restaurarDatoRevision } from '../services/apiDatos'
import {
  historialConPayloads,
  historialTieneRestaurables,
  revisionEsRestaurable,
  txIdRevisionVigente,
  type HistorialFilaVista,
} from '../lib/historialDato'
import { buildAccionesFromHistorial } from '../lib/lineaTiempoAcciones'
import { parseDatoDatos } from '../lib/datoApiAdapter'
import { identidadTrazabilidad, rutaTrazabilidad } from '../lib/datoTimeline'
import {
  etiquetaBotonRestaurar,
  mensajeConfirmRestaurar,
  puedeProponerRestauracion,
  resolverAvisoRestaurar,
  type AvisoRestaurar,
} from '../lib/restaurarRevisionUi'

function TxIdCell({ txId }: { txId: string }) {
  const [copiado, setCopiado] = useState(false)

  async function copiar() {
    try {
      await navigator.clipboard.writeText(txId)
      setCopiado(true)
      window.setTimeout(() => setCopiado(false), 1600)
    } catch {
      /* sin portapapeles */
    }
  }

  return (
    <div className="consola-txid-cell">
      <span className="font-mono text-xs text-ink-secondary" title={txId}>
        {txId.slice(0, 8)}…
      </span>
      <button
        type="button"
        className="consola-copy-btn"
        title={copiado ? 'Copiado' : 'Copiar txId'}
        aria-label={copiado ? 'TxId copiado' : 'Copiar txId'}
        onClick={() => void copiar()}
      >
        {copiado ? <IconCheck size={14} stroke={1.75} aria-hidden /> : <IconCopy size={14} stroke={1.75} aria-hidden />}
      </button>
    </div>
  )
}

export default function DatoHistorialPage() {
  const { datoId: datoIdParam } = useParams()
  const datoId = decodeURIComponent(datoIdParam ?? '').trim()
  const { role } = useSettings()
  const puedeRestaurar = puedeProponerRestauracion(role)
  const [rows, setRows] = useState<HistorialFilaVista[]>([])
  const [timeline, setTimeline] = useState(buildAccionesFromHistorial([]))
  const [trazabilidadHref, setTrazabilidadHref] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [restoreError, setRestoreError] = useState<string | null>(null)
  const [avisoRestaurar, setAvisoRestaurar] = useState<AvisoRestaurar | null>(null)
  const [restaurandoTxId, setRestaurandoTxId] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!datoId) return
    setLoading(true)
    setError(null)
    try {
      const r = await fetchHistorialDato(datoId)
      const { filas } = historialConPayloads(r.datos)
      setRows(filas)
      setTimeline(buildAccionesFromHistorial(filas))
      const parsed = filas.map((fila) => parseDatoDatos(fila.record)).find((item) => item)
      const identidad = parsed ? identidadTrazabilidad(parsed) : null
      setTrazabilidadHref(identidad ? rutaTrazabilidad(identidad) : null)
    } catch (e) {
      setError(describeApiError(e))
      setRows([])
      setTimeline(buildAccionesFromHistorial([]))
      setTrazabilidadHref(null)
    } finally {
      setLoading(false)
    }
  }, [datoId])

  useEffect(() => {
    void load()
  }, [load])

  const txVigente = useMemo(() => txIdRevisionVigente(rows), [rows])
  const mostrarAcciones = puedeRestaurar && historialTieneRestaurables(rows)
  const colSpan = mostrarAcciones ? 5 : 4

  async function restaurarRevision(txId: string) {
    if (!datoId || !puedeRestaurar) return
    const ok = window.confirm(mensajeConfirmRestaurar(role))
    if (!ok) return

    setRestaurandoTxId(txId)
    setRestoreError(null)
    setAvisoRestaurar(null)
    try {
      const r = await restaurarDatoRevision(datoId, txId)
      const aviso = resolverAvisoRestaurar(r)
      setAvisoRestaurar(aviso)
      if (aviso.tipo === 'confirmado') {
        await load()
      }
    } catch (e) {
      setRestoreError(describeApiError(e))
    } finally {
      setRestaurandoTxId(null)
    }
  }

  if (!datoId) {
    return (
      <div className="p-6 text-sm text-muted">
        datoId no válido.{' '}
        <Link className="text-accent hover:underline" to="/app/datos-registrados">
          Volver al listado
        </Link>
      </div>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex shrink-0 flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-ink">Historial del registro</h1>
          <p className="mt-0.5 font-mono text-xs text-muted">{datoId}</p>
          <p className="mt-1 max-w-xl text-xs text-muted">
            Mutaciones de esta clave exacta en Fabric. Restaurar una revisión anterior no borra el
            historial: registra una transacción nueva.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {trazabilidadHref ? (
            <Link
              to={trazabilidadHref}
              className="inline-flex items-center justify-center rounded-xl border border-line px-4 py-2.5 text-sm text-ink-secondary hover:text-ink"
            >
              Ver trazabilidad
            </Link>
          ) : null}
          <button
            type="button"
            className="consola-refresh-btn"
            title="Actualizar historial"
            aria-label="Actualizar historial"
            disabled={loading}
            onClick={() => void load()}
          >
            <IconRefresh size={18} stroke={1.75} className={loading ? 'animate-spin' : undefined} />
          </button>
          <Link
            to="/app/datos-registrados"
            className="inline-flex items-center justify-center rounded-xl border border-line px-4 py-2.5 text-sm text-muted hover:text-ink-secondary"
          >
            Listado
          </Link>
        </div>
      </div>

      {error ? (
        <div className="consola-alert consola-alert--error shrink-0" role="alert">
          {error}{' '}
          <button type="button" className="consola-link consola-link-btn" onClick={() => void load()}>
            Reintentar
          </button>
        </div>
      ) : null}

      {restoreError ? (
        <div className="consola-alert consola-alert--error shrink-0" role="alert">
          {restoreError}
        </div>
      ) : null}

      {avisoRestaurar ? (
        <RestaurarRevisionAviso
          aviso={avisoRestaurar}
          datoId={datoId}
          onCerrar={() => setAvisoRestaurar(null)}
        />
      ) : null}

      <div className="admin-card flex min-h-0 flex-1 flex-col overflow-hidden shadow-card">
        <div className="min-h-0 flex-1 overflow-auto">
          <table className="w-full text-left text-sm">
            <thead className="sticky top-0 z-10 border-b border-line bg-gray-50 text-xs uppercase text-muted backdrop-blur-sm">
              <tr>
                <th className="px-4 py-2 font-medium">txId</th>
                <th className="px-4 py-2 font-medium">Fecha</th>
                <th className="px-4 py-2 font-medium">Tipo</th>
                <th className="px-4 py-2 font-medium">Resumen</th>
                {mostrarAcciones ? <th className="px-4 py-2 font-medium">Acción</th> : null}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {loading ? (
                <tr>
                  <td colSpan={colSpan} className="px-4 py-8 text-center text-muted">
                    Cargando historial…
                  </td>
                </tr>
              ) : null}
              {!loading && rows.length === 0 && !error ? (
                <tr>
                  <td colSpan={colSpan} className="px-4 py-8 text-center text-muted">
                    Sin operaciones devueltas para este dato.
                  </td>
                </tr>
              ) : null}
              {!loading
                ? rows.map((r, i) => {
                    const acc = timeline[i]
                    const vigente = r.txId === txVigente
                    const restaurable = mostrarAcciones && revisionEsRestaurable(r, rows)
                    const desde = acc?.restauradoDesdeTxId || r.restauradoDesdeTxId
                    return (
                      <tr
                        key={`${r.txId}-${r.timestamp}`}
                        className={vigente ? 'bg-emerald-50/40 hover:bg-emerald-50/70' : 'hover:bg-gray-50'}
                      >
                        <td className="px-4 py-2">
                          <TxIdCell txId={r.txId} />
                        </td>
                        <td className="whitespace-nowrap px-4 py-2 text-xs text-muted">
                          {formatDemoDateTime(r.timestamp)}
                        </td>
                        <td className="px-4 py-2 text-xs">
                          {acc?.tipo === 'restaurado' ? (
                            <span className="font-semibold text-amber-600">Restauración</span>
                          ) : r.isDelete ? (
                            <span className="text-rose-300">Baja</span>
                          ) : i === 0 ? (
                            <span className="text-emerald-400">Creación</span>
                          ) : (
                            <span className="text-ink-secondary">Cambio</span>
                          )}
                          {vigente ? (
                            <span className="ml-2 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-800">
                              Vigente
                            </span>
                          ) : null}
                        </td>
                        <td className="max-w-md px-4 py-2 text-ink-secondary">
                          <p>{r.resumen}</p>
                          {desde ? (
                            <p className="mt-0.5 font-mono text-[11px] text-amber-800" title={desde}>
                              restaurado desde {desde.slice(0, 12)}…
                            </p>
                          ) : null}
                        </td>
                        {mostrarAcciones ? (
                          <td className="px-4 py-2">
                            {restaurable ? (
                              <button
                                type="button"
                                className="consola-btn consola-btn--primary consola-btn--sm"
                                disabled={restaurandoTxId === r.txId}
                                onClick={() => void restaurarRevision(r.txId)}
                                title={
                                  role === 'integrador'
                                    ? 'Enviar solicitud de restauración al administrador'
                                    : 'Registrar una nueva transacción con el contenido de esta revisión'
                                }
                              >
                                {restaurandoTxId === r.txId
                                  ? role === 'integrador'
                                    ? 'Enviando…'
                                    : 'Restaurando…'
                                  : etiquetaBotonRestaurar(role)}
                              </button>
                            ) : r.isDelete ? (
                              <span className="text-xs text-muted">No restaurable</span>
                            ) : vigente ? (
                              <span className="text-xs text-muted">Revisión vigente</span>
                            ) : null}
                          </td>
                        ) : null}
                      </tr>
                    )
                  })
                : null}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
