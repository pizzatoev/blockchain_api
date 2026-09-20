package handlers

// Handler genérico para el chaincode dato_cc. Está pensado para empresas
// externas (p. ej. Agricultura) que necesitan persistir cualquier estructura
// JSON en su propio canal Fabric de forma inmutable.
//
// El tenant se deduce de la cabecera X-API-Key (ver middleware.XAPIKeyAuth).
// El canal y el chaincode se toman de la configuración del tenant
// (config/tenants.yaml).
//
// Modelo conceptual:
//   {
//     "datoId":   string,       // clave única (obligatoria)
//     "tipo":     string,       // categoría libre (p. ej. "parcela", "cosecha")
//     "payload":  object|array, // JSON libre de negocio
//     "fechaCreacion":      ISO-8601 (rellenado por el chaincode si vacío)
//     "fechaActualizacion": ISO-8601
//   }

import (
	"api-middleware/internal/aprobaciones"
	"api-middleware/internal/fabric"
	"api-middleware/internal/middleware"
	"api-middleware/internal/notificador"
	"api-middleware/pkg/models"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
)

// opError es un error de negocio con código y estado HTTP públicos, usado por
// las funciones de ejecución para que tanto la vía directa (admin) como la vía
// de aprobación devuelvan el mismo mensaje.
type opError struct {
	HTTP    int
	Codigo  string
	Mensaje string
}

func (e *opError) Error() string { return e.Mensaje }

// esIntegrador indica si el actor de la petición tiene rol integrador (debe
// pasar por aprobación). El admin escribe directo; solo_lectura ni llega aquí.
func esIntegrador(c *gin.Context) bool {
	return middleware.RolFromContext(c) == middleware.RoleIntegrador
}

// actorDesdeContexto extrae usuario y nombre del actor desde las cabeceras que
// inyecta el BFF (X-Actor-*).
func actorDesdeContexto(c *gin.Context) (usuario, nombre string) {
	usuario = strings.TrimSpace(c.GetHeader("X-Actor-Username"))
	if usuario == "" {
		usuario = strings.TrimSpace(c.GetHeader("X-Actor-Id"))
	}
	if usuario == "" {
		usuario = "integrador"
	}
	nombre = strings.TrimSpace(c.GetHeader("X-Actor-Name"))
	return usuario, nombre
}

// operacionIDDesdeRequest prioriza la cabecera de negocio X-Operacion-Id.
func operacionIDDesdeRequest(c *gin.Context) string {
	if v := strings.TrimSpace(c.GetHeader("X-Operacion-Id")); v != "" {
		return v
	}
	return strings.TrimSpace(middleware.OperacionIDDesdeContexto(c))
}

// actorRolDesdeContexto lee metadata de auditoría (no autoridad).
func actorRolDesdeContexto(c *gin.Context) string {
	if r := strings.TrimSpace(c.GetHeader("X-Actor-Rol")); r != "" {
		return r
	}
	return strings.TrimSpace(c.GetHeader("X-Actor-Role"))
}

// crearSolicitudPendiente registra una propuesta de cambio y avisa al admin.
// Devuelve alreadyExists / conflict según idempotencia por X-Operacion-Id.
func crearSolicitudPendiente(c *gin.Context, op aprobaciones.Operacion, datoID, tipoDato string, payload json.RawMessage, txOrigen string) (aprobaciones.Solicitud, bool, error) {
	usuario, nombre := actorDesdeContexto(c)
	opID := operacionIDDesdeRequest(c)
	hash := aprobaciones.HashRequest(datoID, tipoDato, payload)
	sol, already, err := aprobaciones.Default.CrearConIdempotencia(aprobaciones.Solicitud{
		Tenant:            middleware.TenantFromContext(c),
		Operacion:         op,
		DatoID:            datoID,
		TipoDato:          tipoDato,
		Payload:           payload,
		OperacionID:       opID,
		TxIDOrigen:        txOrigen,
		Solicitante:       usuario,
		SolicitanteNombre: nombre,
		SolicitanteRol:    actorRolDesdeContexto(c),
		RequestHash:       hash,
	})
	if err != nil || already {
		return sol, already, err
	}
	publicarNotificacion(c,
		notificador.EventoSolicitudCreada,
		datoID,
		"",
		fmt.Sprintf("Solicitud %s (op=%s) sobre %q pendiente de aprobación, creada por %q", sol.ID, op, datoID, usuario),
	)
	return sol, false, nil
}

