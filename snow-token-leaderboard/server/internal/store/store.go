package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	_ "modernc.org/sqlite"
)

var (
	ErrInvalidSecret = errors.New("invalid client secret")
	ErrInvalidRange  = errors.New("invalid range")
)

type Options struct {
	Now func() time.Time
}

type Store struct {
	db  *sql.DB
	now func() time.Time
}

func Open(path string, opts Options) (*Store, error) {
	now := opts.Now
	if now == nil {
		now = time.Now
	}
	dir := filepath.Dir(path)
	if dir != "" && dir != "." {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return nil, fmt.Errorf("create db directory: %w", err)
		}
	}
	db, err := sql.Open("sqlite", dataSourceName(path))
	if err != nil {
		return nil, fmt.Errorf("open sqlite: %w", err)
	}
	db.SetMaxOpenConns(1)
	db.SetMaxIdleConns(1)
	if err := db.Ping(); err != nil {
		db.Close()
		return nil, fmt.Errorf("ping sqlite: %w", err)
	}
	s := &Store{db: db, now: now}
	if err := s.migrate(context.Background()); err != nil {
		db.Close()
		return nil, err
	}
	return s, nil
}

func dataSourceName(path string) string {
	normalized := filepath.ToSlash(path)
	if !strings.HasPrefix(normalized, "file:") {
		normalized = "file:" + normalized
	}
	separator := "?"
	if strings.Contains(normalized, "?") {
		separator = "&"
	}
	return normalized + separator +
		"_pragma=busy_timeout(5000)" +
		"&_pragma=journal_mode(WAL)" +
		"&_pragma=foreign_keys(1)" +
		"&_pragma=synchronous(NORMAL)"
}

func (s *Store) Close() error {
	return s.db.Close()
}

func (s *Store) Now() time.Time {
	return s.now()
}

func (s *Store) migrate(ctx context.Context) error {
	statements := []string{
		`CREATE TABLE IF NOT EXISTS users (
			client_id TEXT PRIMARY KEY,
			client_secret_hash TEXT NOT NULL,
			display_name TEXT NOT NULL,
			created_at TEXT NOT NULL,
			updated_at TEXT NOT NULL,
			last_reported_at TEXT
		)`,
		`CREATE TABLE IF NOT EXISTS devices (
			client_id TEXT NOT NULL,
			device_id TEXT NOT NULL,
			created_at TEXT NOT NULL,
			last_reported_at TEXT NOT NULL,
			PRIMARY KEY (client_id, device_id),
			FOREIGN KEY (client_id) REFERENCES users(client_id) ON DELETE CASCADE
		)`,
		`CREATE TABLE IF NOT EXISTS usage_daily_models (
			client_id TEXT NOT NULL,
			device_id TEXT NOT NULL DEFAULT 'legacy',
			date TEXT NOT NULL,
			model_name TEXT NOT NULL,
			total_tokens INTEGER NOT NULL DEFAULT 0,
			input_tokens INTEGER NOT NULL DEFAULT 0,
			output_tokens INTEGER NOT NULL DEFAULT 0,
			cache_read_tokens INTEGER NOT NULL DEFAULT 0,
			cache_write_tokens INTEGER NOT NULL DEFAULT 0,
			requests INTEGER NOT NULL DEFAULT 0,
			errors INTEGER NOT NULL DEFAULT 0,
			PRIMARY KEY (client_id, device_id, date, model_name),
			FOREIGN KEY (client_id) REFERENCES users(client_id) ON DELETE CASCADE
		)`,
		`CREATE TABLE IF NOT EXISTS usage_hourly (
			client_id TEXT NOT NULL,
			device_id TEXT NOT NULL,
			hour_key TEXT NOT NULL,
			total_tokens INTEGER NOT NULL DEFAULT 0,
			requests INTEGER NOT NULL DEFAULT 0,
			PRIMARY KEY (client_id, device_id, hour_key),
			FOREIGN KEY (client_id) REFERENCES users(client_id) ON DELETE CASCADE
		)`,
		`CREATE INDEX IF NOT EXISTS idx_usage_hourly_client_hour ON usage_hourly(client_id, hour_key)`,
	}
	for _, statement := range statements {
		if _, err := s.db.ExecContext(ctx, statement); err != nil {
			return fmt.Errorf("migrate schema: %w", err)
		}
	}
	var hasDevice int
	if err := s.db.QueryRowContext(ctx,
		`SELECT COUNT(*) FROM pragma_table_info('usage_daily_models') WHERE name='device_id'`,
	).Scan(&hasDevice); err != nil {
		return fmt.Errorf("inspect usage table: %w", err)
	}
	if hasDevice == 0 {
		if _, err := s.db.ExecContext(ctx,
			`CREATE TABLE usage_daily_models_v2 (
				client_id TEXT NOT NULL,
				device_id TEXT NOT NULL DEFAULT 'legacy',
				date TEXT NOT NULL,
				model_name TEXT NOT NULL,
				total_tokens INTEGER NOT NULL DEFAULT 0,
				input_tokens INTEGER NOT NULL DEFAULT 0,
				output_tokens INTEGER NOT NULL DEFAULT 0,
				cache_read_tokens INTEGER NOT NULL DEFAULT 0,
				cache_write_tokens INTEGER NOT NULL DEFAULT 0,
				requests INTEGER NOT NULL DEFAULT 0,
				errors INTEGER NOT NULL DEFAULT 0,
				PRIMARY KEY (client_id, device_id, date, model_name),
				FOREIGN KEY (client_id) REFERENCES users(client_id) ON DELETE CASCADE
			)`,
		); err != nil {
			return fmt.Errorf("create device usage table: %w", err)
		}
		if _, err := s.db.ExecContext(ctx,
			`INSERT INTO usage_daily_models_v2
				(client_id, device_id, date, model_name, total_tokens, input_tokens, output_tokens,
				 cache_read_tokens, cache_write_tokens, requests, errors)
			 SELECT client_id, 'legacy', date, model_name, total_tokens, input_tokens, output_tokens,
				cache_read_tokens, cache_write_tokens, requests, errors
			 FROM usage_daily_models`,
		); err != nil {
			return fmt.Errorf("copy legacy usage rows: %w", err)
		}
		if _, err := s.db.ExecContext(ctx, `DROP TABLE usage_daily_models`); err != nil {
			return fmt.Errorf("drop legacy usage table: %w", err)
		}
		if _, err := s.db.ExecContext(ctx, `ALTER TABLE usage_daily_models_v2 RENAME TO usage_daily_models`); err != nil {
			return fmt.Errorf("rename device usage table: %w", err)
		}
	}
	var legacyDaily int
	if err := s.db.QueryRowContext(ctx,
		`SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='usage_daily'`,
	).Scan(&legacyDaily); err != nil {
		return fmt.Errorf("check legacy daily table: %w", err)
	}
	if legacyDaily > 0 {
		if _, err := s.db.ExecContext(ctx, `DROP TABLE usage_daily`); err != nil {
			return fmt.Errorf("drop legacy daily table: %w", err)
		}
	}
	for _, statement := range []string{
		`CREATE INDEX IF NOT EXISTS idx_usage_date ON usage_daily_models(date)`,
		`CREATE INDEX IF NOT EXISTS idx_usage_model_date ON usage_daily_models(model_name, date)`,
		`CREATE INDEX IF NOT EXISTS idx_devices_client ON devices(client_id)`,
	} {
		if _, err := s.db.ExecContext(ctx, statement); err != nil {
			return fmt.Errorf("migrate index: %w", err)
		}
	}
	return nil
}
