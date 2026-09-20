// Package aprobaciones implementa la cola de solicitudes de cambio del flujo
// de aprobación del BaaS.
//
// Las solicitudes PENDIENTES viven FUERA de la cadena. Solo cuando un admin
// APRUEBA, el cambio se escribe en Hyperledger Fabric.
//
// Persistencia: por defecto SQLite (SOLICITUDES_DB_PATH / DATABASE_URL sqlite).
// El almacén en memoria queda disponible para tests unitarios.
package aprobaciones

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
	"sync"
	"time"
)

// Operacion identifica el tipo de cambio propuesto.
type Operacion string

const (
	OpCrear      Operacion = "crear"
	OpActualizar Operacion = "actualizar"
	OpEliminar   Operacion = "eliminar"
	OpRestaurar  Operacion = "restaurar"
)

// Estado del ciclo de vida de una solicitud.
type Estado string

const (
	Pendiente  Estado = "pendiente"
	Procesando Estado = "procesando"
	Aprobada   Estado = "aprobada"
	Rechazada  Estado = "rechazada"
	Fallida    Estado = "fallida"
)

// ErrConflictoOperacion se devuelve cuando el mismo operacionId llega con otro payload.
var ErrConflictoOperacion = errors.New("conflicto de operacionId: el payload no coincide con la solicitud existente")

// ErrNoAdquirible se devuelve si la solicitud no está pendiente (carrera o ya resuelta).
var ErrNoAdquirible = errors.New("solicitud no adquirible")

// ErrNoEncontrada se devuelve cuando el id no existe en el tenant.
var ErrNoEncontrada = errors.New("solicitud no encontrada")

// Solicitud es una propuesta de cambio creada por un integrador, pendiente de
// la decisión de un admin del mismo tenant.
type Solicitud struct {
	ID                string          `json:"id"`
	Tenant            string          `json:"tenant"`
	Operacion         Operacion       `json:"operacion"`
	DatoID            string          `json:"datoId"`
	TipoDato          string          `json:"tipoDato,omitempty"`
	Payload           json.RawMessage `json:"payload,omitempty"`
	OperacionID       string          `json:"operacionId,omitempty"`
	TxIDOrigen        string          `json:"txIdOrigen,omitempty"` // solo restaurar
	Solicitante       string          `json:"solicitante"`
	SolicitanteNombre string          `json:"solicitanteNombre,omitempty"`
	SolicitanteRol    string          `json:"solicitanteRol,omitempty"`
	Estado            Estado          `json:"estado"`
	CreadaEn          time.Time       `json:"creadaEn"`
	ResueltaEn        *time.Time      `json:"resueltaEn,omitempty"`
	ResueltaPor       string          `json:"resueltaPor,omitempty"`
	Motivo            string          `json:"motivo,omitempty"`
	TxIDResultado     string          `json:"txIdResultado,omitempty"`
	RequestHash       string          `json:"requestHash,omitempty"`
}

// Repository es la abstracción persistente de la cola de aprobación.
type Repository interface {
	Crear(in Solicitud) Solicitud
	CrearConIdempotencia(in Solicitud) (sol Solicitud, alreadyExists bool, err error)
	Listar(tenant string, estado Estado) []Solicitud
	Obtener(tenant, id string) (Solicitud, bool)
	ObtenerPorOperacionID(tenant, operacionID string) (Solicitud, bool)
	// AdquirirParaProcesar hace pendiente→procesando de forma atómica (un solo ganador).
	AdquirirParaProcesar(tenant, id, por string) (Solicitud, error)
	// LiberarProceso hace procesando→pendiente (p. ej. fallo Fabric antes de confirmar).
	LiberarProceso(tenant, id string) error
	// Resolver confirma desde pendiente (rechazo) o procesando (aprobación).
	Resolver(tenant, id string, nuevoEstado Estado, resueltaPor, motivo, txResultado string) (Solicitud, error)
}

// Store mantiene las solicitudes en memoria, segmentadas por tenant.
type Store struct {
	mu    sync.RWMutex
	porID map[string]*Solicitud
	seq   uint64
}

// Default es el almacén global usado por los handlers (SQLite en producción).
var Default Repository = NewStore()

// NewStore crea un almacén vacío en memoria.
func NewStore() *Store {
	return &Store{porID: map[string]*Solicitud{}}
}

// HashRequest calcula SHA-256 estable del cuerpo de negocio.
func HashRequest(datoID, tipo string, payload json.RawMessage) string {
	h := sha256.New()
	_, _ = h.Write([]byte(strings.TrimSpace(datoID)))
	_, _ = h.Write([]byte{'\n'})
	_, _ = h.Write([]byte(strings.TrimSpace(tipo)))
	_, _ = h.Write([]byte{'\n'})
	_, _ = h.Write(payload)
	return hex.EncodeToString(h.Sum(nil))
}