// responderSolicitudIntegrador responde según el estado real de la solicitud.
// Replay idempotente: si ya fue aprobada/rechazada, no hardcodea "pendiente".
func responderSolicitudPendiente(c *gin.Context, sol aprobaciones.Solicitud, accion string) {
	base := gin.H{
		"ok":          true,
		"solicitudId": sol.ID,
		"operacionId": sol.OperacionID,
		"datoId":      sol.DatoID,
		"operacion":   sol.Operacion,
	}
	switch sol.Estado {
	case aprobaciones.Aprobada:
		base["estado"] = string(aprobaciones.Aprobada)
		base["txId"] = sol.TxIDResultado
		base["mensaje"] = accion + " ya estaba aprobada."
		c.JSON(http.StatusOK, base)
	case aprobaciones.Rechazada:
		base["estado"] = string(aprobaciones.Rechazada)
		base["motivo"] = sol.Motivo
		base["mensaje"] = accion + " ya estaba rechazada."
		c.JSON(http.StatusOK, base)
	case aprobaciones.Fallida:
		base["estado"] = string(aprobaciones.Fallida)
		base["motivo"] = sol.Motivo
		base["mensaje"] = accion + " falló al procesarse."
		c.JSON(http.StatusOK, base)
	default:
		// pendiente / procesando
		base["estado"] = string(sol.Estado)
		if sol.Estado == "" {
			base["estado"] = string(aprobaciones.Pendiente)
		}
		base["mensaje"] = accion + " recibida. Queda PENDIENTE de aprobación por un administrador del tenant."
		c.JSON(http.StatusAccepted, base)
	}
}

var ejecutarOperacionSolicitudAutomatica = ejecutarOperacionSolicitud

// resolverAltaAutomatica conserva la solicitud persistente y su idempotencia,
// pero la confirma sin intervención humana cuando la política del tenant lo permite.
func resolverAltaAutomatica(c *gin.Context, sol aprobaciones.Solicitud) {
	tenantID := middleware.TenantFromContext(c)
	const aprobador = "politica:alta_automatica"

	if sol.Estado != aprobaciones.Pendiente {
		responderSolicitudPendiente(c, sol, "Alta automática")
		return
	}

	adquirida, err := aprobaciones.Default.AdquirirParaProcesar(tenantID, sol.ID, aprobador)
	if err != nil {
		if actual, ok := aprobaciones.Default.Obtener(tenantID, sol.ID); ok {
			responderSolicitudPendiente(c, actual, "Alta automática")
			return
		}
		c.JSON(http.StatusInternalServerError, models.RespuestaError{Ok: false, Codigo: "ERROR_SOLICITUD", Mensaje: "No se pudo adquirir la solicitud automática"})
		return
	}

	res, _, err := ejecutarOperacionSolicitudAutomatica(tenantID, adquirida)
	if err != nil {
		_ = aprobaciones.Default.LiberarProceso(tenantID, sol.ID)
		renderErrorOperacion(c, err)
		return
	}

	actualizada, err := aprobaciones.Default.Resolver(tenantID, sol.ID, aprobaciones.Aprobada, aprobador, "", res.TxID)
	if err != nil {
		c.JSON(http.StatusConflict, models.RespuestaError{Ok: false, Codigo: "SOLICITUD_RESUELTA", Mensaje: err.Error()})
		return
	}

	fecha := time.Now().UTC().Format(time.RFC3339)
	if actualizada.ResueltaEn != nil {
		fecha = actualizada.ResueltaEn.UTC().Format(time.RFC3339)
	}
	meta := map[string]any{
		"evento": notificador.EventoSolicitudAprobada, "solicitudId": actualizada.ID,
		"operacionId": actualizada.OperacionID, "datoId": actualizada.DatoID,
		"estado": "aprobada", "txId": res.TxID, "fecha": fecha,
		"operacion": string(actualizada.Operacion), "modoAprobacion": "automatica",
	}
	publicarNotificacionConMetadata(c, notificador.EventoSolicitudAprobada, actualizada.DatoID, res.TxID,
		fmt.Sprintf("Solicitud %s aprobada automáticamente por política del tenant", actualizada.ID), meta)
	publicarNotificacion(c, notificador.EventoDatoCreado, actualizada.DatoID, res.TxID,
		fmt.Sprintf("Dato %q (tipo=%s) registrado por política automática", actualizada.DatoID, actualizada.TipoDato))

	c.JSON(http.StatusCreated, gin.H{
		"ok": true, "estado": "aprobada", "modoAprobacion": "automatica",
		"solicitudId": actualizada.ID, "operacionId": actualizada.OperacionID,
		"datoId": actualizada.DatoID, "txId": res.TxID,
		"mensaje": "Dato aprobado automáticamente y confirmado en la Blockchain",
	})
}

