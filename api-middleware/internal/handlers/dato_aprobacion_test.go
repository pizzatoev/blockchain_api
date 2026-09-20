package handlers

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"api-middleware/internal/aprobaciones"
	"api-middleware/internal/fabric"
	"api-middleware/internal/middleware"

	"github.com/gin-gonic/gin"
)

func TestCrearDato_integrador_creaSolicitudPendiente_sinEscribirFabric(t *testing.T) {
	gin.SetMode(gin.TestMode)
	aprobaciones.Default = aprobaciones.NewStore()

	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)

	const tenant = "tenant-test-integrador"
	c.Set(middleware.ContextAPIRole, middleware.RoleIntegrador)
	c.Set(middleware.ContextAPITenant, tenant)

	datoID := "agrofusion:certificacion-campo:lote:42"
	body := `{"datoId":"` + datoID + `","tipo":"certificacion_lote_campo","payload":{"schemaVersion":"1.0","loteId":42}}`
	c.Request, _ = http.NewRequest(http.MethodPost, "/datos", bytes.NewBufferString(body))
	c.Request.Header.Set("Content-Type", "application/json")
	c.Request.Header.Set("X-Actor-Username", "integrador-ana")
	c.Request.Header.Set("X-Actor-Id", "7")
	c.Request.Header.Set("X-Actor-Rol", "jefe_agricultor")
	c.Request.Header.Set("X-Operacion-Id", "agrofusion-cert-15-v1")

	CrearDato(c)

	if w.Code != http.StatusAccepted {
		t.Fatalf("esperado 202 pendiente, obtuvo %d: %s", w.Code, w.Body.String())
	}
	var resp map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	if resp["estado"] != "pendiente" {
		t.Fatalf("estado=%v", resp["estado"])
	}
	if _, hasTx := resp["txId"]; hasTx {
		t.Fatalf("integrador no debe recibir txId en 202: %v", resp)
	}
	solID, _ := resp["solicitudId"].(string)
	sol, ok := aprobaciones.Default.Obtener(tenant, solID)
	if !ok || sol.Estado != aprobaciones.Pendiente {
		t.Fatalf("solicitud no persistida: ok=%v sol=%+v", ok, sol)
	}
	// Sin gateway Fabric: si se hubiera intentado CreateDato, fallaría 5xx.
	// El 202 + ausencia de txId demuestra SOLICITAR != REGISTRAR.
}

func TestCrearDato_integrador_idempotenciaYConflicto(t *testing.T) {
	gin.SetMode(gin.TestMode)
	aprobaciones.Default = aprobaciones.NewStore()
	const tenant = "tenant-idem"
	const opID = "op-idem-1"
	body1 := `{"datoId":"D-1","tipo":"t","payload":{"a":1}}`

	post := func(body, op string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Set(middleware.ContextAPIRole, middleware.RoleIntegrador)
		c.Set(middleware.ContextAPITenant, tenant)
		c.Request, _ = http.NewRequest(http.MethodPost, "/datos", bytes.NewBufferString(body))
		c.Request.Header.Set("Content-Type", "application/json")
		c.Request.Header.Set("X-Operacion-Id", op)
		CrearDato(c)
		return w
	}

	w1 := post(body1, opID)
	if w1.Code != http.StatusAccepted {
		t.Fatalf("1er post: %d %s", w1.Code, w1.Body.String())
	}
	var r1 map[string]any
	_ = json.Unmarshal(w1.Body.Bytes(), &r1)
	id1 := r1["solicitudId"]

	w2 := post(body1, opID)
	if w2.Code != http.StatusAccepted {
		t.Fatalf("2do post mismo body: %d", w2.Code)
	}
	var r2 map[string]any
	_ = json.Unmarshal(w2.Body.Bytes(), &r2)
	if r2["solicitudId"] != id1 {
		t.Fatalf("idempotencia falló: %v vs %v", id1, r2["solicitudId"])
	}

	w3 := post(`{"datoId":"D-1","tipo":"t","payload":{"a":2}}`, opID)
	if w3.Code != http.StatusConflict {
		t.Fatalf("conflicto esperado 409, got %d %s", w3.Code, w3.Body.String())
	}
}

func TestCrearDato_integrador_altaAutomaticaPermitida(t *testing.T) {
	gin.SetMode(gin.TestMode)
	aprobaciones.Default = aprobaciones.NewStore()
	original := ejecutarOperacionSolicitudAutomatica
	ejecutarOperacionSolicitudAutomatica = func(tenantID string, sol aprobaciones.Solicitud) (*fabric.SubmitResult, string, error) {
		if tenantID != "agricultura" || sol.TipoDato != "lote_creado" {
			t.Fatalf("solicitud automática inesperada: tenant=%s sol=%+v", tenantID, sol)
		}
		return &fabric.SubmitResult{TxID: "tx-auto-123"}, "", nil
	}
	defer func() { ejecutarOperacionSolicitudAutomatica = original }()

	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Set(middleware.ContextAPIRole, middleware.RoleIntegrador)
	c.Set(middleware.ContextAPITenant, "agricultura")
	c.Set(middleware.ContextAPIAltasAutomaticas, []string{"lote_creado", "siembra_registrada"})
	c.Request, _ = http.NewRequest(http.MethodPost, "/datos", bytes.NewBufferString(
		`{"datoId":"AF-EVT-LOTE-42-CREADO","tipo":"lote_creado","payload":{"evento":"lote_creado"}}`,
	))
	c.Request.Header.Set("Content-Type", "application/json")
	c.Request.Header.Set("X-Operacion-Id", "agrofusion.lote_creado.42.v1.hash")

	CrearDato(c)

	if w.Code != http.StatusCreated {
		t.Fatalf("esperado 201 automático, obtuvo %d: %s", w.Code, w.Body.String())
	}
	var resp map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	if resp["estado"] != "aprobada" || resp["modoAprobacion"] != "automatica" || resp["txId"] != "tx-auto-123" {
		t.Fatalf("respuesta automática inesperada: %v", resp)
	}
	sol, ok := aprobaciones.Default.ObtenerPorOperacionID("agricultura", "agrofusion.lote_creado.42.v1.hash")
	if !ok || sol.Estado != aprobaciones.Aprobada || sol.ResueltaPor != "politica:alta_automatica" || sol.TxIDResultado != "tx-auto-123" {
		t.Fatalf("solicitud automática no quedó auditada: ok=%v sol=%+v", ok, sol)
	}
}

