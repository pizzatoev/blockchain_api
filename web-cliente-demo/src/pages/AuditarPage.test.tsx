import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import AuditarPage from './AuditarPage'
import { useSettings } from '../context/SettingsContext'
import { listarDatosApi } from '../services/apiDatos'

vi.mock('../context/SettingsContext', () => ({
  useSettings: vi.fn(),
}))

vi.mock('../services/apiDatos', () => ({
  fetchHistorialDato: vi.fn(),
  listarDatosFilas: vi.fn().mockResolvedValue([]),
  listarDatosApi: vi.fn(),
  restaurarDatoRevision: vi.fn(),
}))

const useSettingsMock = vi.mocked(useSettings)
const listarDatosApiMock = vi.mocked(listarDatosApi)

function filaLote(datoId: string, nombre: string, fecha: string, evento = 'lote_actualizado') {
  const transiciones: Record<string, [string, string]> = {
    'Nombre B': ['Nombre A', 'Nombre B'],
    'Nombre C': ['Nombre B', 'Nombre C'],
    'Nombre D': ['Nombre C', 'Nombre D'],
  }
  const [anterior, actual] = transiciones[nombre] ?? [nombre, nombre]
  return {
    datoId,
    tipo: evento,
    revision: 1,
    fechaCreacion: fecha,
    fechaActualizacion: fecha,
    payload: {
      sistemaOrigen: 'AgroFusion',
      correlacionId: 'agrofusion:lote:33',
      evento,
      fechaEvento: fecha,
      entidad: { tipo: 'lote', id: 33 },
      lote: { nombre },
      cambios: { nombre: { anterior, actual } },
      hashRegistro: `hash-${datoId}`,
    },
  }
}

describe('AuditarPage', () => {
  afterEach(() => vi.clearAllMocks())

  beforeEach(() => {
    useSettingsMock.mockReturnValue({
      mode: 'api',
      apiKey: 'jwt',
      tenant: 'agricultura',
    } as never)
  })

  it('muestra un solo proceso para varios lote_actualizado', async () => {
    listarDatosApiMock.mockResolvedValue({
      ok: true,
      codigo: 'OK',
      mensaje: '',
      datos: [
        filaLote('datoId-A', 'Nombre B', '2026-09-21T02:44:39Z'),
        filaLote('datoId-B', 'Nombre C', '2026-09-21T02:45:14Z'),
        filaLote('datoId-C', 'Nombre D', '2026-09-21T02:45:47Z'),
      ],
    })

    render(
      <MemoryRouter initialEntries={['/app/auditoria']}>
        <Routes>
          <Route path="/app/auditoria" element={<AuditarPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText('Lote 33 · Nombre D')).toBeInTheDocument()
    expect(screen.getByText('1 proceso(s) · 3 evidencia(s)')).toBeInTheDocument()
    expect(screen.queryByText('datoId-A')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Auditar' })).toHaveAttribute(
      'href',
      '/app/auditoria?correlacionId=agrofusion%3Alote%3A33',
    )
  })

  it('al abrir el proceso muestra eventos técnicos e historial por datoId', async () => {
    listarDatosApiMock.mockResolvedValue({
      ok: true,
      codigo: 'OK',
      mensaje: '',
      datos: [
        filaLote('datoId-A', 'Nombre B', '2026-09-21T02:44:39Z'),
        filaLote('datoId-B', 'Nombre C', '2026-09-21T02:45:14Z'),
        filaLote('datoId-C', 'Nombre D', '2026-09-21T02:45:47Z'),
      ],
    })

    render(
      <MemoryRouter initialEntries={['/app/auditoria?correlacionId=agrofusion%3Alote%3A33']}>
        <Routes>
          <Route path="/app/auditoria" element={<AuditarPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByRole('heading', { name: 'Lote 33 · Nombre D' })).toBeInTheDocument()
    expect(screen.getByText('Nombre A → Nombre B')).toBeInTheDocument()
    expect(screen.getByText('Nombre B → Nombre C')).toBeInTheDocument()
    expect(screen.getByText('Nombre C → Nombre D')).toBeInTheDocument()
    expect(screen.getAllByText('Lote actualizado').length).toBeGreaterThan(0)
    expect(screen.getByText('datoId-A')).toBeInTheDocument()
    expect(
      screen.getAllByRole('link', { name: 'Historial del registro' }).map((link) => link.getAttribute('href')),
    ).toEqual([
      '/app/historial-dato/datoId-A',
      '/app/historial-dato/datoId-B',
      '/app/historial-dato/datoId-C',
    ])
    expect(screen.queryByRole('button', { name: 'Restaurar esta revisión' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Solicitar restauración' })).not.toBeInTheDocument()
    expect(screen.queryByText(/restaurar esta revisión/i)).not.toBeInTheDocument()
  })
})
