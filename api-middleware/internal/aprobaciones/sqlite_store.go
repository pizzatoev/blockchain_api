package aprobaciones

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	_ "modernc.org/sqlite"
)

// SQLiteStore persiste solicitudes en un archivo SQLite (sobrevive reinicios).
type SQLiteStore struct {
	db *sql.DB
	mu sync.Mutex
}

// OpenSQLite abre (o crea) la base en path y aplica el schema.
func OpenSQLite(path string) (*SQLiteStore, error) {
	path = strings.TrimSpace(path)
	if path == "" {
		return nil, fmt.Errorf("ruta SQLite vacía")
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return nil, fmt.Errorf("crear directorio sqlite: %w", err)
	}
	dsn := fmt.Sprintf("file:%s?_pragma=foreign_keys(1)&_pragma=busy_timeout(5000)", filepath.ToSlash(path))
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	if err := db.Ping(); err != nil {
		_ = db.Close()
		return nil, err
	}
	s := &SQLiteStore{db: db}
	if err := s.migrate(); err != nil {
		_ = db.Close()
		return nil, err
	}
	return s, nil
}

func (s *SQLiteStore) migrate() error {
	_, err := s.db.Exec(`
CREATE TABLE IF NOT EXISTS solicitudes (
  solicitud_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  operacion TEXT NOT NULL,
  dato_id TEXT NOT NULL,
  tipo_dato TEXT NOT NULL DEFAULT '',
  payload TEXT,
  operacion_id TEXT,
  solicitante_id TEXT NOT NULL DEFAULT '',
  solicitante_nombre TEXT NOT NULL DEFAULT '',
  solicitante_rol TEXT NOT NULL DEFAULT '',
  estado TEXT NOT NULL,
  creada_en TEXT NOT NULL,
  resuelta_en TEXT,
  resuelta_por TEXT NOT NULL DEFAULT '',
  motivo TEXT NOT NULL DEFAULT '',
  tx_id_origen TEXT NOT NULL DEFAULT '',
  tx_id_resultado TEXT NOT NULL DEFAULT '',
  request_hash TEXT NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_solicitudes_tenant_operacion
  ON solicitudes(tenant_id, operacion_id) WHERE operacion_id IS NOT NULL AND operacion_id != '';
CREATE INDEX IF NOT EXISTS idx_solicitudes_tenant_estado ON solicitudes(tenant_id, estado);
CREATE INDEX IF NOT EXISTS idx_solicitudes_dato ON solicitudes(dato_id);
`)
	return err
}

// Close cierra la conexión.
func (s *SQLiteStore) Close() error {
	if s == nil || s.db == nil {
		return nil
	}
	return s.db.Close()
}

func (s *SQLiteStore) Crear(in Solicitud) Solicitud {
	s.mu.Lock()
	defer s.mu.Unlock()
	sol, err := s.insert(in)
	if err != nil {
		// Sin espacio para propagar error en la firma histórica; panics evitados
		// devolviendo la solicitud sin ID (handlers no usan Crear directo en prod).
		in.ID = ""
		return in
	}
	return sol
}

func (s *SQLiteStore) CrearConIdempotencia(in Solicitud) (Solicitud, bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	opID := strings.TrimSpace(in.OperacionID)
	if opID == "" {
		sol, err := s.insert(in)
		return sol, false, err
	}
	in.OperacionID = opID
	if strings.TrimSpace(in.RequestHash) == "" {
		in.RequestHash = HashRequest(in.DatoID, in.TipoDato, in.Payload)
	}

	existing, ok, err := s.getByOperacionIDLocked(in.Tenant, opID)
	if err != nil {
		return Solicitud{}, false, err
	}
	if ok {
		if existing.RequestHash != "" && in.RequestHash != "" && existing.RequestHash != in.RequestHash {
			return existing, false, ErrConflictoOperacion
		}
		return existing, true, nil
	}
	sol, err := s.insert(in)
	return sol, false, err
}

