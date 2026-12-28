package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"
)

const (
	MaxDevicesPerAccount  = 10
	MaxDailyAccountTokens = int64(50_000_000_000)
	MaxDailyDeviceTokens  = int64(20_000_000_000)
	StaleUploadDays       = 30
)

var (
	ErrDeviceLimit = errors.New("device limit reached")
	ErrStaleDate   = errors.New("stale date requires full replace")
	ErrDailyLimit  = errors.New("daily token limit exceeded")
)

type Record struct {
	Date             string
	ModelName        string
	TotalTokens      int64
	InputTokens      int64
	OutputTokens     int64
	CacheReadTokens  int64
	CacheWriteTokens int64
	Requests         int64
	Errors           int64
}

type HourlyRecord struct {
	HourKey     string
	TotalTokens int64
	Requests    int64
}

type ReportInput struct {
	ClientID      string
	DeviceID      string
	ReplaceDevice bool
	FullSync      bool
	SecretHash    string
	DisplayName   string
	Records       []Record
	Hourly        []HourlyRecord
}

func (s *Store) Report(ctx context.Context, in ReportInput) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin report transaction: %w", err)
	}
	defer tx.Rollback()

	timestamp := s.now().Format(time.RFC3339)
	_, err = tx.ExecContext(ctx,
		`INSERT INTO users (client_id, client_secret_hash, display_name, created_at, updated_at, last_reported_at)
		 VALUES (?, ?, ?, ?, ?, ?)
		 ON CONFLICT(client_id) DO NOTHING`,
		in.ClientID, in.SecretHash, in.DisplayName, timestamp, timestamp, timestamp,
	)
	if err != nil {
		return fmt.Errorf("register user: %w", err)
	}

	var storedHash string
	err = tx.QueryRowContext(ctx, `SELECT client_secret_hash FROM users WHERE client_id = ?`, in.ClientID).Scan(&storedHash)
	if errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("load user: %w", err)
	}
	if err != nil {
		return fmt.Errorf("load user: %w", err)
	}
	if storedHash != in.SecretHash {
		return ErrInvalidSecret
	}

	_, err = tx.ExecContext(ctx,
		`UPDATE users SET display_name = ?, updated_at = ?, last_reported_at = ? WHERE client_id = ?`,
		in.DisplayName, timestamp, timestamp, in.ClientID,
	)
	if err != nil {
		return fmt.Errorf("update user: %w", err)
	}

	deviceID := in.DeviceID
	if deviceID == "" {
		deviceID = "legacy"
	}

	var existingDevice int
	if err := tx.QueryRowContext(ctx,
		`SELECT COUNT(*) FROM devices WHERE client_id = ? AND device_id = ?`,
		in.ClientID, deviceID,
	).Scan(&existingDevice); err != nil {
		return fmt.Errorf("check device: %w", err)
	}
	if existingDevice == 0 {
		var deviceCount int
		if err := tx.QueryRowContext(ctx,
			`SELECT COUNT(*) FROM devices WHERE client_id = ?`,
			in.ClientID,
		).Scan(&deviceCount); err != nil {
			return fmt.Errorf("count devices: %w", err)
		}
		if deviceCount >= MaxDevicesPerAccount {
			return ErrDeviceLimit
		}
	}

	_, err = tx.ExecContext(ctx,
		`INSERT INTO devices (client_id, device_id, created_at, last_reported_at)
		 VALUES (?, ?, ?, ?)
		 ON CONFLICT(client_id, device_id) DO UPDATE SET last_reported_at = excluded.last_reported_at`,
		in.ClientID, deviceID, timestamp, timestamp,
	)
	if err != nil {
		return fmt.Errorf("upsert device: %w", err)
	}
	if deviceID != "legacy" {
		if _, err := tx.ExecContext(ctx,
			`DELETE FROM usage_daily_models WHERE client_id = ? AND device_id = 'legacy'`,
			in.ClientID,
		); err != nil {
			return fmt.Errorf("drop legacy usage rows: %w", err)
		}
	}
	if in.ReplaceDevice {
		if _, err := tx.ExecContext(ctx,
			`DELETE FROM usage_daily_models WHERE client_id = ? AND device_id = ?`,
			in.ClientID, deviceID,
		); err != nil {
			return fmt.Errorf("replace device usage rows: %w", err)
		}
	}

	merged := make(map[string]Record, len(in.Records))
	order := make([]string, 0, len(in.Records))
	for _, record := range in.Records {
		key := record.Date + "\x00" + record.ModelName
		if previous, ok := merged[key]; ok {
			previous.TotalTokens += record.TotalTokens
			previous.InputTokens += record.InputTokens
			previous.OutputTokens += record.OutputTokens
			previous.CacheReadTokens += record.CacheReadTokens
			previous.CacheWriteTokens += record.CacheWriteTokens
			previous.Requests += record.Requests
			previous.Errors += record.Errors
			merged[key] = previous
			continue
		}
		merged[key] = record
		order = append(order, key)
	}

	if !in.ReplaceDevice && !in.FullSync {
		var hasRows int
		if err := tx.QueryRowContext(ctx,
			`SELECT EXISTS(SELECT 1 FROM usage_daily_models WHERE client_id = ? AND device_id = ?)`,
			in.ClientID, deviceID,
		).Scan(&hasRows); err != nil {
			return fmt.Errorf("check device history: %w", err)
		}
		if hasRows == 1 {
			staleBefore := s.now().AddDate(0, 0, -StaleUploadDays).Format(DateLayout)
			for key, record := range merged {
				if record.Date >= staleBefore {
					continue
				}
				var existingTotal, existingInput, existingOutput, existingCacheRead, existingCacheWrite, existingRequests, existingErrors int64
				err := tx.QueryRowContext(ctx,
					`SELECT total_tokens, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, requests, errors
					 FROM usage_daily_models WHERE client_id = ? AND device_id = ? AND date = ? AND model_name = ?`,
					in.ClientID, deviceID, record.Date, record.ModelName,
				).Scan(&existingTotal, &existingInput, &existingOutput, &existingCacheRead, &existingCacheWrite, &existingRequests, &existingErrors)
				if errors.Is(err, sql.ErrNoRows) {
					return ErrStaleDate
				}
				if err != nil {
					return fmt.Errorf("load stale usage row: %w", err)
				}
				if existingTotal != record.TotalTokens || existingInput != record.InputTokens || existingOutput != record.OutputTokens ||
					existingCacheRead != record.CacheReadTokens || existingCacheWrite != record.CacheWriteTokens ||
					existingRequests != record.Requests || existingErrors != record.Errors {
					return ErrStaleDate
				}
				delete(merged, key)
			}
		}
	}

	batchByDate := make(map[string]map[string]int64, len(order))
	for _, key := range order {
		record, ok := merged[key]
		if !ok {
			continue
		}
		models := batchByDate[record.Date]
		if models == nil {
			models = make(map[string]int64)
			batchByDate[record.Date] = models
		}
		models[record.ModelName] = record.TotalTokens
	}
	for date, models := range batchByDate {
		rows, err := tx.QueryContext(ctx,
			`SELECT device_id, model_name, total_tokens FROM usage_daily_models WHERE client_id = ? AND date = ?`,
			in.ClientID, date,
		)
		if err != nil {
			return fmt.Errorf("query daily totals: %w", err)
		}
		var accountExisting, deviceExisting int64
		for rows.Next() {
			var rowDevice, rowModel string
			var tokens int64
			if err := rows.Scan(&rowDevice, &rowModel, &tokens); err != nil {
				rows.Close()
				return fmt.Errorf("scan daily totals: %w", err)
			}
			if rowDevice == deviceID {
				if _, replaced := models[rowModel]; replaced {
					continue
				}
				deviceExisting += tokens
			}
			accountExisting += tokens
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return fmt.Errorf("iterate daily totals: %w", err)
		}
		rows.Close()
		var batchTotal int64
		for _, tokens := range models {
			batchTotal += tokens
		}
		if deviceExisting+batchTotal > MaxDailyDeviceTokens {
			return ErrDailyLimit
		}
		if accountExisting+batchTotal > MaxDailyAccountTokens {
			return ErrDailyLimit
		}
	}

	for _, key := range order {
		record, ok := merged[key]
		if !ok {
			continue
		}
		_, err = tx.ExecContext(ctx,
			`INSERT INTO usage_daily_models
				(client_id, device_id, date, model_name, total_tokens, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, requests, errors)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			 ON CONFLICT(client_id, device_id, date, model_name) DO UPDATE SET
				total_tokens = excluded.total_tokens,
				input_tokens = excluded.input_tokens,
				output_tokens = excluded.output_tokens,
				cache_read_tokens = excluded.cache_read_tokens,
				cache_write_tokens = excluded.cache_write_tokens,
				requests = excluded.requests,
				errors = excluded.errors`,
			in.ClientID, deviceID, record.Date, record.ModelName, record.TotalTokens, record.InputTokens,
			record.OutputTokens, record.CacheReadTokens, record.CacheWriteTokens, record.Requests, record.Errors,
		)
		if err != nil {
			return fmt.Errorf("upsert usage row: %w", err)
		}
	}

	if len(in.Hourly) > 0 {
		if _, err := tx.ExecContext(ctx,
			`DELETE FROM usage_hourly WHERE client_id = ? AND device_id = ?`,
			in.ClientID, deviceID,
		); err != nil {
			return fmt.Errorf("replace device hourly rows: %w", err)
		}
		hourlyMerged := make(map[string]HourlyRecord, len(in.Hourly))
		for _, item := range in.Hourly {
			previous := hourlyMerged[item.HourKey]
			previous.HourKey = item.HourKey
			previous.TotalTokens += item.TotalTokens
			previous.Requests += item.Requests
			hourlyMerged[item.HourKey] = previous
		}
		for _, item := range hourlyMerged {
			if _, err := tx.ExecContext(ctx,
				`INSERT INTO usage_hourly (client_id, device_id, hour_key, total_tokens, requests)
				 VALUES (?, ?, ?, ?, ?)`,
				in.ClientID, deviceID, item.HourKey, item.TotalTokens, item.Requests,
			); err != nil {
				return fmt.Errorf("insert hourly row: %w", err)
			}
		}
		hourlyCutoff := s.now().AddDate(0, 0, -7).Format("2006-01-02 15")
		if _, err := tx.ExecContext(ctx,
			`DELETE FROM usage_hourly WHERE hour_key < ?`,
			hourlyCutoff,
		); err != nil {
			return fmt.Errorf("prune hourly rows: %w", err)
		}
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit report transaction: %w", err)
	}
	return nil
}

type UserProfile struct {
	ClientID       string
	DisplayName    string
	LastReportedAt string
	Exists         bool
}

func (s *Store) User(ctx context.Context, clientID string) (UserProfile, error) {
	var profile UserProfile
	var lastReported sql.NullString
	err := s.db.QueryRowContext(ctx,
		`SELECT client_id, display_name, last_reported_at FROM users WHERE client_id = ?`, clientID,
	).Scan(&profile.ClientID, &profile.DisplayName, &lastReported)
	if errors.Is(err, sql.ErrNoRows) {
		return UserProfile{}, nil
	}
	if err != nil {
		return UserProfile{}, fmt.Errorf("load user: %w", err)
	}
	profile.Exists = true
	if lastReported.Valid {
		profile.LastReportedAt = lastReported.String
	}
	return profile, nil
}
