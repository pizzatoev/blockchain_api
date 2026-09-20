package aprobaciones

import (
	"encoding/json"
	"errors"
	"path/filepath"
	"sync"
	"testing"
)

func TestCrearListarAislaPorTenant(t *testing.T) {
	s := NewStore()
	s.Crear(Solicitud{Tenant: "agricultura", Operacion: OpCrear, DatoID: "P-1", Solicitante: "ana"})
	s.Crear(Solicitud{Tenant: "salud", Operacion: OpCrear, DatoID: "H-1", Solicitante: "beto"})

	agro := s.Listar("agricultura", "")
	if len(agro) != 1 || agro[0].DatoID != "P-1" {
		t.Fatalf("agricultura debe ver solo su solicitud, got %+v", agro)
	}
	salud := s.Listar("salud", "")
	if len(salud) != 1 || salud[0].DatoID != "H-1" {
		t.Fatalf("salud debe ver solo su solicitud, got %+v", salud)
	}
}

func TestResolverSoloUnaVezTrasAdquirir(t *testing.T) {
	s := NewStore()
	sol := s.Crear(Solicitud{Tenant: "agricultura", Operacion: OpActualizar, DatoID: "P-1", Solicitante: "ana"})
	if _, err := s.AdquirirParaProcesar("agricultura", sol.ID, "admin"); err != nil {
		t.Fatal(err)
	}

	aprobada, err := s.Resolver("agricultura", sol.ID, Aprobada, "admin", "", "tx-123")
	if err != nil {
		t.Fatalf("primera resolución no debe fallar: %v", err)
	}
	if aprobada.Estado != Aprobada || aprobada.TxIDResultado != "tx-123" {
		t.Fatalf("estado/tx incorrectos: %+v", aprobada)
	}

	if _, err := s.AdquirirParaProcesar("agricultura", sol.ID, "admin2"); err == nil {
		t.Fatalf("no se debe poder adquirir dos veces")
	}
}

func TestAdquirirConcurrenteSoloUnoGana(t *testing.T) {
	s := NewStore()
	sol := s.Crear(Solicitud{Tenant: "t", Operacion: OpCrear, DatoID: "D", Solicitante: "ana"})

	var wg sync.WaitGroup
	wins := make(chan string, 8)
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func(who string) {
			defer wg.Done()
			if _, err := s.AdquirirParaProcesar("t", sol.ID, who); err == nil {
				wins <- who
			}
		}(string(rune('a' + i)))
	}
	wg.Wait()
	close(wins)
	n := 0
	for range wins {
		n++
	}
	if n != 1 {
		t.Fatalf("exactamente un adquirente debe ganar, got %d", n)
	}
	got, _ := s.Obtener("t", sol.ID)
	if got.Estado != Procesando {
		t.Fatalf("estado=%s", got.Estado)
	}
}

func TestResolverRespetaTenant(t *testing.T) {
	s := NewStore()
	sol := s.Crear(Solicitud{Tenant: "agricultura", Operacion: OpEliminar, DatoID: "P-9", Solicitante: "ana"})
	if _, err := s.AdquirirParaProcesar("salud", sol.ID, "admin-salud"); err == nil {
		t.Fatalf("un tenant no debe poder adquirir solicitudes de otro")
	}
}

func TestListarFiltraPorEstado(t *testing.T) {
	s := NewStore()
	a := s.Crear(Solicitud{Tenant: "t", Operacion: OpCrear, DatoID: "1"})
	s.Crear(Solicitud{Tenant: "t", Operacion: OpCrear, DatoID: "2"})
	if _, err := s.AdquirirParaProcesar("t", a.ID, "admin"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Resolver("t", a.ID, Aprobada, "admin", "", "tx"); err != nil {
		t.Fatal(err)
	}
	if got := s.Listar("t", Pendiente); len(got) != 1 {
		t.Fatalf("esperaba 1 pendiente, got %d", len(got))
	}
	if got := s.Listar("t", Aprobada); len(got) != 1 {
		t.Fatalf("esperaba 1 aprobada, got %d", len(got))
	}
}

func TestIdempotenciaMemoria(t *testing.T) {
	s := NewStore()
	payload := json.RawMessage(`{"a":1}`)
	in := Solicitud{
		Tenant: "t", Operacion: OpCrear, DatoID: "D", TipoDato: "tipo",
		Payload: payload, OperacionID: "op-1", RequestHash: HashRequest("D", "tipo", payload),
	}
	a, _, err := s.CrearConIdempotencia(in)
	if err != nil {
		t.Fatal(err)
	}
	b, exists, err := s.CrearConIdempotencia(in)
	if err != nil || !exists || b.ID != a.ID {
		t.Fatalf("idempotencia: exists=%v err=%v ids %s/%s", exists, err, a.ID, b.ID)
	}
	in2 := in
	in2.Payload = json.RawMessage(`{"a":2}`)
	in2.RequestHash = HashRequest("D", "tipo", in2.Payload)
	_, _, err = s.CrearConIdempotencia(in2)
	if !errors.Is(err, ErrConflictoOperacion) {
		t.Fatalf("esperado conflicto, got %v", err)
	}
}

func TestSQLitePersisteYIdempotenciaTrasReabrir(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "solicitudes.db")
	s1, err := OpenSQLite(path)
	if err != nil {
		t.Fatal(err)
	}
	payload := json.RawMessage(`{"loteId":42}`)
	hash := HashRequest("agrofusion:certificacion-campo:lote:42", "certificacion_lote_campo", payload)
	sol, _, err := s1.CrearConIdempotencia(Solicitud{
		Tenant: "agrofusion", Operacion: OpCrear, DatoID: "agrofusion:certificacion-campo:lote:42",
		TipoDato: "certificacion_lote_campo", Payload: payload,
		OperacionID: "op-persist-1", Solicitante: "7", SolicitanteRol: "jefe_agricultor",
		RequestHash: hash,
	})
	if err != nil {
		t.Fatal(err)
	}
	_ = s1.Close()

	s2, err := OpenSQLite(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s2.Close()
	got, ok := s2.Obtener("agrofusion", sol.ID)
	if !ok || got.Estado != Pendiente {
		t.Fatalf("solicitud no sobrevivió: ok=%v %+v", ok, got)
	}
	again, exists, err := s2.CrearConIdempotencia(Solicitud{
		Tenant: "agrofusion", Operacion: OpCrear, DatoID: got.DatoID,
		TipoDato: got.TipoDato, Payload: payload, OperacionID: "op-persist-1", RequestHash: hash,
	})
	if err != nil || !exists || again.ID != sol.ID {
		t.Fatalf("idempotencia tras reopen: exists=%v err=%v id=%s", exists, err, again.ID)
	}
}

func TestSQLiteAdquirirConcurrente(t *testing.T) {
	path := filepath.Join(t.TempDir(), "c.db")
	s, err := OpenSQLite(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	sol := s.Crear(Solicitud{Tenant: "t", Operacion: OpCrear, DatoID: "D", Solicitante: "a"})

	var wg sync.WaitGroup
	wins := make(chan struct{}, 16)
	for i := 0; i < 16; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if _, err := s.AdquirirParaProcesar("t", sol.ID, "admin"); err == nil {
				wins <- struct{}{}
			}
		}()
	}
	wg.Wait()
	close(wins)
	n := 0
	for range wins {
		n++
	}
	if n != 1 {
		t.Fatalf("sqlite adquirir: esperaba 1 ganador, got %d", n)
	}
}
