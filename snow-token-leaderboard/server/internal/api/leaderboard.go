package api

import (
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/kedou/snow-token-leaderboard/internal/store"
)

type leaderboardItemView struct {
	Rank             int64    `json:"rank"`
	ClientID         string   `json:"clientId"`
	DisplayName      string   `json:"displayName"`
	TotalTokens      int64    `json:"totalTokens"`
	InputTokens      int64    `json:"inputTokens"`
	CacheReadTokens  int64    `json:"cacheReadTokens"`
	CacheWriteTokens int64    `json:"cacheWriteTokens"`
	OutputTokens     int64    `json:"outputTokens"`
	CacheHitRate     float64  `json:"cacheHitRate"`
	Requests         int64    `json:"requests"`
	Errors           int64    `json:"errors"`
	TopModel         string   `json:"topModel"`
	LastReportedAt   string   `json:"lastReportedAt"`
	Flags            []string `json:"flags,omitempty"`
	Hourly           []int64  `json:"hourly"`
}

type leaderboardResponse struct {
	Range      string                `json:"range"`
	SortBy     string                `json:"sortBy"`
	Page       int                   `json:"page"`
	PageSize   int                   `json:"pageSize"`
	Total      int64                 `json:"total"`
	TotalUsers int64                 `json:"totalUsers"`
	Items      []leaderboardItemView `json:"items"`
}

func (s *server) handleLeaderboard(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()
	rng := resolveRange(query.Get("range"))
	if !store.IsValidRange(rng) {
		writeError(w, http.StatusBadRequest, "invalid_range", "range 必须为 today、7d、30d 或 all")
		return
	}
	sortBy := strings.TrimSpace(query.Get("sortBy"))
	if sortBy == "" {
		sortBy = string(store.SortTotalTokens)
	}
	if !store.IsValidSort(sortBy) {
		writeError(w, http.StatusBadRequest, "invalid_sort", "sortBy 必须为 total_tokens、output_tokens、requests 或 cache_hit_rate")
		return
	}
	search := query.Get("search")
	if utf8.RuneCountInString(search) > maxSearchRunes {
		writeError(w, http.StatusBadRequest, "invalid_search", "search 最长 64 个字符")
		return
	}
	page, ok := positiveInt(query.Get("page"), 1)
	if !ok {
		writeError(w, http.StatusBadRequest, "invalid_page", "page 必须为大于等于 1 的整数")
		return
	}
	pageSize, ok := positiveInt(query.Get("pageSize"), 50)
	if !ok || pageSize > 200 {
		writeError(w, http.StatusBadRequest, "invalid_page_size", "pageSize 必须为 1-200 的整数")
		return
	}

	now := s.now()
	window, err := store.ResolveWindow(rng, now)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_range", "range 必须为 today、7d、30d 或 all")
		return
	}
	pageData, err := s.store.Leaderboard(r.Context(), store.LeaderboardQuery{
		Window:   window,
		Sort:     store.SortKey(sortBy),
		Search:   search,
		Page:     page,
		PageSize: pageSize,
	})
	if err != nil {
		slog.Error("query leaderboard failed", "error", err)
		writeError(w, http.StatusInternalServerError, "internal_error", "服务端内部错误")
		return
	}

	hourKeys := make([]string, 24)
	for index := 0; index < 24; index++ {
		hourKeys[index] = now.Add(-time.Duration(23-index) * time.Hour).Format("2006-01-02 15")
	}
	clientIDs := make([]string, 0, len(pageData.Items))
	for _, item := range pageData.Items {
		clientIDs = append(clientIDs, item.ClientID)
	}
	hourlyMap, err := s.store.HourlyByClients(r.Context(), clientIDs, hourKeys)
	if err != nil {
		slog.Error("query hourly usage failed", "error", err)
		writeError(w, http.StatusInternalServerError, "internal_error", "服务端内部错误")
		return
	}

	items := make([]leaderboardItemView, 0, len(pageData.Items))
	for _, item := range pageData.Items {
		hourly := make([]int64, len(hourKeys))
		if buckets := hourlyMap[item.ClientID]; buckets != nil {
			for index, key := range hourKeys {
				hourly[index] = buckets[key]
			}
		}
		items = append(items, leaderboardItemView{
			Rank:             item.Rank,
			ClientID:         item.ClientID,
			DisplayName:      item.DisplayName,
			TotalTokens:      item.TotalTokens,
			InputTokens:      item.InputTokens,
			CacheReadTokens:  item.CacheReadTokens,
			CacheWriteTokens: item.CacheWriteTokens,
			OutputTokens:     item.OutputTokens,
			CacheHitRate:     ratio(item.CacheReadTokens, item.InputTokens+item.CacheReadTokens+item.CacheWriteTokens),
			Requests:         item.Requests,
			Errors:           item.Errors,
			TopModel:         item.TopModel,
			LastReportedAt:   item.LastReportedAt,
			Flags:            leaderboardFlags(item, now),
			Hourly:           hourly,
		})
	}

	writeJSON(w, http.StatusOK, leaderboardResponse{
		Range:      rng,
		SortBy:     sortBy,
		Page:       page,
		PageSize:   pageSize,
		Total:      pageData.Total,
		TotalUsers: pageData.TotalUsers,
		Items:      items,
	})
}

func leaderboardFlags(item store.UserAggregate, now time.Time) []string {
	flags := make([]string, 0, 2)
	if item.Requests > 0 && item.TotalTokens/item.Requests > 2_000_000 {
		flags = append(flags, "high_avg")
	}
	if item.CreatedAt != "" {
		if created, err := time.Parse(time.RFC3339, item.CreatedAt); err == nil {
			if now.Sub(created) < 24*time.Hour && item.TotalTokens > 100_000_000 {
				flags = append(flags, "new_account")
			}
		}
	}
	return flags
}

func positiveInt(raw string, fallback int) (int, bool) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return fallback, true
	}
	value, err := strconv.Atoi(trimmed)
	if err != nil || value < 1 {
		return 0, false
	}
	return value, true
}
