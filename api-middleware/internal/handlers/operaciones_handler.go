package handlers

import (
	"api-middleware/internal/aprobaciones"
	"api-middleware/internal/middleware"
	"api-middleware/pkg/models"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
)

// ConsultarOperacion devuelve el estado de una operación idempotente por X-Operacion-Id.
func ConsultarOperacion(c *gin.Context) {
	tenantID := middleware.TenantFromContext(c)
	opID := strings.TrimSpace(c.Param("operacionId"))
	if opID == "" {
		c.JSON(http.StatusBadRequest, models.RespuestaError{Ok: false, Codigo: "VALIDACION", Mensaje: "operacionId vacío"})
		return
	}
	sol, ok := aprobaciones.Default.ObtenerPorOperacionID(tenantID, opID)
	if !ok {
		c.JSON(http.StatusNotFound, models.RespuestaError{Ok: false, Codigo: "NO_ENCONTRADO", Mensaje: "Operación no encontrada"})
		return
	}
	fecha := sol.CreadaEn.UTC().Format(time.RFC3339)
	if sol.ResueltaEn != nil {
		fecha = sol.ResueltaEn.UTC().Format(time.RFC3339)
	}
	c.JSON(http.StatusOK, gin.H{
		"ok":          true,
		"solicitudId": sol.ID,
		"operacionId": sol.OperacionID,
		"datoId":      sol.DatoID,
		"estado":      sol.Estado,
		"txId":        sol.TxIDResultado,
		"motivo":      sol.Motivo,
		"operacion":   sol.Operacion,
		"fecha":       fecha,
	})
}

// Healthz responde liveness sin autenticación.
func Healthz(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{"ok": true, "status": "up"})
}
