import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import DatosRegistradosPage from './DatosRegistradosPage'
import { useAppStore } from '../context/AppStoreContext'
import type { ClienteApi } from '../types/api'

vi.mock('../context/AppStoreContext', () => ({
  useAppStore: vi.fn(),
}))

const useAppStoreMock = vi.mocked(useAppStore)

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

describe('DatosRegistradosPage', () => {
  afterEach(() => vi.clearAllMocks())

  it('muestra el lote 33 como un proceso y conserva los datoId al expandir', () => {
    useAppStoreMock.mockReturnValue({
      datosLedger: [
        fila({
          clienteId: 'AF-EVT-LOTE-33-CREADO',
          correlacionId: 'agrofusion:lote:33',
          evento: 'lote_creado',
          entidadTipo: 'lote',
          entidadId: '33',
          nombre: 'Nombre A',
          fechaAlta: '2026-09-21T02:43:58Z',
        }),
        fila({
          clienteId: 'AF-EVT-LOTE-33-ACTUALIZADO-A',
          correlacionId: 'agrofusion:lote:33',
          evento: 'lote_actualizado',
          entidadTipo: 'lote',
          entidadId: '33',
          nombre: 'Nombre B',
          fechaAlta: '2026-09-21T02:44:39Z',
        }),
        fila({
          clienteId: 'AF-EVT-LOTE-33-ACTUALIZADO-B',
          correlacionId: 'agrofusion:lote:33',
          evento: 'lote_actualizado',
          entidadTipo: 'lote',
          entidadId: '33',
          nombre: 'Nombre D',
          fechaAlta: '2026-09-21T02:45:47Z',
        }),
        fila({
          clienteId: 'AF-EVT-ENVIO-58-PLANTA-INICIADO',
          correlacionId: 'PED-20260920-0001',
          evento: 'envio_planta_iniciado',
          origenesCorrelacionIds: ['agrofusion:lote:33'],
          nombre: 'PED-20260920-0001',
          fechaAlta: '2026-09-21T03:24:00Z',
        }),
      ],
      datosLedgerLoading: false,
      datosLedgerError: null,
      datosLedgerAccessDenied: false,
      refreshDatosLedger: vi.fn().mockResolvedValue(undefined),
    } as never)

    render(
      <MemoryRouter>
        <DatosRegistradosPage />
      </MemoryRouter>,
    )

    const titulos = screen.getAllByText('Lote 33 · Nombre D')
    expect(titulos.length).toBeGreaterThan(0)
    expect(screen.queryByText('AF-EVT-LOTE-33-CREADO')).not.toBeInTheDocument()
    expect(
      screen.getAllByRole('link', { name: 'Ver trazabilidad' }).some(
        (link) => link.getAttribute('href') === '/app/trazabilidad?correlacionId=agrofusion%3Alote%3A33',
      ),
    ).toBe(true)

    fireEvent.click(screen.getAllByRole('button', { name: 'Ver eventos' })[0]!)
    expect(screen.getAllByText('AF-EVT-LOTE-33-CREADO').length).toBeGreaterThan(0)
    expect(screen.getAllByText('AF-EVT-LOTE-33-ACTUALIZADO-A').length).toBeGreaterThan(0)
    expect(
      screen.getAllByRole('link', { name: 'Historial del registro' }).some(
        (link) => link.getAttribute('href') === '/app/historial-dato/AF-EVT-LOTE-33-CREADO',
      ),
    ).toBe(true)
  })
})
