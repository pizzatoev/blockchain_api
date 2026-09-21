import { describe, expect, it } from 'vitest'
import { parseDatoDatos } from './datoApiAdapter'

describe('parseDatoDatos', () => {
  it('conserva los metadatos genéricos de un evento de AgroFusion', () => {
    const parsed = parseDatoDatos({
      datoId: 'AF-EVT-LOTE-32-CREADO',
      tipo: 'blockchain_evento',
      fechaCreacion: '2026-09-20T10:00:00Z',
      payload: {
        sistemaOrigen: 'AgroFusion',
        proceso: 'trazabilidad_lote_agricola',
        correlacionId: 'agrofusion:lote:32',
        evento: 'lote_creado',
        entidad: { tipo: 'lote', id: 32 },
        lote: { nombre: 'Lote feria' },
      },
    })

    expect(parsed).toMatchObject({
      clienteId: 'AF-EVT-LOTE-32-CREADO',
      nombre: 'Lote feria',
      tipoDocumento: 'blockchain_evento',
      numeroDocumento: 'agrofusion:lote:32',
      sistemaOrigen: 'AgroFusion',
      proceso: 'trazabilidad_lote_agricola',
      correlacionId: 'agrofusion:lote:32',
      evento: 'lote_creado',
      entidadTipo: 'lote',
      entidadId: '32',
      loteId: '32',
    })
  })

  it('mantiene compatibilidad con el payload histórico de trazabilidad', () => {
    const parsed = parseDatoDatos({
      datoId: 'Juan01',
      tipo: 'lote',
      payload: { nombre: 'Lote antiguo', codigo_trazabilidad: 'TRAZ-001', estado: 'sembrado' },
    })

    expect(parsed).toMatchObject({
      nombre: 'Lote antiguo',
      numeroDocumento: 'TRAZ-001',
      estado: 'sembrado',
      sistemaOrigen: '',
    })
  })

  it('usa el código de trazabilidad del lote cuando una certificación antigua no tiene correlacionId', () => {
    const parsed = parseDatoDatos({
      datoId: 'AF-CERT-2026-0018',
      tipo: 'certificacion_lote',
      payload: {
        sistemaOrigen: 'AgroFusion',
        evento: 'certificacion_lote',
        lote: { nombre: 'Lote certificado', codigoTrazabilidad: 'TRAZ-20260610-475AEB' },
      },
    })

    expect(parsed).toMatchObject({
      correlacionId: 'TRAZ-20260610-475AEB',
      numeroDocumento: 'TRAZ-20260610-475AEB',
    })
  })
})