// ejecutarCrearDato escribe un alta en la cadena (CreateDato).
func ejecutarCrearDato(tenantID, datoID, tipo string, payload json.RawMessage) (*fabric.SubmitResult, error) {
	return fabric.InvokeTransactionWithTxIDTenant(tenantID, "", "", "CreateDato",
		strings.TrimSpace(datoID), strings.TrimSpace(tipo), string(payload))
}

// ejecutarActualizarDato escribe una edición en la cadena (UpdateDato).
func ejecutarActualizarDato(tenantID, datoID, tipo string, payload json.RawMessage) (*fabric.SubmitResult, error) {
	return fabric.InvokeTransactionWithTxIDTenant(tenantID, "", "", "UpdateDato",
		strings.TrimSpace(datoID), strings.TrimSpace(tipo), string(payload))
}

// ejecutarEliminarDato borra del world state (DeleteDato). La historia persiste.
func ejecutarEliminarDato(tenantID, datoID string) (*fabric.SubmitResult, error) {
	return fabric.InvokeTransactionWithTxIDTenant(tenantID, "", "", "DeleteDato", strings.TrimSpace(datoID))
}

type entradaDato struct {
	DatoID  string          `json:"datoId"`
	Tipo    string          `json:"tipo"`
	Payload json.RawMessage `json:"payload"`
}

type entradaRestaurarDato struct {
	TxID string `json:"txId"`
}

type historialDatoEntry struct {
	TxID      string          `json:"txId"`
	Timestamp string          `json:"timestamp"`
	IsDelete  bool            `json:"isDelete"`
	Record    json.RawMessage `json:"record"`
}

func validarEntradaDato(e entradaDato) error {
	if strings.TrimSpace(e.DatoID) == "" {
		return errors.New("datoId es obligatorio")
	}
	if strings.TrimSpace(e.Tipo) == "" {
		return errors.New("tipo es obligatorio")
	}
	if len(e.Payload) == 0 {
		return errors.New("payload es obligatorio (objeto o arreglo JSON)")
	}
	if !json.Valid(e.Payload) {
		return errors.New("payload no es JSON válido")
	}
	return nil
}

func buscarRevisionHistorial(entries []historialDatoEntry, txID string) *historialDatoEntry {
	needle := strings.TrimSpace(txID)
	if needle == "" {
		return nil
	}
	for i := range entries {
		if strings.TrimSpace(entries[i].TxID) == needle {
			return &entries[i]
		}
	}
	return nil
}

