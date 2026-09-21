import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import DatoHistorialPage from './DatoHistorialPage'
import { useSettings } from '../context/SettingsContext'
import { fetchHistorialDato, restaurarDatoRevision } from '../services/apiDatos'
import { ApiHttpError } from '../services/apiClient'
import type { AppRole } from '../types/demo'

vi.mock('../context/SettingsContext', () => ({
  useSettings: vi.fn(),
}))

vi.mock('../services/apiDatos', () => ({
  fetchHistorialDato: vi.fn(),
  restaurarDatoRevision: vi.fn(),
}))

const useSettingsMock = vi.mocked(useSettings)
const fetchHistorialDatoMock = vi.mocked(fetchHistorialDato)
const restaurarDatoRevisionMock = vi.mocked(restaurarDatoRevision)

function settings(role: AppRole) {
  useSettingsMock.mockReturnValue({
    mode: 'api',
    apiKey: 'jwt',
    role,
    tenant: 'agricultura',
  } as never)
}

function op(txId: string, timestamp: string, extras: { isDelete?: boolean; nombre?: string; desde?: string } = {}) {
  return {
    txId,
    timestamp,
    isDelete: extras.isDelete ?? false,
    record: extras.isDelete
      ? null
      : {
          datoId: 'LOTE-SEBAS',
          tipo: 'lote',
          payload: {
            nombre: extras.nombre ?? 'Sebas',
            estado: 'en produccion',
            ...(extras.desde ? { _baasMeta: { restauradoDesdeTxId: extras.desde } } : {}),
          },
        },
  }
}

const historialVarias = [
  op('tx-crea', '2026-06-11T10:00:00Z', { nombre: 'Sebas v1' }),
  op('tx-edit', '2026-06-12T10:00:00Z', { nombre: 'Sebas v2' }),
  op('tx-vigente', '2026-06-13T10:00:00Z', { nombre: 'Sebas v3' }),
]

