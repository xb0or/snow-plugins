package api

import (
	"log/slog"
	"math"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/kedou/snow-token-leaderboard/internal/store"
)

func ratio(numerator int64, denominator int64) float64 {
	if denominator == 0 {
		return 0
	}
	return roundDigits(float64(numerator)/float64(denominator), 6)
}

func successRatio(requests int64, errors int64) float64 {
	if requests == 0 {
		return 1
	}
	return roundDigits(float64(requests-errors)/float64(requests), 6)
}

func average(value int64, divisor int64) float64 {
	if divisor == 0 {
		return 0
	}
	return roundDigits(float64(value)/float64(divisor), 2)
}

func roundDigits(value float64, digits int) float64 {
	factor := math.Pow(10, float64(digits))
	rounded := math.Round(value*factor) / factor
	if rounded == 0 {
		return 0
	}
	return rounded
}

type dailyItemView struct {
	Date                string `json:"date"`
	UncachedInputTokens int64  `json:"uncachedInputTokens"`
	CacheReadTokens     int64  `json:"cacheReadTokens"`
	CacheWriteTokens    int64  `json:"cacheWriteTokens"`
	OutputTokens        int64  `json:"outputTokens"`
	TotalTokens         int64  `json:"totalTokens"`
	Requests            int64  `json:"requests"`
	Errors              int64  `json:"errors"`
}

type globalStatsResponse struct {
	Range                string          `json:"range"`
	Days                 int64           `json:"days"`
	FirstDate            string          `json:"firstDate"`
	LastDate             string          `json:"lastDate"`
	TotalTokens          int64           `json:"totalTokens"`
	AvgDailyTokens       float64         `json:"avgDailyTokens"`
	UncachedInputTokens  int64           `json:"uncachedInputTokens"`
	CacheReadTokens      int64           `json:"cacheReadTokens"`
	CacheWriteTokens     int64           `json:"cacheWriteTokens"`
	InputTokens          int64           `json:"inputTokens"`
	OutputTokens         int64           `json:"outputTokens"`
	AvgDailyOutputTokens float64         `json:"avgDailyOutputTokens"`
	CacheHitRate         float64         `json:"cacheHitRate"`
	Requests             int64           `json:"requests"`
	Errors               int64           `json:"errors"`
	SuccessRate          float64         `json:"successRate"`
	Users                int64           `json:"users"`
	Daily                []dailyItemView `json:"daily"`
}

func (s *server) handleGlobalStats(w http.ResponseWriter, r *http.Request) {
	rng := resolveRange(r.URL.Query().Get("range"))
	if !store.IsValidRange(rng) {
		writeError(w, http.StatusBadRequest, "invalid_range", "range 必须为 today、7d、30d 或 all")
		return
	}
	stats, err := s.store.GlobalStats(r.Context(), rng, s.now())
	if err != nil {
		slog.Error("query global stats failed", "error", err)
		writeError(w, http.StatusInternalServerError, "internal_error", "服务端内部错误")
		return
	}

	daily := make([]dailyItemView, 0, len(stats.Daily))
	for _, day := range stats.Daily {
		daily = append(daily, dailyItemView{
			Date:                day.Date,
			UncachedInputTokens: day.UncachedInputTokens,
			CacheReadTokens:     day.CacheReadTokens,
			CacheWriteTokens:    day.CacheWriteTokens,
			OutputTokens:        day.OutputTokens,
			TotalTokens:         day.TotalTokens,
			Requests:            day.Requests,
			Errors:              day.Errors,
		})
	}

	writeJSON(w, http.StatusOK, globalStatsResponse{
		Range:                rng,
		Days:                 stats.Days,
		FirstDate:            stats.FirstDate,
		LastDate:             stats.LastDate,
		TotalTokens:          stats.TotalTokens,
		AvgDailyTokens:       average(stats.TotalTokens, stats.Days),
		UncachedInputTokens:  stats.UncachedInputTokens,
		CacheReadTokens:      stats.CacheReadTokens,
		CacheWriteTokens:     stats.CacheWriteTokens,
		InputTokens:          stats.InputTokens,
		OutputTokens:         stats.OutputTokens,
		AvgDailyOutputTokens: average(stats.OutputTokens, stats.Days),
		CacheHitRate:         ratio(stats.CacheReadTokens, stats.InputTokens),
		Requests:             stats.Requests,
		Errors:               stats.Errors,
		SuccessRate:          successRatio(stats.Requests, stats.Errors),
		Users:                stats.Users,
		Daily:                daily,
	})
}

