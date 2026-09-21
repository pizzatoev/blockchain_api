import { describe, expect, it } from 'vitest'
import {
  historialConPayloads,
  historialTieneRestaurables,
  revisionEsRestaurable,
  txIdRevisionVigente,
  type HistorialFilaVista,
} from './historialDato'

function fila(partial: Partial<HistorialFilaVista> & Pick<HistorialFilaVista, 'txId'>): HistorialFilaVista {
  return {
    timestamp: '2026-06-11T10:00:00Z',
    isDelete: false,
    resumen: partial.txId,
    ...partial,
  }
}

describe('revision restaurable', () => {
  it('no considera restaurable un historial de una sola revisión', () => {
    const historial = [fila({ txId: 'tx-crea', timestamp: '2026-06-11T10:00:00Z' })]
    expect(historialTieneRestaurables(historial)).toBe(false)
    expect(revisionEsRestaurable(historial[0]!, historial)).toBe(false)
    expect(txIdRevisionVigente(historial)).toBe('tx-crea')
  })

  it('marca vigentes y anteriores según timestamp, no según el orden del array', () => {
    const historial = [
      fila({ txId: 'tx-nueva', timestamp: '2026-06-13T10:00:00Z' }),
      fila({ txId: 'tx-vieja', timestamp: '2026-06-11T10:00:00Z' }),
      fila({ txId: 'tx-media', timestamp: '2026-06-12T10:00:00Z' }),
    ]
    expect(txIdRevisionVigente(historial)).toBe('tx-nueva')
    expect(revisionEsRestaurable(historial[0]!, historial)).toBe(false)
    expect(revisionEsRestaurable(historial[1]!, historial)).toBe(true)
    expect(revisionEsRestaurable(historial[2]!, historial)).toBe(true)
  })

  it('no permite restaurar una revisión con isDelete', () => {
    const historial = [
      fila({ txId: 'tx-crea', timestamp: '2026-06-11T10:00:00Z' }),
      fila({ txId: 'tx-baja', timestamp: '2026-06-12T10:00:00Z', isDelete: true, resumen: 'Baja' }),
    ]
    expect(txIdRevisionVigente(historial)).toBe('tx-baja')
    expect(revisionEsRestaurable(historial[1]!, historial)).toBe(false)
    expect(revisionEsRestaurable(historial[0]!, historial)).toBe(true)
  })
})

describe('historialConPayloads', () => {
  it('lee restauradoDesdeTxId desde _baasMeta del payload', () => {
    const { filas } = historialConPayloads([
      {
        txId: 'tx-nueva',
        timestamp: '2026-06-13T10:00:00Z',
        isDelete: false,
        record: {
          datoId: 'LOTE-SEBAS',
          tipo: 'lote',
          payload: {
            nombre: 'Sebas',
            estado: 'en produccion',
            _baasMeta: { restauradoDesdeTxId: 'tx-vieja' },
          },
        },
      },
    ])
    expect(filas[0]?.restauradoDesdeTxId).toBe('tx-vieja')
  })
})
