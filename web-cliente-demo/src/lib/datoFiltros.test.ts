import { describe, expect, it } from 'vitest'
import type { ClienteApi } from '../types/api'
import { filtrarDatos, opcionesFiltroDato } from './datoFiltros'

const base: ClienteApi = {
  clienteId: 'demo-1',
  nombre: 'Registro antiguo',
  tipoDocumento: 'cliente',
  numeroDocumento: '',
  fechaAlta: '',
  estado: 'ACTIVO',
}

const agroFusion: ClienteApi = {
  ...base,
  clienteId: 'AF-EVT-LOTE-32-CREADO',
  nombre: 'Lote feria',
  tipoDocumento: 'blockchain_evento',
  numeroDocumento: 'agrofusion:lote:32',
  sistemaOrigen: 'AgroFusion',
  proceso: 'trazabilidad_lote_agricola',
  evento: 'lote_creado',
  correlacionId: 'agrofusion:lote:32',
}

describe('filtros de datos del ledger', () => {
  it('separa los registros de AgroFusion de los datos antiguos', () => {
    expect(
      filtrarDatos([base, agroFusion], {
        busqueda: '',
        sistemaOrigen: 'AgroFusion',
        proceso: '',
        evento: '',
      }),
    ).toEqual([agroFusion])
  })

  it('permite buscar por identificador de correlación', () => {
    expect(
      filtrarDatos([base, agroFusion], {
        busqueda: 'lote:32',
        sistemaOrigen: '',
        proceso: '',
        evento: '',
      }),
    ).toEqual([agroFusion])
  })

  it('genera opciones únicas y omite metadatos vacíos', () => {
    expect(opcionesFiltroDato([base, agroFusion, { ...agroFusion, clienteId: 'otro' }], 'sistemaOrigen')).toEqual([
      'AgroFusion',
    ])
  })
})
