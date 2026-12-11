package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"
)

type DailyStat struct {
	Date                string
	UncachedInputTokens int64
	CacheReadTokens     int64
	CacheWriteTokens    int64
	OutputTokens        int64
	TotalTokens         int64
	Requests            int64
	Errors              int64
}

type GlobalStats struct {
	Days                int64
	FirstDate           string
	LastDate            string
	TotalTokens         int64
	UncachedInputTokens int64
	CacheReadTokens     int64
	CacheWriteTokens    int64
	InputTokens         int64
	OutputTokens        int64
	Requests            int64
	Errors              int64
	Users               int64
	Daily               []DailyStat
}

func (s *Store) GlobalStats(ctx context.Context, rng string, now time.Time) (GlobalStats, error) {
	window, err := ResolveWindow(rng, now)
	if err != nil {
		return GlobalStats{}, err
	}
	start, end, err := s.statsBounds(ctx, window)
	if err != nil {
		return GlobalStats{}, err
	}

	condition, args := Window{Start: start, End: end, HasStart: true}.clause()
	var stats GlobalStats
	err = s.db.QueryRowContext(ctx,
		`SELECT COALESCE(SUM(total_tokens), 0),
			COALESCE(SUM(input_tokens), 0),
			COALESCE(SUM(cache_read_tokens), 0),
			COALESCE(SUM(cache_write_tokens), 0),
			COALESCE(SUM(output_tokens), 0),
			COALESCE(SUM(requests), 0),
			COALESCE(SUM(errors), 0)
		 FROM usage_daily_models WHERE `+condition, args...,
	).Scan(
		&stats.TotalTokens, &stats.UncachedInputTokens, &stats.CacheReadTokens,
		&stats.CacheWriteTokens, &stats.OutputTokens, &stats.Requests, &stats.Errors,
	)
	if err != nil {
		return GlobalStats{}, fmt.Errorf("aggregate global stats: %w", err)
	}
	stats.InputTokens = stats.UncachedInputTokens + stats.CacheReadTokens + stats.CacheWriteTokens

	err = s.db.QueryRowContext(ctx,
		`SELECT COUNT(*) FROM (
			SELECT client_id FROM usage_daily_models
			WHERE `+condition+`
			GROUP BY client_id
			HAVING SUM(total_tokens) > 0
		)`, args...,
	).Scan(&stats.Users)
	if err != nil {
		return GlobalStats{}, fmt.Errorf("count active users: %w", err)
	}

	rows, err := s.db.QueryContext(ctx,
		`SELECT date,
			COALESCE(SUM(input_tokens), 0),
			COALESCE(SUM(cache_read_tokens), 0),
			COALESCE(SUM(cache_write_tokens), 0),
			COALESCE(SUM(output_tokens), 0),
			COALESCE(SUM(total_tokens), 0),
			COALESCE(SUM(requests), 0),
			COALESCE(SUM(errors), 0)
		 FROM usage_daily_models
		 WHERE `+condition+`
		 GROUP BY date
		 ORDER BY date ASC`, args...,
	)
	if err != nil {
		return GlobalStats{}, fmt.Errorf("query daily stats: %w", err)
	}
	dailyByDate := make(map[string]DailyStat)
	for rows.Next() {
		var day DailyStat
		if err := rows.Scan(
			&day.Date, &day.UncachedInputTokens, &day.CacheReadTokens, &day.CacheWriteTokens,
			&day.OutputTokens, &day.TotalTokens, &day.Requests, &day.Errors,
		); err != nil {
			rows.Close()
			return GlobalStats{}, fmt.Errorf("scan daily stats: %w", err)
		}
		dailyByDate[day.Date] = day
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return GlobalStats{}, fmt.Errorf("iterate daily stats: %w", err)
	}
	rows.Close()

	dates := enumerateDates(start, end)
	stats.Daily = make([]DailyStat, 0, len(dates))
	for _, date := range dates {
		if day, ok := dailyByDate[date]; ok {
			stats.Daily = append(stats.Daily, day)
			continue
		}
		stats.Daily = append(stats.Daily, DailyStat{Date: date})
	}
	stats.FirstDate = start
	stats.LastDate = end
	stats.Days = int64(len(stats.Daily))
	return stats, nil
}

