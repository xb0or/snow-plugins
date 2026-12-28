package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
)

type RetireInput struct {
	ClientID   string
	DeviceID   string
	SecretHash string
}

func (s *Store) Retire(ctx context.Context, in RetireInput) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin retire transaction: %w", err)
	}
	defer tx.Rollback()

	var storedHash string
	err = tx.QueryRowContext(ctx,
		`SELECT client_secret_hash FROM users WHERE client_id = ?`, in.ClientID,
	).Scan(&storedHash)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("load user: %w", err)
	}
	if storedHash != in.SecretHash {
		return ErrInvalidSecret
	}

	if _, err := tx.ExecContext(ctx,
		`DELETE FROM usage_daily_models WHERE client_id = ? AND device_id = ?`,
		in.ClientID, in.DeviceID,
	); err != nil {
		return fmt.Errorf("delete device usage: %w", err)
	}
	if _, err := tx.ExecContext(ctx,
		`DELETE FROM usage_hourly WHERE client_id = ? AND device_id = ?`,
		in.ClientID, in.DeviceID,
	); err != nil {
		return fmt.Errorf("delete device hourly usage: %w", err)
	}
	if _, err := tx.ExecContext(ctx,
		`DELETE FROM devices WHERE client_id = ? AND device_id = ?`,
		in.ClientID, in.DeviceID,
	); err != nil {
		return fmt.Errorf("delete device: %w", err)
	}

	var remaining int
	if err := tx.QueryRowContext(ctx,
		`SELECT (SELECT COUNT(*) FROM devices WHERE client_id = ?)
		      + (SELECT COUNT(*) FROM usage_daily_models WHERE client_id = ?)
		      + (SELECT COUNT(*) FROM usage_hourly WHERE client_id = ?)`,
		in.ClientID, in.ClientID, in.ClientID,
	).Scan(&remaining); err != nil {
		return fmt.Errorf("count remaining device data: %w", err)
	}
	if remaining == 0 {
		if _, err := tx.ExecContext(ctx, `DELETE FROM users WHERE client_id = ?`, in.ClientID); err != nil {
			return fmt.Errorf("delete user: %w", err)
		}
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit retire transaction: %w", err)
	}
	return nil
}