func inyectarMetaRestauracion(payload json.RawMessage, desdeTxID string) (json.RawMessage, error) {
	var m map[string]interface{}
	if err := json.Unmarshal(payload, &m); err != nil {
		return nil, err
	}
	meta, ok := m["_baasMeta"].(map[string]interface{})
	if !ok || meta == nil {
		meta = map[string]interface{}{}
	}
	meta["restauradoDesdeTxId"] = strings.TrimSpace(desdeTxID)
	meta["restauradoEn"] = time.Now().UTC().Format(time.RFC3339)
	m["_baasMeta"] = meta
	return json.Marshal(m)
}

// CrearDato registra un nuevo activo genérico.
// Admin: escribe CreateDato en cadena (201).
// Integrador: crea solicitud pendiente (202); no escribe en Fabric hasta aprobación.
func CrearDato(c *gin.Context) {
	var in entradaDato
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, models.RespuestaError{Ok: false, Codigo: "VALIDACION", Mensaje: "JSON inválido: " + err.Error()})
		return
	}
	if err := validarEntradaDato(in); err != nil {
		c.JSON(http.StatusBadRequest, models.RespuestaError{Ok: false, Codigo: "VALIDACION", Mensaje: err.Error()})
		return
	}
	datoID := strings.TrimSpace(in.DatoID)
	tipo := strings.TrimSpace(in.Tipo)

	if esIntegrador(c) {
		sol, already, err := crearSolicitudPendiente(c, aprobaciones.OpCrear, datoID, tipo, in.Payload, "")
		if err != nil {
			if errors.Is(err, aprobaciones.ErrConflictoOperacion) {
				c.JSON(http.StatusConflict, models.RespuestaError{
					Ok: false, Codigo: "CONFLICTO_OPERACION",
					Mensaje: "X-Operacion-Id ya fue usado con un payload distinto",
				})
				return
			}
			c.JSON(http.StatusInternalServerError, models.RespuestaError{Ok: false, Codigo: "ERROR_SOLICITUD", Mensaje: "No se pudo registrar la solicitud pendiente"})
			return
		}
		_ = already
		if operacionIDDesdeRequest(c) != "" && middleware.PermiteAltaAutomatica(c, tipo) {
			resolverAltaAutomatica(c, sol)
			return
		}
		responderSolicitudPendiente(c, sol, "Alta")
		return
	}

	tenantID := middleware.TenantFromContext(c)
	res, err := ejecutarCrearDato(tenantID, datoID, tipo, in.Payload)
	if err != nil {
		st, cod, pub := clasificarErrorFabric(err)
		c.JSON(st, models.RespuestaError{Ok: false, Codigo: cod, Mensaje: pub})
		return
	}
	publicarNotificacion(c,
		notificador.EventoDatoCreado,
		datoID,
		res.TxID,
		fmt.Sprintf("Dato %q (tipo=%s) registrado", datoID, tipo),
	)

	c.JSON(http.StatusCreated, models.RespuestaExitoTx{
		Ok:      true,
		TxId:    res.TxID,
		Mensaje: "Dato registrado correctamente en la Blockchain",
	})
}

// ListarDatos devuelve todos los datos del canal del tenant (GetAllDatos).
func ListarDatos(c *gin.Context) {
	tenantID := middleware.TenantFromContext(c)
	raw, err := fabric.EvaluateTransactionTenant(tenantID, "", "", "GetAllDatos")
	if err != nil {
		st, cod, pub := clasificarErrorFabric(err)
		c.JSON(st, models.RespuestaError{Ok: false, Codigo: cod, Mensaje: pub})
		return
	}
	c.JSON(http.StatusOK, respuestaLecturaFabric(c, raw, "Listado de datos del canal del tenant"))
}