func (s *Store) statsBounds(ctx context.Context, window Window) (string, string, error) {
	if window.HasStart {
		return window.Start, window.End, nil
	}
	start := window.End
	var earliest sql.NullString
	err := s.db.QueryRowContext(ctx,
		`SELECT MIN(date) FROM usage_daily_models WHERE date <= ?`, window.End,
	).Scan(&earliest)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return "", "", fmt.Errorf("query earliest usage date: %w", err)
	}
	if earliest.Valid && earliest.String < start {
		start = earliest.String
	}
	floor := shiftDays(window.End, -365)
	if start < floor {
		start = floor
	}
	return start, window.End, nil
}

type ModelStat struct {
	ModelName        string
	TotalTokens      int64
	InputTokens      int64
	CacheReadTokens  int64
	CacheWriteTokens int64
	OutputTokens     int64
	Requests         int64
	Errors           int64
	Users            int64
	FirstDate        string
	LastDate         string
	ActiveDays       int64
}

type ModelStatsResult struct {
	TotalTokens int64
	TotalModels int64
	Truncated   bool
	Items       []ModelStat
}

type UserModelsResult struct {
	ClientID    string
	TotalTokens int64
	TotalModels int64
	Truncated   bool
	Items       []ModelStat
}

func (s *Store) ModelStats(ctx context.Context, rng string, now time.Time) (ModelStatsResult, error) {
	window, err := ResolveWindow(rng, now)
	if err != nil {
		return ModelStatsResult{}, err
	}
	start, end, err := s.statsBounds(ctx, window)
	if err != nil {
		return ModelStatsResult{}, err
	}
	condition, args := Window{Start: start, End: end, HasStart: true}.clause()

	var totalTokens int64
	if err := s.db.QueryRowContext(ctx,
		`SELECT COALESCE(SUM(total_tokens), 0) FROM usage_daily_models
		 WHERE `+condition+` AND model_name <> ''`, args...,
	).Scan(&totalTokens); err != nil {
		return ModelStatsResult{}, fmt.Errorf("sum model stats tokens: %w", err)
	}

	var totalModels int64
	if err := s.db.QueryRowContext(ctx,
		`SELECT COUNT(*) FROM (
			SELECT model_name FROM usage_daily_models
			WHERE `+condition+` AND model_name <> ''
			GROUP BY model_name
			HAVING SUM(total_tokens) > 0
		)`, args...,
	).Scan(&totalModels); err != nil {
		return ModelStatsResult{}, fmt.Errorf("count model stats models: %w", err)
	}

	query := `SELECT model_name,
			COALESCE(SUM(total_tokens), 0),
			COALESCE(SUM(input_tokens), 0),
			COALESCE(SUM(cache_read_tokens), 0),
			COALESCE(SUM(cache_write_tokens), 0),
			COALESCE(SUM(output_tokens), 0),
			COALESCE(SUM(requests), 0),
			COALESCE(SUM(errors), 0),
			COUNT(DISTINCT client_id),
			COALESCE(MIN(date), ''),
			COALESCE(MAX(date), ''),
			COUNT(DISTINCT date)
		FROM usage_daily_models
		WHERE ` + condition + ` AND model_name <> ''
		GROUP BY model_name
		HAVING SUM(total_tokens) > 0
		ORDER BY SUM(total_tokens) DESC, model_name ASC
		LIMIT 200`

	rows, err := s.db.QueryContext(ctx, query, args...)
	if err != nil {
		return ModelStatsResult{}, fmt.Errorf("query model stats: %w", err)
	}
	defer rows.Close()

	result := ModelStatsResult{TotalTokens: totalTokens, TotalModels: totalModels, Truncated: totalModels > 200, Items: []ModelStat{}}
	for rows.Next() {
		var item ModelStat
		if err := rows.Scan(
			&item.ModelName, &item.TotalTokens, &item.InputTokens,
			&item.CacheReadTokens, &item.CacheWriteTokens, &item.OutputTokens,
			&item.Requests, &item.Errors, &item.Users,
			&item.FirstDate, &item.LastDate, &item.ActiveDays,
		); err != nil {
			return ModelStatsResult{}, fmt.Errorf("scan model stat: %w", err)
		}
		result.Items = append(result.Items, item)
	}
	if err := rows.Err(); err != nil {
		return ModelStatsResult{}, fmt.Errorf("iterate model stats: %w", err)
	}
	return result, nil
}