type modelStatView struct {
	ModelName           string  `json:"modelName"`
	TotalTokens         int64   `json:"totalTokens"`
	InputTokens         int64   `json:"inputTokens"`
	CacheReadTokens     int64   `json:"cacheReadTokens"`
	CacheWriteTokens    int64   `json:"cacheWriteTokens"`
	OutputTokens        int64   `json:"outputTokens"`
	CacheHitRate        float64 `json:"cacheHitRate"`
	Requests            int64   `json:"requests"`
	Errors              int64   `json:"errors"`
	Users               int64   `json:"users"`
	AvgTokensPerRequest float64 `json:"avgTokensPerRequest"`
	Share               float64 `json:"share"`
	FirstDate           string  `json:"firstDate"`
	LastDate            string  `json:"lastDate"`
	ActiveDays          int64   `json:"activeDays"`
}

type modelStatsResponse struct {
	Range       string          `json:"range"`
	TotalTokens int64           `json:"totalTokens"`
	TotalModels int64           `json:"totalModels"`
	Truncated   bool            `json:"truncated"`
	Items       []modelStatView `json:"items"`
}

type userModelsResponse struct {
	ClientID    string          `json:"clientId"`
	Range       string          `json:"range"`
	TotalTokens int64           `json:"totalTokens"`
	TotalModels int64           `json:"totalModels"`
	Truncated   bool            `json:"truncated"`
	Items       []modelStatView `json:"items"`
}

func buildModelViews(items []store.ModelStat, totalTokens int64) []modelStatView {
	views := make([]modelStatView, 0, len(items))
	for _, item := range items {
		inputTotal := item.InputTokens + item.CacheReadTokens + item.CacheWriteTokens
		views = append(views, modelStatView{
			ModelName:           item.ModelName,
			TotalTokens:         item.TotalTokens,
			InputTokens:         item.InputTokens,
			CacheReadTokens:     item.CacheReadTokens,
			CacheWriteTokens:    item.CacheWriteTokens,
			OutputTokens:        item.OutputTokens,
			CacheHitRate:        ratio(item.CacheReadTokens, inputTotal),
			Requests:            item.Requests,
			Errors:              item.Errors,
			Users:               item.Users,
			AvgTokensPerRequest: average(item.TotalTokens, item.Requests),
			Share:               ratio(item.TotalTokens, totalTokens),
			FirstDate:           item.FirstDate,
			LastDate:            item.LastDate,
			ActiveDays:          item.ActiveDays,
		})
	}
	return views
}

func (s *server) handleModelStats(w http.ResponseWriter, r *http.Request) {
	rng := resolveRange(r.URL.Query().Get("range"))
	if !store.IsValidRange(rng) {
		writeError(w, http.StatusBadRequest, "invalid_range", "range 必须为 today、7d、30d 或 all")
		return
	}
	res, err := s.store.ModelStats(r.Context(), rng, s.now())
	if err != nil {
		slog.Error("query model stats failed", "error", err)
		writeError(w, http.StatusInternalServerError, "internal_error", "服务端内部错误")
		return
	}
	writeJSON(w, http.StatusOK, modelStatsResponse{
		Range:       rng,
		TotalTokens: res.TotalTokens,
		TotalModels: res.TotalModels,
		Truncated:   res.Truncated,
		Items:       buildModelViews(res.Items, res.TotalTokens),
	})
}

func (s *server) handleUserModels(w http.ResponseWriter, r *http.Request) {
	clientID := strings.TrimSpace(chi.URLParam(r, "clientId"))
	if clientID == "" {
		writeError(w, http.StatusBadRequest, "missing_client_id", "缺少 clientId")
		return
	}
	rng := resolveRange(r.URL.Query().Get("range"))
	if !store.IsValidRange(rng) {
		writeError(w, http.StatusBadRequest, "invalid_range", "range 必须为 today、7d、30d 或 all")
		return
	}
	res, err := s.store.UserModels(r.Context(), clientID, rng, s.now())
	if err != nil {
		slog.Error("query user models failed", "error", err)
		writeError(w, http.StatusInternalServerError, "internal_error", "服务端内部错误")
		return
	}
	writeJSON(w, http.StatusOK, userModelsResponse{
		ClientID:    clientID,
		Range:       rng,
		TotalTokens: res.TotalTokens,
		TotalModels: res.TotalModels,
		Truncated:   res.Truncated,
		Items:       buildModelViews(res.Items, res.TotalTokens),
	})
}
