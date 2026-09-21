import { describe, expect, it } from 'vitest'
import { filtrarDatos } from './datoFiltros'
import type { ClienteApi } from '../types/api'
import {
  construirTimeline,
  eventoPerteneceACorrelacion,
  identidadTrazabilidad,
  parseDatoTimelineEvento,
  resumenEvento,
  rutaTrazabilidad,
} from './datoTimeline'

function fila(partial: Record<string, unknown>) {
  return {
    tipo: 'blockchain_evento',
    fechaCreacion: '2026-09-20T09:00:00-04:00',
    fechaActualizacion: '2026-09-20T09:00:00-04:00',
    ...partial,
  }
}

const loteCreado = fila({
  datoId: 'AF-EVT-LOTE-32-CREADO',
  payload: {
    sistemaOrigen: 'AgroFusion',
    proceso: 'trazabilidad_lote_agricola',
    correlacionId: 'agrofusion:lote:32',
    evento: 'lote_creado',
    entidad: { tipo: 'lote', id: 32 },
    lote: { nombre: 'Lote 32', fechaCreacion: '2026-09-20T10:00:00-04:00' },
    hashRegistro: 'hash-creado',
  },
})

const actualizacionA = fila({
  datoId: 'AF-EVT-LOTE-32-ACTUALIZADO-AAA',
  payload: {
    correlacionId: 'agrofusion:lote:32',
    evento: 'lote_actualizado',
    fechaEvento: '2026-09-20T10:15:00-04:00',
    entidad: { tipo: 'lote', id: 32 },
    camposModificados: ['nombre'],
    cambios: { nombre: { anterior: 'Nombre A', actual: 'Nombre B' } },
    hashRegistro: 'hash-a',
  },
})

const actualizacionB = fila({
  datoId: 'AF-EVT-LOTE-32-ACTUALIZADO-BBB',
  payload: {
    correlacionId: 'agrofusion:lote:32',
    evento: 'lote_actualizado',
    fechaEvento: '2026-09-20T10:30:00-04:00',
    entidad: { tipo: 'lote', id: 32 },
    camposModificados: ['nombre'],
    cambios: { nombre: { anterior: 'Nombre B', actual: 'Nombre C' } },
    hashRegistro: 'hash-b',
  },
})

const actualizacionC = fila({
  datoId: 'AF-EVT-LOTE-32-ACTUALIZADO-CCC',
  payload: {
    correlacionId: 'agrofusion:lote:32',
    evento: 'lote_actualizado',
    fechaEvento: '2026-09-20T10:45:00-04:00',
    entidad: { tipo: 'lote', id: 32 },
    camposModificados: ['superficie'],
    cambios: { superficie: { anterior: 1, actual: 2 } },
    hashRegistro: 'hash-c',
  },
})

const cosecha = fila({
  datoId: 'AF-EVT-COSECHA-8-REGISTRADA',
  payload: {
    correlacionId: 'agrofusion:lote:32',
    evento: 'cosecha_registrada',
    fechaEvento: '2026-09-20T15:00:00-04:00',
    entidad: { tipo: 'produccion', id: 8 },
    lote: { id: 32, nombre: 'Lote 32' },
  },
})

const envioMultiLote = fila({
  datoId: 'AF-EVT-ENVIO-9-PLANTA-INICIADO',
  payload: {
    correlacionId: 'ENV-PLANTA-001',
    evento: 'envio_planta_iniciado',
    fechaEvento: '2026-09-20T18:00:00-04:00',
    entidad: { tipo: 'envio_asignacion_multiple', id: 9 },
    origenes: [
      { correlacionId: 'agrofusion:lote:32', lote: { id: 32 } },
      { correlacionId: 'agrofusion:lote:44', lote: { id: 44 } },
    ],
  },
})

const loteAjeno = fila({
  datoId: 'AF-EVT-LOTE-99-CREADO',
  payload: {
    correlacionId: 'agrofusion:lote:99',
    evento: 'lote_creado',
    fechaEvento: '2026-09-20T10:00:00-04:00',
    entidad: { tipo: 'lote', id: 99 },
  },
})

const historicoLote = fila({
  datoId: 'AF-EVT-LOTE-32-CREADO-OLD',
  payload: {
    correlacionId: 'TRAZ-LOTE-32',
    evento: 'lote_creado',
    entidad: { tipo: 'lote', id: 32 },
    lote: { nombre: 'Lote histórico', fechaCreacion: '2026-09-19T08:00:00-04:00' },
  },
})

const actividadHistoricaSinLote = fila({
  datoId: 'AF-EVT-ACTIVIDAD-11-COMPLETADA',
  payload: {
    correlacionId: 'TRAZ-LOTE-32',
    evento: 'actividad_campo_completada',
    fechaEvento: '2026-09-19T09:00:00-04:00',
    entidad: { tipo: 'actividad', id: 11 },
  },
})