func (s *Store) UserModels(ctx context.Context, clientID string, rng string, now time.Time) (UserModelsResult, error) {
	window, err := ResolveWindow(rng, now)
	if err != nil {
		return UserModelsResult{}, err
	}
	start, end, err := s.statsBounds(ctx, window)
	if err != nil {
		return UserModelsResult{}, err
	}
	condition, windowArgs := Window{Start: start, End: end, HasStart: true}.clause()
	args := make([]any, 0, len(windowArgs)+1)
	args = append(args, clientID)
	args = append(args, windowArgs...)

	var totalTokens int64
	if err := s.db.QueryRowContext(ctx,
		`SELECT COALESCE(SUM(total_tokens), 0) FROM usage_daily_models
		 WHERE client_id = ? AND `+condition+` AND model_name <> ''`, args...,
	).Scan(&totalTokens); err != nil {
		return UserModelsResult{}, fmt.Errorf("sum user models tokens: %w", err)
	}

	var totalModels int64
	if err := s.db.QueryRowContext(ctx,
		`SELECT COUNT(*) FROM (
			SELECT model_name FROM usage_daily_models
			WHERE client_id = ? AND `+condition+` AND model_name <> ''
			GROUP BY model_name
			HAVING SUM(total_tokens) > 0
		)`, args...,
	).Scan(&totalModels); err != nil {
		return UserModelsResult{}, fmt.Errorf("count user models: %w", err)
	}

	query := `SELECT model_name,
			COALESCE(SUM(total_tokens), 0),
			COALESCE(SUM(input_tokens), 0),
			COALESCE(SUM(cache_read_tokens), 0),
			COALESCE(SUM(cache_write_tokens), 0),
			COALESCE(SUM(output_tokens), 0),
			COALESCE(SUM(requests), 0),
			COALESCE(SUM(errors), 0),
			1,
			COALESCE(MIN(date), ''),
			COALESCE(MAX(date), ''),
			COUNT(DISTINCT date)
		FROM usage_daily_models
		WHERE client_id = ? AND ` + condition + ` AND model_name <> ''
		GROUP BY model_name
		HAVING SUM(total_tokens) > 0
		ORDER BY SUM(total_tokens) DESC, model_name ASC
		LIMIT 200`

	rows, err := s.db.QueryContext(ctx, query, args...)
	if err != nil {
		return UserModelsResult{}, fmt.Errorf("query user models: %w", err)
	}
	defer rows.Close()

	result := UserModelsResult{ClientID: clientID, TotalTokens: totalTokens, TotalModels: totalModels, Truncated: totalModels > 200, Items: []ModelStat{}}
	for rows.Next() {
		var item ModelStat
		if err := rows.Scan(
			&item.ModelName, &item.TotalTokens, &item.InputTokens,
			&item.CacheReadTokens, &item.CacheWriteTokens, &item.OutputTokens,
			&item.Requests, &item.Errors, &item.Users,
			&item.FirstDate, &item.LastDate, &item.ActiveDays,
		); err != nil {
			return UserModelsResult{}, fmt.Errorf("scan user model: %w", err)
		}
		result.Items = append(result.Items, item)
	}
	if err := rows.Err(); err != nil {
		return UserModelsResult{}, fmt.Errorf("iterate user models: %w", err)
	}
	return result, nil
}