// ConsultarDato obtiene un dato por su id (ReadDato).
func ConsultarDato(c *gin.Context) {
	id := strings.TrimSpace(c.Param("datoId"))
	if id == "" {
		c.JSON(http.StatusBadRequest, models.RespuestaError{Ok: false, Codigo: "VALIDACION", Mensaje: "datoId vacío"})
		return
	}
	tenantID := middleware.TenantFromContext(c)
	raw, err := fabric.EvaluateTransactionTenant(tenantID, "", "", "ReadDato", id)
	if err != nil {
		st, cod, pub := clasificarErrorFabric(err)
		c.JSON(st, models.RespuestaError{Ok: false, Codigo: cod, Mensaje: pub})
		return
	}
	c.JSON(http.StatusOK, respuestaLecturaFabric(c, raw, "Dato consultado"))
}

// ActualizarDato modifica un dato existente (UpdateDato).
func ActualizarDato(c *gin.Context) {
	id := strings.TrimSpace(c.Param("datoId"))
	if id == "" {
		c.JSON(http.StatusBadRequest, models.RespuestaError{Ok: false, Codigo: "VALIDACION", Mensaje: "datoId vacío"})
		return
	}
	var in entradaDato
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, models.RespuestaError{Ok: false, Codigo: "VALIDACION", Mensaje: "JSON inválido: " + err.Error()})
		return
	}
	if in.DatoID == "" {
		in.DatoID = id
	}
	if in.DatoID != id {
		c.JSON(http.StatusBadRequest, models.RespuestaError{Ok: false, Codigo: "VALIDACION", Mensaje: "el datoId del path y el cuerpo no coinciden"})
		return
	}
	if err := validarEntradaDato(in); err != nil {
		c.JSON(http.StatusBadRequest, models.RespuestaError{Ok: false, Codigo: "VALIDACION", Mensaje: err.Error()})
		return
	}
	tipo := strings.TrimSpace(in.Tipo)

	if esIntegrador(c) {
		tenantID := middleware.TenantFromContext(c)
		rawActual, errRead := fabric.EvaluateTransactionTenant(tenantID, "", "", "ReadDato", id)
		if errRead != nil {
			st, cod, pub := clasificarErrorFabric(errRead)
			c.JSON(st, models.RespuestaError{Ok: false, Codigo: cod, Mensaje: pub})
			return
		}
		actual, errPayload := payloadNegocioDesdeReadDato(rawActual)
		if errPayload != nil {
			c.JSON(http.StatusInternalServerError, models.RespuestaError{Ok: false, Codigo: "ERROR_FORMATO", Mensaje: "No se pudo leer el estado actual del dato"})
			return
		}
		nuevo, errNuevo := extraerPayloadNegocio(in.Payload)
		if errNuevo != nil {
			c.JSON(http.StatusBadRequest, models.RespuestaError{Ok: false, Codigo: "VALIDACION", Mensaje: "Payload inválido: " + errNuevo.Error()})
			return
		}
		if !esAppendOnly(actual, nuevo) {
			sol, _, errSol := crearSolicitudPendiente(c, aprobaciones.OpActualizar, id, tipo, in.Payload, "")
			if errSol != nil {
				if errors.Is(errSol, aprobaciones.ErrConflictoOperacion) {
					c.JSON(http.StatusConflict, models.RespuestaError{Ok: false, Codigo: "CONFLICTO_OPERACION", Mensaje: "X-Operacion-Id ya fue usado con un payload distinto"})
					return
				}
				c.JSON(http.StatusInternalServerError, models.RespuestaError{Ok: false, Codigo: "ERROR_SOLICITUD", Mensaje: "No se pudo registrar la solicitud pendiente"})
				return
			}
			responderSolicitudPendiente(c, sol, "Edición")
			return
		}
	}

	tenantID := middleware.TenantFromContext(c)
	res, err := ejecutarActualizarDato(tenantID, id, tipo, in.Payload)
	if err != nil {
		st, cod, pub := clasificarErrorFabric(err)
		c.JSON(st, models.RespuestaError{Ok: false, Codigo: cod, Mensaje: pub})
		return
	}
	publicarNotificacion(c,
		notificador.EventoDatoEditado,
		id,
		res.TxID,
		fmt.Sprintf("Dato %q (tipo=%s) editado", id, tipo),
	)

	c.JSON(http.StatusOK, models.RespuestaExitoTx{
		Ok:      true,
		TxId:    res.TxID,
		Mensaje: "Dato actualizado correctamente",
	})
}

