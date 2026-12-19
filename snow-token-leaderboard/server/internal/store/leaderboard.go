package store

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
)

type SortKey string

const (
	SortTotalTokens  SortKey = "total_tokens"
	SortOutputTokens SortKey = "output_tokens"
	SortRequests     SortKey = "requests"
	SortCacheHitRate SortKey = "cache_hit_rate"
)

func IsValidSort(sort string) bool {
	switch SortKey(sort) {
	case SortTotalTokens, SortOutputTokens, SortRequests, SortCacheHitRate:
		return true
	}
	return false
}

type UserAggregate struct {
	Rank             int64
	ClientID         string
	DisplayName      string
	TotalTokens      int64
	InputTokens      int64
	CacheReadTokens  int64
	CacheWriteTokens int64
	OutputTokens     int64
	Requests         int64
	Errors           int64
	TopModel         string
	LastReportedAt   string
	CreatedAt        string
}

type LeaderboardQuery struct {
	Window   Window
	Sort     SortKey
	Search   string
	Page     int
	PageSize int
}

type LeaderboardPage struct {
	Items      []UserAggregate
	Total      int64
	TotalUsers int64
}

func (s *Store) Leaderboard(ctx context.Context, q LeaderboardQuery) (LeaderboardPage, error) {
	condition, windowArgs := q.Window.clause()
	base := `WITH agg AS (
		SELECT client_id,
			SUM(total_tokens) AS total_tokens,
			SUM(input_tokens) AS input_tokens,
			SUM(cache_read_tokens) AS cache_read_tokens,
			SUM(cache_write_tokens) AS cache_write_tokens,
			SUM(output_tokens) AS output_tokens,
			SUM(requests) AS requests,
			SUM(errors) AS errors
		FROM usage_daily_models
		WHERE ` + condition + `
		GROUP BY client_id
		HAVING SUM(total_tokens) > 0
	),
	ranked AS (
		SELECT a.client_id AS client_id,
			a.total_tokens AS total_tokens,
			a.input_tokens AS input_tokens,
			a.cache_read_tokens AS cache_read_tokens,
			a.cache_write_tokens AS cache_write_tokens,
			a.output_tokens AS output_tokens,
			a.requests AS requests,
			a.errors AS errors,
			u.display_name AS display_name,
			u.last_reported_at AS last_reported_at,
			u.created_at AS created_at,
			ROW_NUMBER() OVER (ORDER BY a.total_tokens DESC, u.display_name ASC, a.client_id ASC) AS token_rank
		FROM agg a
		JOIN users u ON u.client_id = a.client_id
	)`

	searchFilter := ""
	searchArgs := make([]any, 0, 1)
	if q.Search != "" {
		searchFilter = ` WHERE instr(lower(display_name), lower(?)) > 0`
		searchArgs = append(searchArgs, q.Search)
	}

	var totalUsers int64
	countUsersQuery := base + ` SELECT COUNT(*) FROM ranked`
	if err := s.db.QueryRowContext(ctx, countUsersQuery, windowArgs...).Scan(&totalUsers); err != nil {
		return LeaderboardPage{}, fmt.Errorf("count leaderboard users: %w", err)
	}

	var total int64
	countQuery := base + ` SELECT COUNT(*) FROM ranked` + searchFilter
	countArgs := append(append([]any{}, windowArgs...), searchArgs...)
	if err := s.db.QueryRowContext(ctx, countQuery, countArgs...).Scan(&total); err != nil {
		return LeaderboardPage{}, fmt.Errorf("count leaderboard matches: %w", err)
	}

	offset := (q.Page - 1) * q.PageSize
	itemsQuery := base + ` SELECT token_rank, client_id, display_name, total_tokens, input_tokens,
		cache_read_tokens, cache_write_tokens, output_tokens, requests, errors,
		COALESCE(last_reported_at, ''), COALESCE(created_at, '')
		FROM ranked` + searchFilter + ` ORDER BY ` + orderClause(q.Sort) + ` LIMIT ? OFFSET ?`
	itemsArgs := append(append([]any{}, windowArgs...), searchArgs...)
	itemsArgs = append(itemsArgs, q.PageSize, offset)

	rows, err := s.db.QueryContext(ctx, itemsQuery, itemsArgs...)
	if err != nil {
		return LeaderboardPage{}, fmt.Errorf("query leaderboard: %w", err)
	}
	defer rows.Close()

	page := LeaderboardPage{Total: total, TotalUsers: totalUsers, Items: []UserAggregate{}}
	for rows.Next() {
		var item UserAggregate
		var lastReported sql.NullString
		var createdAt sql.NullString
		if err := rows.Scan(
			&item.Rank, &item.ClientID, &item.DisplayName, &item.TotalTokens, &item.InputTokens,
			&item.CacheReadTokens, &item.CacheWriteTokens, &item.OutputTokens, &item.Requests, &item.Errors,
			&lastReported, &createdAt,
		); err != nil {
			return LeaderboardPage{}, fmt.Errorf("scan leaderboard row: %w", err)
		}
		if lastReported.Valid {
			item.LastReportedAt = lastReported.String
		}
		if createdAt.Valid {
			item.CreatedAt = createdAt.String
		}
		page.Items = append(page.Items, item)
	}
	if err := rows.Err(); err != nil {
		return LeaderboardPage{}, fmt.Errorf("iterate leaderboard rows: %w", err)
	}

	if len(page.Items) > 0 {
		topModels, err := s.topModels(ctx, q.Window, page.Items)
		if err != nil {
			return LeaderboardPage{}, err
		}
		for i := range page.Items {
			page.Items[i].TopModel = topModels[page.Items[i].ClientID]
		}
	}
	return page, nil
}

