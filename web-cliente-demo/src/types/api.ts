/** Modelo alineado a `api-middleware/pkg/models/cliente.go` (JSON del backend). */
export interface ClienteApi {
  clienteId: string
  nombre: string
  tipoDocumento: string
  numeroDocumento: string
  fechaAlta: string
  estado: string
  telefono?: string
  email?: string
  /** Nota de negocio (sin FIRMA/actor técnico). */
  notas?: string
  /** Notas crudas del ledger; solo para detectar baja lógica. */
  notasLedger?: string
  /** Metadatos de auditoría / trazabilidad (solo lectura en UI). */
  informacionAuditoria?: string | null
  /** Sistema que originó el registro genérico (por ejemplo, AgroFusion). */
  sistemaOrigen?: string
  /** Proceso de negocio que agrupa eventos relacionados. */
  proceso?: string
  /** Identificador estable para correlacionar registros del mismo proceso. */
  correlacionId?: string
  /** Evento de negocio representado por este registro. */
  evento?: string
  /** Tipo de entidad de negocio declarado en el payload (`entidad.tipo`). */
  entidadTipo?: string
  /** Identificador de entidad de negocio declarado en el payload (`entidad.id`). */
  entidadId?: string
  /** Identificador de lote cuando el payload lo declara de forma inequívoca. */
  loteId?: string
  /** Correlaciones referenciadas en `payload.origenes[]`. */
  origenesCorrelacionIds?: string[]
}

export interface RegistroHistorialClienteApi {
  txId: string
  timestamp: string
  isDelete: boolean
  record?: ClienteApi | null
}

export interface HistorialClienteApi {
  clienteId: string
  operaciones: RegistroHistorialClienteApi[]
}

/** Fila en caché local tras un alta por API (no se envía al backend). */
export type ClienteApiCacheRow = ClienteApi & { _ultimoTxId?: string }

export interface EmitirTokenApi {
  destinatario: string
  monto: number
  codigoToken: string
}

export interface TransferirTokenApi {
  origen: string
  destino: string
  monto: number
  codigoToken: string
}

export interface RespuestaExitoTx {
  ok: boolean
  txId: string
  mensaje: string
  txIdMint?: string
}

export interface RespuestaError {
  ok: boolean
  codigo: string
  mensaje: string
}

/** Respuesta estándar de lectura del middleware (OpenAPI RespuestaLectura). */
export interface RespuestaLectura {
  ok: boolean
  codigo: string
  mensaje: string
  datos: unknown
  payloadDecodificado?: unknown
  payloadRaw?: string
}

export type RespuestaLecturaCliente = RespuestaLectura