// EliminarDato da de baja un dato (DeleteDato). El integrador lo propone; el
// admin lo confirma (directo o aprobando la solicitud).
func EliminarDato(c *gin.Context) {
	id := strings.TrimSpace(c.Param("datoId"))
	if id == "" {
		c.JSON(http.StatusBadRequest, models.RespuestaError{Ok: false, Codigo: "VALIDACION", Mensaje: "datoId vacío"})
		return
	}

	if esIntegrador(c) {
		sol, _, errSol := crearSolicitudPendiente(c, aprobaciones.OpEliminar, id, "", nil, "")
		if errSol != nil {
			if errors.Is(errSol, aprobaciones.ErrConflictoOperacion) {
				c.JSON(http.StatusConflict, models.RespuestaError{Ok: false, Codigo: "CONFLICTO_OPERACION", Mensaje: "X-Operacion-Id ya fue usado con un payload distinto"})
				return
			}
			c.JSON(http.StatusInternalServerError, models.RespuestaError{Ok: false, Codigo: "ERROR_SOLICITUD", Mensaje: "No se pudo registrar la solicitud pendiente"})
			return
		}
		responderSolicitudPendiente(c, sol, "Baja")
		return
	}

	tenantID := middleware.TenantFromContext(c)
	res, err := ejecutarEliminarDato(tenantID, id)
	if err != nil {
		st, cod, pub := clasificarErrorFabric(err)
		c.JSON(st, models.RespuestaError{Ok: false, Codigo: cod, Mensaje: pub})
		return
	}
	publicarNotificacion(c,
		notificador.EventoDatoEliminado,
		id,
		res.TxID,
		fmt.Sprintf("Dato %q eliminado del ledger", id),
	)

	c.JSON(http.StatusOK, models.RespuestaExitoTx{
		Ok:      true,
		TxId:    res.TxID,
		Mensaje: "Dato eliminado del ledger",
	})
}

// RestaurarDato restaura una revisión histórica como un NUEVO bloque (rollback lógico).
//
// Flujo:
//  1. Lee GetDatoHistory(datoId)
//  2. Busca la revisión solicitada por txId
//  3. Toma su record y lo vuelve a escribir con CreateDato/UpdateDato
//
// No modifica ni elimina bloques previos: la cadena permanece inmutable.
func RestaurarDato(c *gin.Context) {
	id := strings.TrimSpace(c.Param("datoId"))
	if id == "" {
		c.JSON(http.StatusBadRequest, models.RespuestaError{Ok: false, Codigo: "VALIDACION", Mensaje: "datoId vacío"})
		return
	}
	var in entradaRestaurarDato
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, models.RespuestaError{Ok: false, Codigo: "VALIDACION", Mensaje: "JSON inválido: " + err.Error()})
		return
	}
	in.TxID = strings.TrimSpace(in.TxID)
	if in.TxID == "" {
		c.JSON(http.StatusBadRequest, models.RespuestaError{Ok: false, Codigo: "VALIDACION", Mensaje: "txId es obligatorio para restaurar"})
		return
	}

	if esIntegrador(c) {
		sol, _, errSol := crearSolicitudPendiente(c, aprobaciones.OpRestaurar, id, "", nil, in.TxID)
		if errSol != nil {
			if errors.Is(errSol, aprobaciones.ErrConflictoOperacion) {
				c.JSON(http.StatusConflict, models.RespuestaError{Ok: false, Codigo: "CONFLICTO_OPERACION", Mensaje: "X-Operacion-Id ya fue usado con un payload distinto"})
				return
			}
			c.JSON(http.StatusInternalServerError, models.RespuestaError{Ok: false, Codigo: "ERROR_SOLICITUD", Mensaje: "No se pudo registrar la solicitud pendiente"})
			return
		}
		responderSolicitudPendiente(c, sol, "Restauración")
		return
	}

	tenantID := middleware.TenantFromContext(c)
	res, desde, err := ejecutarRestaurarDato(tenantID, id, in.TxID)
	if err != nil {
		renderErrorOperacion(c, err)
		return
	}

	publicarNotificacion(c,
		notificador.EventoDatoRestaurado,
		id,
		res.TxID,
		fmt.Sprintf("Dato %q restaurado desde txId=%s", id, desde),
	)

	c.JSON(http.StatusOK, gin.H{
		"ok":                  true,
		"txId":                res.TxID,
		"mensaje":             "Dato restaurado correctamente como una nueva revisión",
		"restauradoDesdeTxId": desde,
	})
}

