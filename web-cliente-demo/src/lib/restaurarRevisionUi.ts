import type { RespuestaMutacionDato } from '../services/apiDatos'
import type { AppRole } from '../types/demo'

export type AvisoRestaurar =
  | { tipo: 'pendiente' }
  | { tipo: 'confirmado'; txId?: string }

export function puedeProponerRestauracion(role: AppRole): boolean {
  return role === 'admin' || role === 'integrador'
}

export function etiquetaBotonRestaurar(role: AppRole): string {
  return role === 'integrador' ? 'Solicitar restauración' : 'Restaurar esta revisión'
}

export function mensajeConfirmRestaurar(role: AppRole): string {
  if (role === 'integrador') {
    return (
      'Se enviará una solicitud de restauración al administrador del tenant. ' +
      'Esta acción no elimina el historial existente. Si se aprueba, se registrará ' +
      'una nueva transacción con el contenido de esta revisión. ¿Continuar?'
    )
  }
  return (
    'Esta acción no elimina el historial existente. Se registrará una nueva transacción ' +
    'que restaurará el contenido de esta revisión. ¿Continuar?'
  )
}

export function resolverAvisoRestaurar(r: RespuestaMutacionDato): AvisoRestaurar {
  if (r.estado === 'pendiente') return { tipo: 'pendiente' }
  return { tipo: 'confirmado', txId: r.txId }
}
