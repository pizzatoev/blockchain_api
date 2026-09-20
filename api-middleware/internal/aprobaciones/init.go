package aprobaciones

import (
	"fmt"
	"log"
	"os"
	"strings"
)

// InitDefaultFromEnv configura Default según SOLICITUDES_STORE.
//
//	SOLICITUDES_STORE=memory  → solo tests/dev explícito
//	SOLICITUDES_STORE=sqlite  → persistente (default de producción)
//	vacío                     → sqlite (fail-fast si no abre)
//
// Si se pide sqlite y falla la apertura, devuelve error (NO hay fallback a memoria).
func InitDefaultFromEnv() error {
	mode := strings.ToLower(strings.TrimSpace(os.Getenv("SOLICITUDES_STORE")))
	if mode == "" {
		mode = "sqlite"
	}

	switch mode {
	case "memory":
		Default = NewStore()
		log.Printf("Cola de solicitudes en memoria (SOLICITUDES_STORE=memory)")
		return nil
	case "sqlite":
		path := resolveSQLitePath()
		if path == "" {
			dbURL := strings.TrimSpace(os.Getenv("DATABASE_URL"))
			if strings.HasPrefix(strings.ToLower(dbURL), "postgres") {
				return fmt.Errorf("DATABASE_URL postgres no soportada; use SOLICITUDES_STORE=sqlite y SOLICITUDES_DB_PATH en volumen persistente")
			}
			return fmt.Errorf("SOLICITUDES_DB_PATH vacío: no se puede abrir store SQLite")
		}
		store, err := OpenSQLite(path)
		if err != nil {
			return fmt.Errorf("no se pudo inicializar store SQLite (%s): %w", path, err)
		}
		Default = store
		log.Printf("Cola de solicitudes persistente en SQLite: %s", path)
		return nil
	default:
		return fmt.Errorf("SOLICITUDES_STORE inválido %q (use memory|sqlite)", mode)
	}
}

func resolveSQLitePath() string {
	path := strings.TrimSpace(os.Getenv("SOLICITUDES_DB_PATH"))
	if path != "" {
		return path
	}
	dbURL := strings.TrimSpace(os.Getenv("DATABASE_URL"))
	low := strings.ToLower(dbURL)
	switch {
	case strings.HasPrefix(low, "postgres://"), strings.HasPrefix(low, "postgresql://"):
		return ""
	case strings.HasPrefix(low, "sqlite:"), strings.HasPrefix(low, "file:"):
		path = strings.TrimPrefix(strings.TrimPrefix(dbURL, "sqlite:"), "file:")
		return strings.TrimPrefix(path, "//")
	case strings.HasSuffix(low, ".db"), strings.HasSuffix(low, ".sqlite"), strings.HasSuffix(low, ".sqlite3"):
		return dbURL
	default:
		return "./data/solicitudes.db"
	}
}
