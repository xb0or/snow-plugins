package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"time"

	"github.com/kedou/snow-token-leaderboard/internal/store"
)

type reportRecord struct {
	Date             string      `json:"date"`
	ModelName        string      `json:"modelName"`
	TotalTokens      json.Number `json:"totalTokens"`
	InputTokens      json.Number `json:"inputTokens"`
	OutputTokens     json.Number `json:"outputTokens"`
	CacheReadTokens  json.Number `json:"cacheReadTokens"`
	CacheWriteTokens json.Number `json:"cacheWriteTokens"`
	Requests         json.Number `json:"requests"`
	Errors           json.Number `json:"errors"`
}

type reportRequest struct {
	ClientID      string         `json:"clientId"`
	ClientSecret  string         `json:"clientSecret"`
	DeviceID      string         `json:"deviceId"`
	ReplaceDevice bool           `json:"replaceDevice"`
	DisplayName   string         `json:"displayName"`
	Range         string         `json:"range"`
	Records       []reportRecord `json:"records"`
}

func (s *server) handleReport(w http.ResponseWriter, r *http.Request) {
	if !s.reportIP.allow(clientIP(r)) {
		writeRateLimited(w)
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, maxBodyBytes)
	decoder := json.NewDecoder(r.Body)
	var payload reportRequest
	if err := decoder.Decode(&payload); err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			writeError(w, http.StatusRequestEntityTooLarge, "payload_too_large", "请求体超过 8 MiB 上限")
			return
		}
		writeError(w, http.StatusBadRequest, "invalid_request", "请求体不是合法的 JSON")
		return
	}
	if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		writeError(w, http.StatusBadRequest, "invalid_request", "请求体包含多余内容")
		return
	}

	if !validClientID(payload.ClientID) {
		writeError(w, http.StatusBadRequest, "invalid_client_id", "clientId 必须为 8-64 位 [A-Za-z0-9_-]")
		return
	}
	if !validClientSecret(payload.ClientSecret) {
		writeError(w, http.StatusBadRequest, "invalid_client_secret", "clientSecret 必须为 16-128 位可见 ASCII 字符")
		return
	}
	deviceID, ok := normalizeDeviceID(payload.DeviceID)
	if !ok {
		writeError(w, http.StatusBadRequest, "invalid_device_id", "deviceId 必须为 8-64 位 [A-Za-z0-9_-]")
		return
	}
	displayName, ok := normalizeDisplayName(payload.DisplayName)
	if !ok {
		writeError(w, http.StatusBadRequest, "invalid_display_name", "displayName 必须为 1-32 个字符且不含控制字符")
		return
	}
	if !store.IsValidRange(payload.Range) {
		writeError(w, http.StatusBadRequest, "invalid_range", "range 必须为 today、7d、30d 或 all")
		return
	}
	if len(payload.Records) > maxRecords {
		writeError(w, http.StatusBadRequest, "invalid_records", "records 最多 2000 条")
		return
	}
	if !s.reportClient.allow(payload.ClientID) {
		writeRateLimited(w)
		return
	}

	now := s.now()
	maxDate := now.AddDate(0, 0, 1).Format(store.DateLayout)
	records := make([]store.Record, 0, len(payload.Records))
	for index, raw := range payload.Records {
		record, code, message := buildRecord(raw, maxDate, index)
		if code != "" {
			writeError(w, http.StatusBadRequest, code, message)
			return
		}
		records = append(records, record)
	}

	err := s.store.Report(r.Context(), store.ReportInput{
		ClientID:      payload.ClientID,
		DeviceID:      deviceID,
		ReplaceDevice: payload.ReplaceDevice,
		SecretHash:    store.HashSecret(payload.ClientSecret),
		DisplayName:   displayName,
		Records:       records,
	})
	if errors.Is(err, store.ErrInvalidSecret) {
		writeError(w, http.StatusForbidden, "invalid_secret", "clientSecret 与已注册身份不匹配")
		return
	}
	if err != nil {
		slog.Error("report usage failed", "error", err, "clientId", payload.ClientID)
		writeError(w, http.StatusInternalServerError, "internal_error", "服务端内部错误")
		return
	}

	view, err := s.rankPayload(r, payload.ClientID, payload.Range, now)
	if err != nil {
		slog.Error("build rank response failed", "error", err, "clientId", payload.ClientID)
		writeError(w, http.StatusInternalServerError, "internal_error", "服务端内部错误")
		return
	}
	writeJSON(w, http.StatusOK, view)
}

