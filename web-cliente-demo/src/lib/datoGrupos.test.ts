import { describe, expect, it } from 'vitest'
import type { ClienteApi } from '../types/api'
import { filtrarDatos } from './datoFiltros'
import {
  agruparDatosRegistrados,
  claveAgrupacion,
  nombreActualGrupo,
  rutaTrazabilidadGrupo,
} from './datoGrupos'

function fila(partial: Partial<ClienteApi> & Pick<ClienteApi, 'clienteId'>): ClienteApi {
  return {
    nombre: partial.nombre ?? partial.clienteId,
    tipoDocumento: 'blockchain_evento',
    numeroDocumento: partial.correlacionId ?? '',
    fechaAlta: '2026-09-21T02:00:00Z',
    estado: 'ACTIVO',
    sistemaOrigen: 'AgroFusion',
    proceso: 'trazabilidad_lote_agricola',
    ...partial,
  }
}

describe('agrupación de Datos registrados', () => {
  it('agrupa tres lote_actualizado del mismo correlacionId en un solo grupo', () => {
    const filas = [
      fila({
        clienteId: 'datoId-A',
        evento: 'lote_actualizado',
        correlacionId: 'agrofusion:lote:33',
        entidadTipo: 'lote',
        entidadId: '33',
        nombre: 'Nombre B',
        fechaAlta: '2026-09-21T02:44:39Z',
      }),
      fila({
        clienteId: 'datoId-B',
        evento: 'lote_actualizado',
        correlacionId: 'agrofusion:lote:33',
        entidadTipo: 'lote',
        entidadId: '33',
        nombre: 'Nombre C',
        fechaAlta: '2026-09-21T02:45:14Z',
      }),
      fila({
        clienteId: 'datoId-C',
        evento: 'lote_actualizado',
        correlacionId: 'agrofusion:lote:33',
        entidadTipo: 'lote',
        entidadId: '33',
        nombre: 'Nombre D',
        fechaAlta: '2026-09-21T02:45:47Z',
      }),
    ]

    const entradas = agruparDatosRegistrados(filas)
    expect(entradas).toHaveLength(1)
    expect(entradas[0]).toMatchObject({
      kind: 'grupo',
      correlacionId: 'agrofusion:lote:33',
      cantidad: 3,
      titulo: 'Lote 33 · Nombre D',
    })
  })

  it('conserva los tres eventos individuales dentro del grupo', () => {
    const entradas = agruparDatosRegistrados([
      fila({ clienteId: 'datoId-A', correlacionId: 'agrofusion:lote:33', fechaAlta: '2026-09-21T01:00:00Z' }),
      fila({ clienteId: 'datoId-C', correlacionId: 'agrofusion:lote:33', fechaAlta: '2026-09-21T03:00:00Z' }),
      fila({ clienteId: 'datoId-B', correlacionId: 'agrofusion:lote:33', fechaAlta: '2026-09-21T02:00:00Z' }),
    ])

    expect(entradas[0]?.kind).toBe('grupo')
    if (entradas[0]?.kind !== 'grupo') return
    expect(entradas[0].eventos.map((evento) => evento.clienteId)).toEqual([
      'datoId-A',
      'datoId-B',
      'datoId-C',
    ])
  })

  it('usa agrofusion:lote:33 en Ver trazabilidad', () => {
    const entradas = agruparDatosRegistrados([
      fila({ clienteId: 'datoId-A', correlacionId: 'agrofusion:lote:33' }),
      fila({ clienteId: 'datoId-B', correlacionId: 'agrofusion:lote:33' }),
    ])

    expect(entradas[0]?.kind).toBe('grupo')
    if (entradas[0]?.kind !== 'grupo') return
    expect(rutaTrazabilidadGrupo(entradas[0])).toBe(
      '/app/trazabilidad?correlacionId=agrofusion%3Alote%3A33',
    )
  })

  it('separa dos lotes con correlacionId distintos', () => {
    const entradas = agruparDatosRegistrados([
      fila({ clienteId: 'lote-33-a', correlacionId: 'agrofusion:lote:33', entidadTipo: 'lote', entidadId: '33' }),
      fila({ clienteId: 'lote-33-b', correlacionId: 'agrofusion:lote:33', entidadTipo: 'lote', entidadId: '33' }),
      fila({ clienteId: 'lote-34-a', correlacionId: 'agrofusion:lote:34', entidadTipo: 'lote', entidadId: '34' }),
      fila({ clienteId: 'lote-34-b', correlacionId: 'agrofusion:lote:34', entidadTipo: 'lote', entidadId: '34' }),
    ])

    const grupos = entradas.filter((entrada) => entrada.kind === 'grupo')
    expect(grupos.map((grupo) => grupo.correlacionId).sort()).toEqual([
      'agrofusion:lote:33',
      'agrofusion:lote:34',
    ])
  })

  it('no fusiona un envío con el lote aunque tenga origenes hacia él', () => {
    const entradas = agruparDatosRegistrados([
      fila({
        clienteId: 'AF-EVT-LOTE-33-CREADO',
        correlacionId: 'agrofusion:lote:33',
        entidadTipo: 'lote',
        entidadId: '33',
        evento: 'lote_creado',
      }),
      fila({
        clienteId: 'AF-EVT-LOTE-33-ACTUALIZADO-A',
        correlacionId: 'agrofusion:lote:33',
        entidadTipo: 'lote',
        entidadId: '33',
        evento: 'lote_actualizado',
      }),
      fila({
        clienteId: 'AF-EVT-ENVIO-58-PLANTA-INICIADO',
        correlacionId: 'PED-20260920-0001',
        entidadTipo: 'envio',
        entidadId: '58',
        evento: 'envio_planta_iniciado',
        origenesCorrelacionIds: ['agrofusion:lote:33'],
        nombre: 'PED-20260920-0001',
      }),
      fila({
        clienteId: 'AF-EVT-ENVIO-58-PLANTA-RECIBIDO',
        correlacionId: 'PED-20260920-0001',
        entidadTipo: 'envio',
        entidadId: '58',
        evento: 'recepcion_planta_confirmada',
        origenesCorrelacionIds: ['agrofusion:lote:33'],
        nombre: 'PED-20260920-0001',
      }),
    ])

    const grupos = entradas.filter((entrada) => entrada.kind === 'grupo')
    expect(grupos).toHaveLength(2)
    expect(grupos.map((grupo) => grupo.correlacionId).sort()).toEqual([
      'PED-20260920-0001',
      'agrofusion:lote:33',
    ])
    const envio = grupos.find((grupo) => grupo.correlacionId === 'PED-20260920-0001')
    expect(envio?.eventos.map((evento) => evento.clienteId)).toEqual([
      'AF-EVT-ENVIO-58-PLANTA-INICIADO',
      'AF-EVT-ENVIO-58-PLANTA-RECIBIDO',
    ])
  })

  it('deja como individual un registro sin correlacionId', () => {
    const entradas = agruparDatosRegistrados([
      fila({ clienteId: 'dato-suelto', correlacionId: '', nombre: 'Dato aislado' }),
      fila({ clienteId: 'lote-33-a', correlacionId: 'agrofusion:lote:33' }),
      fila({ clienteId: 'lote-33-b', correlacionId: 'agrofusion:lote:33' }),
    ])

    const individuales = entradas.filter((entrada) => entrada.kind === 'individual')
    expect(individuales).toHaveLength(1)
    expect(individuales[0]?.kind === 'individual' && individuales[0].evento.clienteId).toBe('dato-suelto')
    expect(claveAgrupacion(fila({ clienteId: 'x', correlacionId: '   ' }))).toBeNull()
  })

  it('elige el nombre más reciente del lote', () => {
    const eventos = [
      fila({
        clienteId: 'a',
        correlacionId: 'agrofusion:lote:33',
        nombre: 'Nombre A',
        fechaAlta: '2026-09-21T02:43:58Z',
      }),
      fila({
        clienteId: 'b',
        correlacionId: 'agrofusion:lote:33',
        nombre: 'Nombre B',
        fechaAlta: '2026-09-21T02:44:39Z',
      }),
      fila({
        clienteId: 'c',
        correlacionId: 'agrofusion:lote:33',
        nombre: 'Nombre C',
        fechaAlta: '2026-09-21T02:45:14Z',
      }),
      fila({
        clienteId: 'd',
        correlacionId: 'agrofusion:lote:33',
        nombre: 'Nombre D',
        fechaAlta: '2026-09-21T02:45:47Z',
      }),
    ]

    const entradas = agruparDatosRegistrados(eventos)
    expect(entradas[0]?.kind).toBe('grupo')
    if (entradas[0]?.kind !== 'grupo') return
    expect(nombreActualGrupo(entradas[0].eventos)).toBe('Nombre D')
    expect(entradas[0].titulo).toBe('Lote 33 · Nombre D')
  })

  it('aplica los filtros existentes antes de agrupar, sin romperlos', () => {
    const filas = [
      fila({
        clienteId: 'lote-33-creado',
        correlacionId: 'agrofusion:lote:33',
        evento: 'lote_creado',
        nombre: 'Nombre A',
      }),
      fila({
        clienteId: 'lote-33-upd',
        correlacionId: 'agrofusion:lote:33',
        evento: 'lote_actualizado',
        nombre: 'Nombre D',
      }),
      fila({
        clienteId: 'lote-33-upd-2',
        correlacionId: 'agrofusion:lote:33',
        evento: 'lote_actualizado',
        nombre: 'Nombre D',
      }),
      fila({
        clienteId: 'salud-1',
        correlacionId: 'salud:paciente:9',
        sistemaOrigen: 'CentroSalud',
        proceso: 'historia_clinica',
        evento: 'alta',
        nombre: 'Paciente 9',
      }),
    ]

    const porOrigen = agruparDatosRegistrados(
      filtrarDatos(filas, { busqueda: '', sistemaOrigen: 'AgroFusion', proceso: '', evento: '' }),
    )
    expect(porOrigen).toHaveLength(1)
    expect(porOrigen[0]).toMatchObject({ kind: 'grupo', correlacionId: 'agrofusion:lote:33', cantidad: 3 })

    const porEvento = agruparDatosRegistrados(
      filtrarDatos(filas, { busqueda: '', sistemaOrigen: '', proceso: '', evento: 'lote_actualizado' }),
    )
    expect(porEvento).toHaveLength(1)
    expect(porEvento[0]?.kind).toBe('grupo')
    if (porEvento[0]?.kind !== 'grupo') return
    expect(porEvento[0].cantidad).toBe(2)
    expect(porEvento[0].eventos.every((evento) => evento.evento === 'lote_actualizado')).toBe(true)

    const porBusqueda = agruparDatosRegistrados(
      filtrarDatos(filas, { busqueda: 'paciente:9', sistemaOrigen: '', proceso: '', evento: '' }),
    )
    expect(porBusqueda).toHaveLength(1)
    expect(porBusqueda[0]?.kind).toBe('individual')
  })
})
