import { describe, expect, it } from 'vitest'
import { agruparDatosRegistrados } from './datoGrupos'
import { parseDatoDatos } from './datoApiAdapter'
import {
  correlacionRaizEvento,
  eventosAuditoriaProceso,
  resolverClaveAuditoria,
  rutaHistorialDato,
} from './auditoriaProceso'

function fila(partial: Record<string, unknown>) {
  return {
    tipo: 'blockchain_evento',
    fechaCreacion: '2026-09-21T02:00:00Z',
    fechaActualizacion: '2026-09-21T02:00:00Z',
    revision: 1,
    ...partial,
  }
}

const loteA = fila({
  datoId: 'datoId-A',
  fechaCreacion: '2026-09-21T02:44:39Z',
  payload: {
    correlacionId: 'agrofusion:lote:33',
    evento: 'lote_actualizado',
    fechaEvento: '2026-09-21T02:44:39Z',
    entidad: { tipo: 'lote', id: 33 },
    lote: { nombre: 'Nombre B' },
    cambios: { nombre: { anterior: 'Nombre A', actual: 'Nombre B' } },
  },
})

const loteB = fila({
  datoId: 'datoId-B',
  fechaCreacion: '2026-09-21T02:45:14Z',
  payload: {
    correlacionId: 'agrofusion:lote:33',
    evento: 'lote_actualizado',
    fechaEvento: '2026-09-21T02:45:14Z',
    entidad: { tipo: 'lote', id: 33 },
    lote: { nombre: 'Nombre C' },
    cambios: { nombre: { anterior: 'Nombre B', actual: 'Nombre C' } },
  },
})

const loteC = fila({
  datoId: 'datoId-C',
  fechaCreacion: '2026-09-21T02:45:47Z',
  payload: {
    correlacionId: 'agrofusion:lote:33',
    evento: 'lote_actualizado',
    fechaEvento: '2026-09-21T02:45:47Z',
    entidad: { tipo: 'lote', id: 33 },
    lote: { nombre: 'Nombre D' },
    cambios: { nombre: { anterior: 'Nombre C', actual: 'Nombre D' } },
  },
})

const lote34 = fila({
  datoId: 'AF-EVT-LOTE-34-CREADO',
  payload: {
    correlacionId: 'agrofusion:lote:34',
    evento: 'lote_creado',
    fechaEvento: '2026-09-21T04:00:00Z',
    entidad: { tipo: 'lote', id: 34 },
    lote: { nombre: 'Otro lote' },
  },
})

const envio = fila({
  datoId: 'AF-EVT-ENVIO-58-PLANTA-INICIADO',
  fechaCreacion: '2026-09-21T03:27:00Z',
  payload: {
    correlacionId: 'PED-20260920-0001',
    evento: 'envio_planta_iniciado',
    fechaEvento: '2026-09-21T03:27:00Z',
    entidad: { tipo: 'envio_asignacion_multiple', id: 58 },
    origenes: [{ correlacionId: 'agrofusion:lote:33', datoId: 'AF-EVT-ALMACENAMIENTO-26-INGRESO' }],
  },
})

const recepcion = fila({
  datoId: 'AF-EVT-ENVIO-58-PLANTA-RECIBIDO',
  fechaCreacion: '2026-09-21T03:29:00Z',
  payload: {
    correlacionId: 'PED-20260920-0001',
    evento: 'recepcion_planta_confirmada',
    fechaEvento: '2026-09-21T03:29:00Z',
    entidad: { tipo: 'envio_asignacion_multiple', id: 58 },
    origenes: [{ correlacionId: 'agrofusion:lote:33' }],
  },
})

describe('auditoría de proceso', () => {
  it('agrupa varios lote_actualizado de la misma correlación en un solo proceso', () => {
    const filas = [loteA, loteB, loteC].map((row) => parseDatoDatos(row)!)
    const procesos = agruparDatosRegistrados(filas)
    expect(procesos).toHaveLength(1)
    expect(procesos[0]).toMatchObject({ kind: 'grupo', correlacionId: 'agrofusion:lote:33', cantidad: 3 })
  })

  it('ordena cronológicamente A → B → C', () => {
    const eventos = eventosAuditoriaProceso([loteC, loteA, loteB], 'agrofusion:lote:33')
    expect(eventos.map((evento) => evento.datoId)).toEqual(['datoId-A', 'datoId-B', 'datoId-C'])
  })

  it('incluye transporte del lote vía origenes', () => {
    const eventos = eventosAuditoriaProceso([loteA, loteB, envio, recepcion], 'agrofusion:lote:33')
    expect(eventos.map((evento) => evento.evento)).toEqual([
      'lote_actualizado',
      'lote_actualizado',
      'envio_planta_iniciado',
      'recepcion_planta_confirmada',
    ])
  })

  it('conserva la correlación raíz del envío', () => {
    const eventos = eventosAuditoriaProceso([loteA, loteB, envio, recepcion], 'PED-20260920-0001')
    expect(eventos.map((evento) => evento.datoId)).toEqual([
      'AF-EVT-ENVIO-58-PLANTA-INICIADO',
      'AF-EVT-ENVIO-58-PLANTA-RECIBIDO',
    ])
    expect(eventos.every((evento) => correlacionRaizEvento(evento) === 'PED-20260920-0001')).toBe(true)
  })

  it('conserva el datoId de cada evento individual', () => {
    const eventos = eventosAuditoriaProceso([loteA, loteB, loteC], 'agrofusion:lote:33')
    expect(eventos.map((evento) => evento.datoId)).toEqual(['datoId-A', 'datoId-B', 'datoId-C'])
  })

  it('apunta Historial del registro al datoId exacto', () => {
    expect(rutaHistorialDato('AF-EVT-LOTE-33-ACTUALIZADO-AAA')).toBe(
      '/app/historial-dato/AF-EVT-LOTE-33-ACTUALIZADO-AAA',
    )
  })

  it('no mezcla dos correlaciones distintas', () => {
    const lote33 = eventosAuditoriaProceso([loteA, loteB, lote34], 'agrofusion:lote:33')
    const otro = eventosAuditoriaProceso([loteA, loteB, lote34], 'agrofusion:lote:34')
    expect(lote33.every((evento) => evento.correlacionId === 'agrofusion:lote:33')).toBe(true)
    expect(otro.map((evento) => evento.datoId)).toEqual(['AF-EVT-LOTE-34-CREADO'])
    expect(resolverClaveAuditoria('datoId-A', [loteA, lote34])).toBe('agrofusion:lote:33')
    expect(resolverClaveAuditoria('agrofusion:lote:34', [loteA, lote34])).toBe('agrofusion:lote:34')
  })
})