func buildRecord(raw reportRecord, maxDate string, index int) (store.Record, string, string) {
	if !validUsageDate(raw.Date, maxDate) {
		return store.Record{}, "invalid_date", fmt.Sprintf("records[%d].date 必须为 2000-01-01 至明天的合法日期", index)
	}
	if !validModelName(raw.ModelName) {
		return store.Record{}, "invalid_model_name", fmt.Sprintf("records[%d].modelName 必须为 1-128 个字符且不含控制字符", index)
	}
	record := store.Record{Date: raw.Date, ModelName: raw.ModelName}
	fields := []struct {
		name   string
		value  json.Number
		target *int64
	}{
		{"totalTokens", raw.TotalTokens, &record.TotalTokens},
		{"inputTokens", raw.InputTokens, &record.InputTokens},
		{"outputTokens", raw.OutputTokens, &record.OutputTokens},
		{"cacheReadTokens", raw.CacheReadTokens, &record.CacheReadTokens},
		{"cacheWriteTokens", raw.CacheWriteTokens, &record.CacheWriteTokens},
		{"requests", raw.Requests, &record.Requests},
		{"errors", raw.Errors, &record.Errors},
	}
	for _, field := range fields {
		parsed, ok := parseCount(field.value)
		if !ok {
			return store.Record{}, "invalid_number", fmt.Sprintf("records[%d].%s 必须为 0 到 1e15 的整数", index, field.name)
		}
		*field.target = parsed
	}
	return record, "", ""
}

type prevUserView struct {
	DisplayName string `json:"displayName"`
	Tokens      int64  `json:"tokens"`
	GapTokens   int64  `json:"gapTokens"`
}

type nextUserView struct {
	DisplayName string `json:"displayName"`
	Tokens      int64  `json:"tokens"`
	LeadTokens  int64  `json:"leadTokens"`
}

type rankResponse struct {
	Rank           int64         `json:"rank"`
	TotalUsers     int64         `json:"totalUsers"`
	MyTokens       int64         `json:"myTokens"`
	Range          string        `json:"range"`
	PrevUser       *prevUserView `json:"prevUser"`
	NextUser       *nextUserView `json:"nextUser"`
	LeaderboardURL string        `json:"leaderboardUrl"`
	UpdatedAt      string        `json:"updatedAt"`
}

func (s *server) rankPayload(r *http.Request, clientID string, rng string, now time.Time) (rankResponse, error) {
	window, err := store.ResolveWindow(rng, now)
	if err != nil {
		return rankResponse{}, err
	}
	result, err := s.store.Rank(r.Context(), clientID, window)
	if err != nil {
		return rankResponse{}, err
	}
	view := rankResponse{
		Rank:           result.Rank,
		TotalUsers:     result.TotalUsers,
		MyTokens:       result.MyTokens,
		Range:          rng,
		LeaderboardURL: s.leaderboardURL(r, clientID),
		UpdatedAt:      now.Format(time.RFC3339),
	}
	if result.Prev != nil {
		view.PrevUser = &prevUserView{
			DisplayName: result.Prev.DisplayName,
			Tokens:      result.Prev.Tokens,
			GapTokens:   result.Prev.Tokens - result.MyTokens,
		}
	}
	if result.Next != nil {
		view.NextUser = &nextUserView{
			DisplayName: result.Next.DisplayName,
			Tokens:      result.Next.Tokens,
			LeadTokens:  result.MyTokens - result.Next.Tokens,
		}
	}
	return view, nil
}