function renderHistorial(datoId = 'LOTE-SEBAS') {
  return render(
    <MemoryRouter initialEntries={[`/app/historial-dato/${datoId}`]}>
      <Routes>
        <Route path="/app/historial-dato/:datoId" element={<DatoHistorialPage />} />
        <Route path="/app/solicitudes" element={<div>Cola</div>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('DatoHistorialPage restauración', () => {
  afterEach(() => {
    vi.clearAllMocks()
    vi.unstubAllGlobals()
  })

  it('historial de una revisión no muestra Restaurar', async () => {
    settings('admin')
    fetchHistorialDatoMock.mockResolvedValue({
      ok: true,
      codigo: 'OK',
      mensaje: '',
      datos: [op('tx-unica', '2026-09-21T02:44:39Z', { nombre: 'Nombre B' })],
    })

    renderHistorial('AF-EVT-LOTE-33-ACTUALIZADO-AAA')
    expect(await screen.findByText('tx-unica'.slice(0, 8) + '…')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Restaurar esta revisión' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Solicitar restauración' })).not.toBeInTheDocument()
  })

  it('en varias revisiones las anteriores son restaurables y la vigente no', async () => {
    settings('admin')
    fetchHistorialDatoMock.mockResolvedValue({
      ok: true,
      codigo: 'OK',
      mensaje: '',
      datos: historialVarias,
    })

    renderHistorial()
    expect(await screen.findByText('Vigente')).toBeInTheDocument()
    const botones = screen.getAllByRole('button', { name: 'Restaurar esta revisión' })
    expect(botones).toHaveLength(2)
    expect(screen.getByText('Revisión vigente')).toBeInTheDocument()
  })

  it('no ofrece restaurar una revisión isDelete', async () => {
    settings('admin')
    fetchHistorialDatoMock.mockResolvedValue({
      ok: true,
      codigo: 'OK',
      mensaje: '',
      datos: [
        op('tx-crea', '2026-06-11T10:00:00Z'),
        { txId: 'tx-baja', timestamp: '2026-06-12T10:00:00Z', isDelete: true, record: null },
      ],
    })

    renderHistorial()
    expect(await screen.findByText('Baja')).toBeInTheDocument()
    expect(screen.getByText('No restaurable')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Restaurar esta revisión' })).toHaveLength(1)
  })

  it('admin muestra Restaurar esta revisión', async () => {
    settings('admin')
    fetchHistorialDatoMock.mockResolvedValue({
      ok: true,
      codigo: 'OK',
      mensaje: '',
      datos: historialVarias,
    })
    renderHistorial()
    expect(await screen.findAllByRole('button', { name: 'Restaurar esta revisión' })).toHaveLength(2)
  })

  it('integrador muestra Solicitar restauración', async () => {
    settings('integrador')
    fetchHistorialDatoMock.mockResolvedValue({
      ok: true,
      codigo: 'OK',
      mensaje: '',
      datos: historialVarias,
    })
    renderHistorial()
    expect(await screen.findAllByRole('button', { name: 'Solicitar restauración' })).toHaveLength(2)
    expect(screen.queryByRole('button', { name: 'Restaurar esta revisión' })).not.toBeInTheDocument()
  })

  it('solo lectura no muestra acción de restaurar', async () => {
    settings('solo_lectura')
    fetchHistorialDatoMock.mockResolvedValue({
      ok: true,
      codigo: 'OK',
      mensaje: '',
      datos: historialVarias,
    })
    renderHistorial()
    expect(await screen.findByText('Sebas v3 (en produccion)')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Restaurar esta revisión' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Solicitar restauración' })).not.toBeInTheDocument()
    expect(screen.queryByText('Revisión vigente')).not.toBeInTheDocument()
  })

  it('admin llama restaurarDatoRevision con datoId y txId correctos', async () => {
    settings('admin')
    fetchHistorialDatoMock.mockResolvedValue({
      ok: true,
      codigo: 'OK',
      mensaje: '',
      datos: historialVarias,
    })
    restaurarDatoRevisionMock.mockResolvedValue({ ok: true, txId: 'tx-nueva' })
    vi.stubGlobal('confirm', vi.fn(() => true))

    renderHistorial()
    const botones = await screen.findAllByRole('button', { name: 'Restaurar esta revisión' })
    fireEvent.click(botones[0]!)

    await waitFor(() => {
      expect(restaurarDatoRevisionMock).toHaveBeenCalledWith('LOTE-SEBAS', 'tx-crea')
    })
  })

  it('integrador muestra estado pendiente y no finge la restauración', async () => {
    settings('integrador')
    fetchHistorialDatoMock.mockResolvedValue({
      ok: true,
      codigo: 'OK',
      mensaje: '',
      datos: historialVarias,
    })
    restaurarDatoRevisionMock.mockResolvedValue({
      ok: true,
      estado: 'pendiente',
      solicitudId: 'SOL-1',
    })
    vi.stubGlobal('confirm', vi.fn(() => true))

    renderHistorial()
    const botones = await screen.findAllByRole('button', { name: 'Solicitar restauración' })
    fireEvent.click(botones[0]!)

    expect(await screen.findByText(/pendiente de aprobación/i)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Ver cola de aprobación' })).toHaveAttribute('href', '/app/solicitudes')
    expect(fetchHistorialDatoMock).toHaveBeenCalledTimes(1)
  })

  it('un éxito de admin vuelve a consultar el historial', async () => {
    settings('admin')
    fetchHistorialDatoMock
      .mockResolvedValueOnce({
        ok: true,
        codigo: 'OK',
        mensaje: '',
        datos: historialVarias,
      })
      .mockResolvedValueOnce({
        ok: true,
        codigo: 'OK',
        mensaje: '',
        datos: [
          ...historialVarias,
          op('tx-restaurada', '2026-06-14T10:00:00Z', { nombre: 'Sebas v1', desde: 'tx-crea' }),
        ],
      })
    restaurarDatoRevisionMock.mockResolvedValue({ ok: true, txId: 'tx-restaurada' })
    vi.stubGlobal('confirm', vi.fn(() => true))

    renderHistorial()
    const botones = await screen.findAllByRole('button', { name: 'Restaurar esta revisión' })
    fireEvent.click(botones[0]!)

    expect(await screen.findByText(/restaurada correctamente/i)).toBeInTheDocument()
    expect(await screen.findByText(/restaurado desde tx-crea/i)).toBeInTheDocument()
    await waitFor(() => {
      expect(fetchHistorialDatoMock).toHaveBeenCalledTimes(2)
    })
  })

  it('muestra un error comprensible si la restauración falla', async () => {
    settings('admin')
    fetchHistorialDatoMock.mockResolvedValue({
      ok: true,
      codigo: 'OK',
      mensaje: '',
      datos: historialVarias,
    })
    restaurarDatoRevisionMock.mockRejectedValue(
      new ApiHttpError(400, {
        ok: false,
        codigo: 'REVISION_NO_RESTAURABLE',
        mensaje: 'La revisión seleccionada corresponde a una eliminación y no puede restaurarse',
      }),
    )
    vi.stubGlobal('confirm', vi.fn(() => true))

    renderHistorial()
    const botones = await screen.findAllByRole('button', { name: 'Restaurar esta revisión' })
    fireEvent.click(botones[0]!)

    expect(
      await screen.findByText(/REVISION_NO_RESTAURABLE · La revisión seleccionada corresponde a una eliminación/i),
    ).toBeInTheDocument()
  })
})
