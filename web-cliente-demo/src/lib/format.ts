const FECHA_SIN_HORA = /^\d{4}-\d{2}-\d{2}$/

/** Fecha de negocio calendario, sin componente horario. */
export function esFechaSinHora(value: string): boolean {
  return FECHA_SIN_HORA.test(value.trim())
}

function parseFechaCalendarioLocal(isoFecha: string): Date | null {
  const [year, month, day] = isoFecha.split('-').map(Number)
  if (!year || !month || !day) return null
  const d = new Date(year, month - 1, day)
  return Number.isNaN(d.getTime()) ? null : d
}

/** YYYY-MM-DD se interpreta al mediodía local para no adelantar/retroceder el día. */
function parseFechaLedger(iso: string): Date {
  const t = iso.trim()
  if (esFechaSinHora(t)) return new Date(`${t}T12:00:00`)
  return new Date(t)
}

export function formatDemoDateTime(iso: string): string {
  try {
    const d = parseFechaLedger(iso)
    if (Number.isNaN(d.getTime())) return iso
    return d.toLocaleString('es-PE', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    return iso
  }
}

/**
 * Fecha de timeline: una YYYY-MM-DD no inventa hora (ni 12:00 ni 00:00).
 * Los timestamps con hora siguen el formato existente.
 */
export function formatFechaTimeline(iso: string): string {
  const t = iso.trim()
  if (!t) return iso
  if (esFechaSinHora(t)) {
    const d = parseFechaCalendarioLocal(t)
    if (!d) return t
    const fecha = d.toLocaleDateString('es-PE', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    })
    return `${fecha} · hora no especificada`
  }
  return formatDemoDateTime(t)
}

/** Convención visual de fecha media (`dateStyle: 'medium'`, es-PE). */
export function formatShortDate(iso: string): string {
  try {
    const d = parseFechaLedger(iso)
    if (Number.isNaN(d.getTime())) return iso
    return d.toLocaleDateString('es-PE', { dateStyle: 'medium' })
  } catch {
    return iso
  }
}
