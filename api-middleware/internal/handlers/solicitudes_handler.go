package handlers

// Handlers del flujo de aprobación. Un integrador propone cambios que quedan
// como solicitudes PENDIENTES (ver dato_handler.go). Un admin del mismo tenant
// las consulta y las aprueba (se escribe en la cadena) o las rechaza.

import (
	"api-middleware/internal/aprobaciones"
	"api-middleware/internal/fabric"
	"api-middleware/internal/middleware"
	"api-middleware/internal/notificador"
	"api-middleware/pkg/models"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
)

type entradaResolucion struct {
	Motivo string `json:"motivo"`
}

// ListarSolicitudes devuelve las solicitudes del tenant. Filtro opcional por
// estado con ?estado=pendiente|procesando|aprobada|rechazada|fallida.
func ListarSolicitudes(c *gin.Context) {
	tenantID := middleware.TenantFromContext(c)
	estado := aprobaciones.Estado(strings.TrimSpace(c.Query("estado")))
	items := aprobaciones.Default.Listar(tenantID, estado)
	c.JSON(http.StatusOK, gin.H{
		"ok":          true,
		"codigo":      "CONSULTA_EXITOSA",
		"mensaje":     "Solicitudes del tenant",
		"solicitudes": items,
	})
}

// ConsultarSolicitud devuelve una solicitud por id.
func ConsultarSolicitud(c *gin.Context) {
	tenantID := middleware.TenantFromContext(c)
	id := strings.TrimSpace(c.Param("solicitudId"))
	sol, ok := aprobaciones.Default.Obtener(tenantID, id)
	if !ok {
		c.JSON(http.StatusNotFound, models.RespuestaError{Ok: false, Codigo: "NO_ENCONTRADO", Mensaje: "Solicitud no encontrada"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "solicitud": sol})
}

// AprobarSolicitud: reserva atómica → Fabric → confirma. Solo un admin gana la carrera.
func AprobarSolicitud(c *gin.Context) {
	tenantID := middleware.TenantFromContext(c)
	id := strings.TrimSpace(c.Param("solicitudId"))
	aprobador, _ := actorDesdeContexto(c)

	sol, err := aprobaciones.Default.AdquirirParaProcesar(tenantID, id, aprobador)
	if err != nil {
		if errors.Is(err, aprobaciones.ErrNoEncontrada) {
			c.JSON(http.StatusNotFound, models.RespuestaError{Ok: false, Codigo: "NO_ENCONTRADO", Mensaje: "Solicitud no encontrada"})
			return
		}
		c.JSON(http.StatusConflict, models.RespuestaError{
			Ok: false, Codigo: "SOLICITUD_RESUELTA",
			Mensaje: "La solicitud no está pendiente o ya está siendo procesada",
		})
		return
	}

	res, desde, err := ejecutarOperacionSolicitud(tenantID, sol)
	if err != nil {
		_ = aprobaciones.Default.LiberarProceso(tenantID, id)
		renderErrorOperacion(c, err)
		return
	}

	actualizada, errResolver := aprobaciones.Default.Resolver(tenantID, id, aprobaciones.Aprobada, aprobador, "", res.TxID)
	if errResolver != nil {
		c.JSON(http.StatusConflict, models.RespuestaError{Ok: false, Codigo: "SOLICITUD_RESUELTA", Mensaje: errResolver.Error()})
		return
	}

	fecha := time.Now().UTC().Format(time.RFC3339)
	if actualizada.ResueltaEn != nil {
		fecha = actualizada.ResueltaEn.UTC().Format(time.RFC3339)
	}
	meta := map[string]any{
		"evento":      notificador.EventoSolicitudAprobada,
		"solicitudId": actualizada.ID,
		"operacionId": actualizada.OperacionID,
		"datoId":      actualizada.DatoID,
		"estado":      "aprobada",
		"txId":        res.TxID,
		"fecha":       fecha,
		"operacion":   string(actualizada.Operacion),
	}
	publicarNotificacionConMetadata(c,
		notificador.EventoSolicitudAprobada,
		sol.DatoID,
		res.TxID,
		fmt.Sprintf("Solicitud %s aprobada por %q (op=%s sobre %q)", sol.ID, aprobador, sol.Operacion, sol.DatoID),
		meta,
	)
	publicarNotificacion(c,
		eventoPorOperacion(sol.Operacion),
		sol.DatoID,
		res.TxID,
		fmt.Sprintf("Solicitud %s aprobada por %q (op=%s sobre %q)", sol.ID, aprobador, sol.Operacion, sol.DatoID),
	)
	_ = desde
	c.JSON(http.StatusOK, gin.H{
		"ok":        true,
		"estado":    "aprobada",
		"txId":      res.TxID,
		"mensaje":   "Solicitud aprobada y confirmada en la Blockchain",
		"solicitud": actualizada,
	})
}

// RechazarSolicitud descarta el cambio propuesto sin tocar la cadena.
func RechazarSolicitud(c *gin.Context) {
	tenantID := middleware.TenantFromContext(c)
	id := strings.TrimSpace(c.Param("solicitudId"))

	var in entradaResolucion
	_ = c.ShouldBindJSON(&in)

	aprobador, _ := actorDesdeContexto(c)
	actualizada, err := aprobaciones.Default.Resolver(tenantID, id, aprobaciones.Rechazada, aprobador, strings.TrimSpace(in.Motivo), "")
	if err != nil {
		if errors.Is(err, aprobaciones.ErrNoEncontrada) {
			c.JSON(http.StatusNotFound, models.RespuestaError{Ok: false, Codigo: "NO_ENCONTRADO", Mensaje: "Solicitud no encontrada"})
			return
		}
		if _, ok := aprobaciones.Default.Obtener(tenantID, id); !ok {
			c.JSON(http.StatusNotFound, models.RespuestaError{Ok: false, Codigo: "NO_ENCONTRADO", Mensaje: "Solicitud no encontrada"})
			return
		}
		c.JSON(http.StatusConflict, models.RespuestaError{Ok: false, Codigo: "SOLICITUD_RESUELTA", Mensaje: err.Error()})
		return
	}

	fecha := time.Now().UTC().Format(time.RFC3339)
	if actualizada.ResueltaEn != nil {
		fecha = actualizada.ResueltaEn.UTC().Format(time.RFC3339)
	}
	meta := map[string]any{
		"evento":      notificador.EventoSolicitudRechazada,
		"solicitudId": actualizada.ID,
		"operacionId": actualizada.OperacionID,
		"datoId":      actualizada.DatoID,
		"estado":      "rechazada",
		"txId":        "",
		"fecha":       fecha,
		"motivo":      actualizada.Motivo,
		"operacion":   string(actualizada.Operacion),
	}
	publicarNotificacionConMetadata(c,
		notificador.EventoSolicitudRechazada,
		actualizada.DatoID,
		"",
		fmt.Sprintf("Solicitud %s rechazada por %q", actualizada.ID, aprobador),
		meta,
	)
	publicarNotificacionConMetadata(c,
		notificador.EventoSolicitudResuelta,
		actualizada.DatoID,
		"",
		fmt.Sprintf("Solicitud %s rechazada por %q", actualizada.ID, aprobador),
		meta,
	)
	c.JSON(http.StatusOK, gin.H{
		"ok":        true,
		"estado":    "rechazada",
		"mensaje":   "Solicitud rechazada. No se escribió nada en la Blockchain.",
		"solicitud": actualizada,
	})
}

func ejecutarOperacionSolicitud(tenantID string, sol aprobaciones.Solicitud) (*fabric.SubmitResult, string, error) {
	switch sol.Operacion {
	case aprobaciones.OpCrear:
		res, err := ejecutarCrearOActualizarDato(tenantID, sol.DatoID, sol.TipoDato, sol.Payload)
		return res, "", err
	case aprobaciones.OpActualizar:
		res, err := ejecutarActualizarDato(tenantID, sol.DatoID, sol.TipoDato, sol.Payload)
		return res, "", err
	case aprobaciones.OpEliminar:
		res, err := ejecutarEliminarDato(tenantID, sol.DatoID)
		return res, "", err
	case aprobaciones.OpRestaurar:
		return ejecutarRestaurarDato(tenantID, sol.DatoID, sol.TxIDOrigen)
	default:
		return nil, "", &opError{HTTP: http.StatusInternalServerError, Codigo: "OPERACION_DESCONOCIDA", Mensaje: "Operación de solicitud no soportada"}
	}
}

// ejecutarCrearOActualizarDato: Update solo si ReadDato confirma existencia;
// Create solo si el ledger responde "no encontrado". Otros errores se propagan.
func ejecutarCrearOActualizarDato(tenantID, datoID, tipo string, payload []byte) (*fabric.SubmitResult, error) {
	_, err := fabric.EvaluateTransactionTenant(tenantID, "", "", "ReadDato", strings.TrimSpace(datoID))
	if err == nil {
		return ejecutarActualizarDato(tenantID, datoID, tipo, payload)
	}
	if esErrorLedgerNoEncontrado(err) {
		return ejecutarCrearDato(tenantID, datoID, tipo, payload)
	}
	return nil, err
}

func eventoPorOperacion(op aprobaciones.Operacion) string {
	switch op {
	case aprobaciones.OpCrear:
		return notificador.EventoDatoCreado
	case aprobaciones.OpActualizar:
		return notificador.EventoDatoEditado
	case aprobaciones.OpEliminar:
		return notificador.EventoDatoEliminado
	case aprobaciones.OpRestaurar:
		return notificador.EventoDatoRestaurado
	default:
		return notificador.EventoSolicitudResuelta
	}
}