func (s *SQLiteStore) insert(in Solicitud) (Solicitud, error) {
	in.ID = fmt.Sprintf("SOL-%d", time.Now().UnixNano())
	in.Estado = Pendiente
	in.CreadaEn = time.Now().UTC()
	in.ResueltaEn = nil
	if strings.TrimSpace(in.RequestHash) == "" && len(in.Payload) > 0 {
		in.RequestHash = HashRequest(in.DatoID, in.TipoDato, in.Payload)
	}

	var payload sql.NullString
	if len(in.Payload) > 0 {
		payload = sql.NullString{String: string(in.Payload), Valid: true}
	}
	var opID sql.NullString
	if strings.TrimSpace(in.OperacionID) != "" {
		opID = sql.NullString{String: strings.TrimSpace(in.OperacionID), Valid: true}
	}

	_, err := s.db.Exec(`
INSERT INTO solicitudes (
  solicitud_id, tenant_id, operacion, dato_id, tipo_dato, payload, operacion_id,
  solicitante_id, solicitante_nombre, solicitante_rol, estado, creada_en,
  tx_id_origen, request_hash
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		in.ID, in.Tenant, string(in.Operacion), in.DatoID, in.TipoDato, payload, opID,
		in.Solicitante, in.SolicitanteNombre, in.SolicitanteRol, string(in.Estado),
		in.CreadaEn.UTC().Format(time.RFC3339Nano), in.TxIDOrigen, in.RequestHash,
	)
	if err != nil {
		return Solicitud{}, err
	}
	return in, nil
}

func (s *SQLiteStore) Listar(tenant string, estado Estado) []Solicitud {
	s.mu.Lock()
	defer s.mu.Unlock()
	q := `SELECT solicitud_id, tenant_id, operacion, dato_id, tipo_dato, payload, operacion_id,
		solicitante_id, solicitante_nombre, solicitante_rol, estado, creada_en, resuelta_en,
		resuelta_por, motivo, tx_id_origen, tx_id_resultado, request_hash
		FROM solicitudes WHERE tenant_id = ?`
	args := []any{tenant}
	if estado != "" {
		q += ` AND estado = ?`
		args = append(args, string(estado))
	}
	q += ` ORDER BY creada_en DESC`
	rows, err := s.db.Query(q, args...)
	if err != nil {
		return nil
	}
	defer rows.Close()
	out := make([]Solicitud, 0)
	for rows.Next() {
		sol, err := scanSolicitud(rows)
		if err != nil {
			continue
		}
		out = append(out, sol)
	}
	return out
}

func (s *SQLiteStore) Obtener(tenant, id string) (Solicitud, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	row := s.db.QueryRow(`
SELECT solicitud_id, tenant_id, operacion, dato_id, tipo_dato, payload, operacion_id,
	solicitante_id, solicitante_nombre, solicitante_rol, estado, creada_en, resuelta_en,
	resuelta_por, motivo, tx_id_origen, tx_id_resultado, request_hash
FROM solicitudes WHERE tenant_id = ? AND solicitud_id = ?`, tenant, id)
	sol, err := scanSolicitud(row)
	if err != nil {
		return Solicitud{}, false
	}
	return sol, true
}

func (s *SQLiteStore) ObtenerPorOperacionID(tenant, operacionID string) (Solicitud, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	sol, ok, err := s.getByOperacionIDLocked(tenant, operacionID)
	if err != nil || !ok {
		return Solicitud{}, false
	}
	return sol, true
}

func (s *SQLiteStore) getByOperacionIDLocked(tenant, operacionID string) (Solicitud, bool, error) {
	opID := strings.TrimSpace(operacionID)
	if opID == "" {
		return Solicitud{}, false, nil
	}
	row := s.db.QueryRow(`
SELECT solicitud_id, tenant_id, operacion, dato_id, tipo_dato, payload, operacion_id,
	solicitante_id, solicitante_nombre, solicitante_rol, estado, creada_en, resuelta_en,
	resuelta_por, motivo, tx_id_origen, tx_id_resultado, request_hash
FROM solicitudes WHERE tenant_id = ? AND operacion_id = ?`, tenant, opID)
	sol, err := scanSolicitud(row)
	if err == sql.ErrNoRows {
		return Solicitud{}, false, nil
	}
	if err != nil {
		return Solicitud{}, false, err
	}
	return sol, true, nil
}

func (s *SQLiteStore) AdquirirParaProcesar(tenant, id, por string) (Solicitud, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	res, err := s.db.Exec(`
UPDATE solicitudes SET estado = ?, resuelta_por = ?
WHERE tenant_id = ? AND solicitud_id = ? AND estado = ?`,
		string(Procesando), por, tenant, id, string(Pendiente),
	)
	if err != nil {
		return Solicitud{}, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		row := s.db.QueryRow(`
SELECT solicitud_id, tenant_id, operacion, dato_id, tipo_dato, payload, operacion_id,
	solicitante_id, solicitante_nombre, solicitante_rol, estado, creada_en, resuelta_en,
	resuelta_por, motivo, tx_id_origen, tx_id_resultado, request_hash
FROM solicitudes WHERE tenant_id = ? AND solicitud_id = ?`, tenant, id)
		sol, errScan := scanSolicitud(row)
		if errScan != nil {
			return Solicitud{}, ErrNoEncontrada
		}
		return sol, fmt.Errorf("%w: estado=%s", ErrNoAdquirible, sol.Estado)
	}
	row := s.db.QueryRow(`
SELECT solicitud_id, tenant_id, operacion, dato_id, tipo_dato, payload, operacion_id,
	solicitante_id, solicitante_nombre, solicitante_rol, estado, creada_en, resuelta_en,
	resuelta_por, motivo, tx_id_origen, tx_id_resultado, request_hash
FROM solicitudes WHERE tenant_id = ? AND solicitud_id = ?`, tenant, id)
	return scanSolicitud(row)
}

func (s *SQLiteStore) LiberarProceso(tenant, id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	res, err := s.db.Exec(`
UPDATE solicitudes SET estado = ?, resuelta_por = ''
WHERE tenant_id = ? AND solicitud_id = ? AND estado = ?`,
		string(Pendiente), tenant, id, string(Procesando),
	)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return fmt.Errorf("%w", ErrNoAdquirible)
	}
	return nil
}

func (s *SQLiteStore) Resolver(tenant, id string, nuevoEstado Estado, resueltaPor, motivo, txResultado string) (Solicitud, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	row := s.db.QueryRow(`
SELECT solicitud_id, tenant_id, operacion, dato_id, tipo_dato, payload, operacion_id,
	solicitante_id, solicitante_nombre, solicitante_rol, estado, creada_en, resuelta_en,
	resuelta_por, motivo, tx_id_origen, tx_id_resultado, request_hash
FROM solicitudes WHERE tenant_id = ? AND solicitud_id = ?`, tenant, id)
	sol, err := scanSolicitud(row)
	if err != nil {
		return Solicitud{}, ErrNoEncontrada
	}

	var desde Estado
	switch nuevoEstado {
	case Aprobada, Fallida:
		desde = Procesando
	case Rechazada:
		desde = Pendiente
	default:
		return sol, fmt.Errorf("estado de resolución no soportado: %s", nuevoEstado)
	}
	if sol.Estado != desde {
		return sol, fmt.Errorf("la solicitud no admite transición a %s (estado=%s)", nuevoEstado, sol.Estado)
	}

	now := time.Now().UTC()
	res, err := s.db.Exec(`
UPDATE solicitudes SET estado = ?, resuelta_en = ?, resuelta_por = ?, motivo = ?, tx_id_resultado = ?
WHERE tenant_id = ? AND solicitud_id = ? AND estado = ?`,
		string(nuevoEstado), now.Format(time.RFC3339Nano), resueltaPor, motivo, txResultado,
		tenant, id, string(desde),
	)
	if err != nil {
		return Solicitud{}, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sol, fmt.Errorf("la solicitud ya fue resuelta (estado=%s)", sol.Estado)
	}
	sol.Estado = nuevoEstado
	sol.ResueltaEn = &now
	sol.ResueltaPor = resueltaPor
	sol.Motivo = motivo
	sol.TxIDResultado = txResultado
	return sol, nil
}

type rowScanner interface {
	Scan(dest ...any) error
}

func scanSolicitud(row rowScanner) (Solicitud, error) {
	var (
		sol                                           Solicitud
		operacion, estado, creadaEn                   string
		payload, opID, resueltaEn                     sql.NullString
		solicitante, solNombre, solRol                string
		resueltaPor, motivo, txOrigen, txRes, reqHash string
	)
	err := row.Scan(
		&sol.ID, &sol.Tenant, &operacion, &sol.DatoID, &sol.TipoDato, &payload, &opID,
		&solicitante, &solNombre, &solRol, &estado, &creadaEn, &resueltaEn,
		&resueltaPor, &motivo, &txOrigen, &txRes, &reqHash,
	)
	if err != nil {
		return Solicitud{}, err
	}
	sol.Operacion = Operacion(operacion)
	sol.Estado = Estado(estado)
	sol.Solicitante = solicitante
	sol.SolicitanteNombre = solNombre
	sol.SolicitanteRol = solRol
	sol.ResueltaPor = resueltaPor
	sol.Motivo = motivo
	sol.TxIDOrigen = txOrigen
	sol.TxIDResultado = txRes
	sol.RequestHash = reqHash
	if payload.Valid && payload.String != "" {
		sol.Payload = json.RawMessage(payload.String)
	}
	if opID.Valid {
		sol.OperacionID = opID.String
	}
	if t, err := time.Parse(time.RFC3339Nano, creadaEn); err == nil {
		sol.CreadaEn = t
	} else if t, err := time.Parse(time.RFC3339, creadaEn); err == nil {
		sol.CreadaEn = t
	}
	if resueltaEn.Valid && resueltaEn.String != "" {
		if t, err := time.Parse(time.RFC3339Nano, resueltaEn.String); err == nil {
			sol.ResueltaEn = &t
		} else if t, err := time.Parse(time.RFC3339, resueltaEn.String); err == nil {
			sol.ResueltaEn = &t
		}
	}
	return sol, nil
}