describe('timeline por correlación', () => {
  it('incluye un evento por correlacionId directo y otro por origenes', () => {
    const creado = parseDatoTimelineEvento(loteCreado)
    const envio = parseDatoTimelineEvento(envioMultiLote)
    expect(creado).not.toBeNull()
    expect(envio).not.toBeNull()
    expect(eventoPerteneceACorrelacion(creado!, 'agrofusion:lote:32')).toBe(true)
    expect(eventoPerteneceACorrelacion(envio!, 'agrofusion:lote:32')).toBe(true)
  })

  it('no incluye eventos ajenos y conserva cada datoId del lote', () => {
    const timeline = construirTimeline(
      [loteCreado, cosecha, loteAjeno, envioMultiLote],
      'agrofusion:lote:32',
    )
    expect(timeline.map((item) => item.datoId)).toEqual([
      'AF-EVT-LOTE-32-CREADO',
      'AF-EVT-COSECHA-8-REGISTRADA',
      'AF-EVT-ENVIO-9-PLANTA-INICIADO',
    ])
  })

  it('ordena de más antiguo a más reciente', () => {
    const timeline = construirTimeline(
      [actualizacionB, loteCreado, actualizacionA],
      'agrofusion:lote:32',
    )
    expect(timeline.map((item) => item.datoId)).toEqual([
      'AF-EVT-LOTE-32-CREADO',
      'AF-EVT-LOTE-32-ACTUALIZADO-AAA',
      'AF-EVT-LOTE-32-ACTUALIZADO-BBB',
    ])
  })

  it('agrupa tres lote_actualizado con datoId distintos', () => {
    const timeline = construirTimeline(
      [actualizacionC, actualizacionA, actualizacionB],
      'agrofusion:lote:32',
    )
    expect(timeline).toHaveLength(3)
    expect(new Set(timeline.map((item) => item.datoId)).size).toBe(3)
    expect(timeline.every((item) => item.evento === 'lote_actualizado')).toBe(true)
    expect(resumenEvento(timeline[0]!)).toBe('Nombre A → Nombre B')
    expect(resumenEvento(timeline[1]!)).toBe('Nombre B → Nombre C')
  })

  it('incluye transporte multi-lote mediante origenes y conserva cada datoId', () => {
    const timeline = construirTimeline([loteCreado, envioMultiLote, loteAjeno], 'agrofusion:lote:32')
    const envio = timeline.find((item) => item.evento === 'envio_planta_iniciado')
    expect(envio?.datoId).toBe('AF-EVT-ENVIO-9-PLANTA-INICIADO')
    expect(envio?.correlacionId).toBe('ENV-PLANTA-001')
    expect(envio?.origenesCorrelacionIds).toEqual(['agrofusion:lote:32', 'agrofusion:lote:44'])
  })

  it('incluye lotes históricos por entidad.tipo/id y no inventa actividades TRAZ sin lote', () => {
    const timeline = construirTimeline(
      [historicoLote, actividadHistoricaSinLote, loteCreado],
      'agrofusion:lote:32',
    )
    expect(timeline.map((item) => item.datoId)).toEqual([
      'AF-EVT-LOTE-32-CREADO-OLD',
      'AF-EVT-LOTE-32-CREADO',
    ])
  })

  it('construye la ruta con encoding y detecta identidad estable de lote', () => {
    expect(rutaTrazabilidad('agrofusion:lote:32')).toBe(
      '/app/trazabilidad?correlacionId=agrofusion%3Alote%3A32',
    )
    expect(
      identidadTrazabilidad({
        correlacionId: 'TRAZ-LOTE-32',
        entidadTipo: 'lote',
        entidadId: '32',
      }),
    ).toBe('agrofusion:lote:32')
  })
})

describe('compatibilidad con filtros existentes', () => {
  it('sigue filtrando por sistema, proceso, evento y correlación', () => {
    const agro: ClienteApi = {
      clienteId: 'AF-EVT-LOTE-32-CREADO',
      nombre: 'Lote 32',
      tipoDocumento: 'blockchain_evento',
      numeroDocumento: 'agrofusion:lote:32',
      fechaAlta: '',
      estado: 'lote_creado',
      sistemaOrigen: 'AgroFusion',
      proceso: 'trazabilidad_lote_agricola',
      evento: 'lote_creado',
      correlacionId: 'agrofusion:lote:32',
      entidadTipo: 'lote',
      entidadId: '32',
      loteId: '32',
    }
    const otro: ClienteApi = {
      ...agro,
      clienteId: 'AF-EVT-LOTE-99-CREADO',
      correlacionId: 'agrofusion:lote:99',
      numeroDocumento: 'agrofusion:lote:99',
    }

    expect(
      filtrarDatos([agro, otro], {
        busqueda: 'lote:32',
        sistemaOrigen: 'AgroFusion',
        proceso: '',
        evento: '',
      }),
    ).toEqual([agro])
  })
})