// renderErrorOperacion traduce un error de ejecución a respuesta HTTP. Si es un
// opError usa su código/estado; en otro caso lo clasifica como error de Fabric.
func renderErrorOperacion(c *gin.Context, err error) {
	var oe *opError
	if errors.As(err, &oe) {
		c.JSON(oe.HTTP, models.RespuestaError{Ok: false, Codigo: oe.Codigo, Mensaje: oe.Mensaje})
		return
	}
	st, cod, pub := clasificarErrorFabric(err)
	c.JSON(st, models.RespuestaError{Ok: false, Codigo: cod, Mensaje: pub})
}

// ejecutarRestaurarDato implementa el rollback inmutable: lee el historial,
// localiza la revisión por txId y la re-escribe como un NUEVO bloque
// (Update si el dato existe, Create si fue eliminado). No altera la cadena.
// Devuelve el resultado de la tx, el txId de origen y, en errores de negocio,
// un *opError con código/estado público.
func ejecutarRestaurarDato(tenantID, id, txOrigen string) (*fabric.SubmitResult, string, error) {
	rawHist, err := fabric.EvaluateTransactionTenant(tenantID, "", "", "GetDatoHistory", id)
	if err != nil {
		return nil, "", err
	}

	var historial []historialDatoEntry
	if err := json.Unmarshal(rawHist, &historial); err != nil {
		return nil, "", &opError{HTTP: http.StatusInternalServerError, Codigo: "ERROR_FORMATO", Mensaje: "No se pudo interpretar el historial del dato"}
	}

	rev := buscarRevisionHistorial(historial, txOrigen)
	if rev == nil {
		return nil, "", &opError{HTTP: http.StatusNotFound, Codigo: "REVISION_NO_ENCONTRADA", Mensaje: "No existe una revisión con ese txId para este dato"}
	}
	if rev.IsDelete || len(rev.Record) == 0 {
		return nil, "", &opError{HTTP: http.StatusBadRequest, Codigo: "REVISION_NO_RESTAURABLE", Mensaje: "La revisión seleccionada corresponde a una eliminación y no puede restaurarse"}
	}

	var dato entradaDato
	if err := json.Unmarshal(rev.Record, &dato); err != nil {
		return nil, "", &opError{HTTP: http.StatusInternalServerError, Codigo: "ERROR_FORMATO", Mensaje: "El bloque histórico no contiene un dato válido para restaurar"}
	}
	if strings.TrimSpace(dato.DatoID) == "" {
		dato.DatoID = id
	}
	if strings.TrimSpace(dato.DatoID) != id {
		return nil, "", &opError{HTTP: http.StatusBadRequest, Codigo: "VALIDACION", Mensaje: "La revisión seleccionada no pertenece al dato indicado en la ruta"}
	}
	if err := validarEntradaDato(dato); err != nil {
		return nil, "", &opError{HTTP: http.StatusBadRequest, Codigo: "VALIDACION", Mensaje: "Revisión no restaurable: " + err.Error()}
	}

	payloadConMeta, err := inyectarMetaRestauracion(dato.Payload, txOrigen)
	if err != nil {
		return nil, "", &opError{HTTP: http.StatusInternalServerError, Codigo: "ERROR_FORMATO", Mensaje: "No se pudo marcar la restauración en el payload"}
	}
	dato.Payload = payloadConMeta

	// Si el registro existe en world-state: Update. Si no existe: Create.
	_, err = fabric.EvaluateTransactionTenant(tenantID, "", "", "ReadDato", id)
	existeActual := err == nil
	if err != nil && !esErrorLedgerNoEncontrado(err) {
		return nil, "", err
	}

	var res *fabric.SubmitResult
	if existeActual {
		res, err = ejecutarActualizarDato(tenantID, id, dato.Tipo, dato.Payload)
	} else {
		res, err = ejecutarCrearDato(tenantID, id, dato.Tipo, dato.Payload)
	}
	if err != nil {
		return nil, "", err
	}
	return res, txOrigen, nil
}