func orderClause(sort SortKey) string {
	switch sort {
	case SortOutputTokens:
		return "output_tokens DESC, display_name ASC, client_id ASC"
	case SortRequests:
		return "requests DESC, display_name ASC, client_id ASC"
	case SortCacheHitRate:
		return "COALESCE(CAST(cache_read_tokens AS REAL) / NULLIF(input_tokens + cache_read_tokens + cache_write_tokens, 0), 0.0) DESC, total_tokens DESC, display_name ASC, client_id ASC"
	default:
		return "total_tokens DESC, display_name ASC, client_id ASC"
	}
}

func (s *Store) topModels(ctx context.Context, window Window, items []UserAggregate) (map[string]string, error) {
	condition, windowArgs := window.clause()
	placeholders := make([]string, 0, len(items))
	args := make([]any, 0, len(items)+len(windowArgs))
	args = append(args, windowArgs...)
	for _, item := range items {
		placeholders = append(placeholders, "?")
		args = append(args, item.ClientID)
	}
	query := `SELECT client_id, model_name, SUM(total_tokens) AS tokens
		FROM usage_daily_models
		WHERE ` + condition + ` AND model_name <> '' AND client_id IN (` + strings.Join(placeholders, ",") + `)
		GROUP BY client_id, model_name`

	rows, err := s.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("query top models: %w", err)
	}
	defer rows.Close()

	type candidate struct {
		tokens  int64
		display string
	}
	best := make(map[string]map[string]candidate, len(items))
	for rows.Next() {
		var clientID, modelName string
		var tokens int64
		if err := rows.Scan(&clientID, &modelName, &tokens); err != nil {
			return nil, fmt.Errorf("scan top model: %w", err)
		}
		key := ModelKey(modelName)
		if key == "" {
			continue
		}
		byKey := best[clientID]
		if byKey == nil {
			byKey = make(map[string]candidate)
			best[clientID] = byKey
		}
		display := ModelDisplay(modelName)
		current, seen := byKey[key]
		if !seen || tokens > current.tokens || (tokens == current.tokens && display < current.display) {
			byKey[key] = candidate{tokens: tokens, display: display}
		}
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate top models: %w", err)
	}

	result := make(map[string]string, len(items))
	for clientID, byKey := range best {
		var top candidate
		first := true
		for _, value := range byKey {
			if first || value.tokens > top.tokens || (value.tokens == top.tokens && value.display < top.display) {
				top = value
				first = false
			}
		}
		if !first {
			result[clientID] = top.display
		}
	}
	return result, nil
}
