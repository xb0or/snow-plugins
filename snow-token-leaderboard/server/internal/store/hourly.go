package store

import (
	"context"
	"fmt"
	"strings"
)

func (s *Store) HourlyByClients(ctx context.Context, clientIDs []string, hourKeys []string) (map[string]map[string]int64, error) {
	result := make(map[string]map[string]int64)
	if len(clientIDs) == 0 || len(hourKeys) == 0 {
		return result, nil
	}
	clientPlaceholders := make([]string, len(clientIDs))
	args := make([]any, 0, len(clientIDs)+len(hourKeys))
	for i, id := range clientIDs {
		clientPlaceholders[i] = "?"
		args = append(args, id)
	}
	hourPlaceholders := make([]string, len(hourKeys))
	for i, key := range hourKeys {
		hourPlaceholders[i] = "?"
		args = append(args, key)
	}
	query := `SELECT client_id, hour_key, SUM(total_tokens)
		FROM usage_hourly
		WHERE client_id IN (` + strings.Join(clientPlaceholders, ",") + `)
		  AND hour_key IN (` + strings.Join(hourPlaceholders, ",") + `)
		GROUP BY client_id, hour_key`
	rows, err := s.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("query hourly usage: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var clientID, hourKey string
		var tokens int64
		if err := rows.Scan(&clientID, &hourKey, &tokens); err != nil {
			return nil, fmt.Errorf("scan hourly usage: %w", err)
		}
		buckets := result[clientID]
		if buckets == nil {
			buckets = make(map[string]int64)
			result[clientID] = buckets
		}
		buckets[hourKey] = tokens
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate hourly usage: %w", err)
	}
	return result, nil
}