func metaRestauracionDesdeRecord(record interface{}) string {
	if record == nil {
		return ""
	}
	var rec map[string]interface{}
	switch v := record.(type) {
	case map[string]interface{}:
		rec = v
	case string:
		if err := json.Unmarshal([]byte(strings.TrimSpace(v)), &rec); err != nil {
			return ""
		}
	default:
		b, err := json.Marshal(record)
		if err != nil {
			return ""
		}
		if err := json.Unmarshal(b, &rec); err != nil {
			return ""
		}
	}
	payloadRaw, ok := rec["payload"]
	if !ok {
		payloadRaw = rec["payloadDecodificado"]
	}
	var payload map[string]interface{}
	switch p := payloadRaw.(type) {
	case map[string]interface{}:
		payload = p
	case string:
		if err := json.Unmarshal([]byte(strings.TrimSpace(p)), &payload); err != nil {
			return ""
		}
	default:
		return ""
	}
	meta, ok := payload["_baasMeta"].(map[string]interface{})
	if !ok || meta == nil {
		return ""
	}
	tx, _ := meta["restauradoDesdeTxId"].(string)
	return strings.TrimSpace(tx)
}

func enriquecerHistorialDatosConRestauracion(datos interface{}) interface{} {
	slice, ok := datos.([]interface{})
	if !ok {
		return datos
	}
	for _, el := range slice {
		entry, ok := el.(map[string]interface{})
		if !ok {
			continue
		}
		if tx := metaRestauracionDesdeRecord(entry["record"]); tx != "" {
			entry["restauradoDesdeTxId"] = tx
		}
	}
	return slice
}

// ConsultarHistorialDato devuelve el historial inmutable (GetDatoHistory → GetHistoryForKey).
func ConsultarHistorialDato(c *gin.Context) {
	id := strings.TrimSpace(c.Param("datoId"))
	if id == "" {
		c.JSON(http.StatusBadRequest, models.RespuestaError{Ok: false, Codigo: "VALIDACION", Mensaje: "datoId vacío"})
		return
	}
	tenantID := middleware.TenantFromContext(c)
	raw, err := fabric.EvaluateTransactionTenant(tenantID, "", "", "GetDatoHistory", id)
	if err != nil {
		st, cod, pub := clasificarErrorFabric(err)
		c.JSON(st, models.RespuestaError{Ok: false, Codigo: cod, Mensaje: pub})
		return
	}
	resp := respuestaLecturaFabric(c, raw, "Historial inmutable del dato")
	if resp.Datos != nil {
		resp.Datos = enriquecerHistorialDatosConRestauracion(resp.Datos)
	}
	c.JSON(http.StatusOK, resp)
}