// Crear registra una nueva solicitud pendiente y devuelve una copia.
func (s *Store) Crear(in Solicitud) Solicitud {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.crearLocked(in)
}

func (s *Store) crearLocked(in Solicitud) Solicitud {
	s.seq++
	in.ID = fmt.Sprintf("SOL-%d-%d", time.Now().UnixNano(), s.seq)
	in.Estado = Pendiente
	in.CreadaEn = time.Now().UTC()
	in.ResueltaEn = nil
	cp := in
	s.porID[in.ID] = &cp
	return cp
}

// CrearConIdempotencia aplica UNIQUE(tenant, operacionId) en memoria.
func (s *Store) CrearConIdempotencia(in Solicitud) (Solicitud, bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	opID := strings.TrimSpace(in.OperacionID)
	if opID == "" {
		return s.crearLocked(in), false, nil
	}
	in.OperacionID = opID
	if strings.TrimSpace(in.RequestHash) == "" {
		in.RequestHash = HashRequest(in.DatoID, in.TipoDato, in.Payload)
	}

	for _, sol := range s.porID {
		if sol.Tenant != in.Tenant || sol.OperacionID != opID {
			continue
		}
		if sol.RequestHash != "" && in.RequestHash != "" && sol.RequestHash != in.RequestHash {
			return *sol, false, ErrConflictoOperacion
		}
		return *sol, true, nil
	}
	return s.crearLocked(in), false, nil
}

// Listar devuelve las solicitudes de un tenant, opcionalmente filtradas por estado.
func (s *Store) Listar(tenant string, estado Estado) []Solicitud {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]Solicitud, 0)
	for _, sol := range s.porID {
		if sol.Tenant != tenant {
			continue
		}
		if estado != "" && sol.Estado != estado {
			continue
		}
		out = append(out, *sol)
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i].CreadaEn.After(out[j].CreadaEn)
	})
	return out
}

// Obtener devuelve una solicitud por id, verificando el tenant.
func (s *Store) Obtener(tenant, id string) (Solicitud, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	sol, ok := s.porID[id]
	if !ok || sol.Tenant != tenant {
		return Solicitud{}, false
	}
	return *sol, true
}

// ObtenerPorOperacionID busca por idempotency key del integrador.
func (s *Store) ObtenerPorOperacionID(tenant, operacionID string) (Solicitud, bool) {
	opID := strings.TrimSpace(operacionID)
	if opID == "" {
		return Solicitud{}, false
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	for _, sol := range s.porID {
		if sol.Tenant == tenant && sol.OperacionID == opID {
			return *sol, true
		}
	}
	return Solicitud{}, false
}

// AdquirirParaProcesar reserva atómicamente una solicitud pendiente.
func (s *Store) AdquirirParaProcesar(tenant, id, por string) (Solicitud, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	sol, ok := s.porID[id]
	if !ok || sol.Tenant != tenant {
		return Solicitud{}, ErrNoEncontrada
	}
	if sol.Estado != Pendiente {
		return *sol, fmt.Errorf("%w: estado=%s", ErrNoAdquirible, sol.Estado)
	}
	sol.Estado = Procesando
	sol.ResueltaPor = por // auditoria provisional del adquirente
	return *sol, nil
}

// LiberarProceso vuelve a pendiente tras fallo de Fabric.
func (s *Store) LiberarProceso(tenant, id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	sol, ok := s.porID[id]
	if !ok || sol.Tenant != tenant {
		return ErrNoEncontrada
	}
	if sol.Estado != Procesando {
		return fmt.Errorf("%w: estado=%s", ErrNoAdquirible, sol.Estado)
	}
	sol.Estado = Pendiente
	sol.ResueltaPor = ""
	return nil
}

// Resolver marca una solicitud como aprobada o rechazada.
// Aprobación: desde procesando. Rechazo: desde pendiente.
func (s *Store) Resolver(tenant, id string, nuevoEstado Estado, resueltaPor, motivo, txResultado string) (Solicitud, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	sol, ok := s.porID[id]
	if !ok || sol.Tenant != tenant {
		return Solicitud{}, ErrNoEncontrada
	}
	switch nuevoEstado {
	case Aprobada, Fallida:
		if sol.Estado != Procesando {
			return *sol, fmt.Errorf("la solicitud no está en proceso (estado=%s)", sol.Estado)
		}
	case Rechazada:
		if sol.Estado != Pendiente {
			return *sol, fmt.Errorf("la solicitud ya fue resuelta (estado=%s)", sol.Estado)
		}
	default:
		return *sol, fmt.Errorf("estado de resolución no soportado: %s", nuevoEstado)
	}
	now := time.Now().UTC()
	sol.Estado = nuevoEstado
	sol.ResueltaEn = &now
	sol.ResueltaPor = resueltaPor
	sol.Motivo = motivo
	sol.TxIDResultado = txResultado
	return *sol, nil
}