func TestCrearDato_integrador_tipoCriticoPermanecePendiente(t *testing.T) {
	gin.SetMode(gin.TestMode)
	aprobaciones.Default = aprobaciones.NewStore()

	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Set(middleware.ContextAPIRole, middleware.RoleIntegrador)
	c.Set(middleware.ContextAPITenant, "agricultura")
	c.Set(middleware.ContextAPIAltasAutomaticas, []string{"lote_creado", "siembra_registrada"})
	c.Request, _ = http.NewRequest(http.MethodPost, "/datos", bytes.NewBufferString(
		`{"datoId":"AF-CERT-42","tipo":"certificacion_lote","payload":{"evento":"certificacion_lote"}}`,
	))
	c.Request.Header.Set("Content-Type", "application/json")
	c.Request.Header.Set("X-Operacion-Id", "agrofusion.certificacion_lote.42.v2.hash")

	CrearDato(c)

	if w.Code != http.StatusAccepted {
		t.Fatalf("certificación debe quedar pendiente (202), obtuvo %d: %s", w.Code, w.Body.String())
	}
	var resp map[string]any
	_ = json.Unmarshal(w.Body.Bytes(), &resp)
	if resp["estado"] != "pendiente" {
		t.Fatalf("estado=%v", resp["estado"])
	}
}

func TestCrearDato_integrador_altaAutomaticaRequiereOperacionID(t *testing.T) {
	gin.SetMode(gin.TestMode)
	aprobaciones.Default = aprobaciones.NewStore()

	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Set(middleware.ContextAPIRole, middleware.RoleIntegrador)
	c.Set(middleware.ContextAPITenant, "agricultura")
	c.Set(middleware.ContextAPIAltasAutomaticas, []string{"lote_creado"})
	c.Request, _ = http.NewRequest(http.MethodPost, "/datos", bytes.NewBufferString(
		`{"datoId":"AF-EVT-LOTE-43-CREADO","tipo":"lote_creado","payload":{"evento":"lote_creado"}}`,
	))
	c.Request.Header.Set("Content-Type", "application/json")

	CrearDato(c)

	if w.Code != http.StatusAccepted {
		t.Fatalf("sin X-Operacion-Id debe quedar pendiente (202), obtuvo %d: %s", w.Code, w.Body.String())
	}
}

func TestCrearDato_integrador_validacion(t *testing.T) {
	gin.SetMode(gin.TestMode)
	aprobaciones.Default = aprobaciones.NewStore()
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)

	c.Set(middleware.ContextAPIRole, middleware.RoleIntegrador)
	c.Set(middleware.ContextAPITenant, "tenant-test-validacion")

	body := `{"datoId":"DATO-2","tipo":"expediente"}` // falta payload
	c.Request, _ = http.NewRequest(http.MethodPost, "/datos", bytes.NewBufferString(body))
	c.Request.Header.Set("Content-Type", "application/json")

	CrearDato(c)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("esperado 400 por validación, obtuvo %d: %s", w.Code, w.Body.String())
	}
}

func TestConsultarOperacion(t *testing.T) {
	gin.SetMode(gin.TestMode)
	store := aprobaciones.NewStore()
	aprobaciones.Default = store
	sol, _, err := store.CrearConIdempotencia(aprobaciones.Solicitud{
		Tenant: "t1", Operacion: aprobaciones.OpCrear, DatoID: "D-9",
		OperacionID: "op-9", Payload: json.RawMessage(`{"x":1}`), Solicitante: "ana",
		RequestHash: aprobaciones.HashRequest("D-9", "", json.RawMessage(`{"x":1}`)),
	})
	if err != nil {
		t.Fatal(err)
	}

	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Set(middleware.ContextAPITenant, "t1")
	c.Params = gin.Params{{Key: "operacionId", Value: "op-9"}}
	c.Request, _ = http.NewRequest(http.MethodGet, "/operaciones/op-9", nil)
	ConsultarOperacion(c)
	if w.Code != http.StatusOK {
		t.Fatalf("got %d %s", w.Code, w.Body.String())
	}
	var resp map[string]any
	_ = json.Unmarshal(w.Body.Bytes(), &resp)
	if resp["solicitudId"] != sol.ID || resp["estado"] != "pendiente" {
		t.Fatalf("resp=%v", resp)
	}
}
