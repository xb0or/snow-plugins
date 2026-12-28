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

type hourlyReportItem struct {
	Hour        string      `json:"hour"`
	TotalTokens json.Number `json:"totalTokens"`
	Requests    json.Number `json:"requests"`
}

type reportRequest struct {
	ClientID      string             `json:"clientId"`
	ClientSecret  string             `json:"clientSecret"`
	DeviceID      string             `json:"deviceId"`
	ReplaceDevice bool               `json:"replaceDevice"`
	FullSync      bool               `json:"fullSync"`
	DisplayName   string             `json:"displayName"`
	Range         string             `json:"range"`
	Records       []reportRecord     `json:"records"`
	Hourly        []hourlyReportItem `json:"hourly"`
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
	hourly, code, message := buildHourly(payload.Hourly, now)
	if code != "" {
		writeError(w, http.StatusBadRequest, code, message)
		return
	}

	batchByDate := make(map[string]int64, len(records))
	for _, record := range records {
		batchByDate[record.Date] += record.TotalTokens
	}
	for _, total := range batchByDate {
		if total > maxBatchDateTokens {
			writeError(w, http.StatusBadRequest, "daily_limit", "同一日期本批上报超过 20B Tokens 上限")
			return
		}
	}
	if payload.ReplaceDevice && !s.replaceLimit.allow(payload.ClientID+":"+deviceID) {
		writeRateLimited(w)
		return
	}
	replaceKey := payload.ClientID + ":" + deviceID
	if !payload.ReplaceDevice && !payload.FullSync && s.inReplaceWindow(replaceKey, now) {
		payload.FullSync = true
	}

	err := s.store.Report(r.Context(), store.ReportInput{
		ClientID:      payload.ClientID,
		DeviceID:      deviceID,
		ReplaceDevice: payload.ReplaceDevice,
		FullSync:      payload.FullSync,
		SecretHash:    store.HashSecret(payload.ClientSecret),
		DisplayName:   displayName,
		Records:       records,
		Hourly:        hourly,
	})
	if err == nil && payload.ReplaceDevice {
		s.markReplaceWindow(replaceKey, now)
	}
	if errors.Is(err, store.ErrInvalidSecret) {
		writeError(w, http.StatusForbidden, "invalid_secret", "clientSecret 与已注册身份不匹配")
		return
	}
	if errors.Is(err, store.ErrDeviceLimit) {
		writeError(w, http.StatusConflict, "device_limit", "单账号最多绑定 10 台设备")
		return
	}
	if errors.Is(err, store.ErrStaleDate) {
		writeError(w, http.StatusBadRequest, "stale_date", "超过 30 天的历史日期需使用全量重同步")
		return
	}
	if errors.Is(err, store.ErrDailyLimit) {
		writeError(w, http.StatusBadRequest, "daily_limit", "单设备单日超过 20B 或单账号单日超过 50B Tokens 上限")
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
	if record.CacheWriteTokens > record.InputTokens || record.Errors > record.Requests {
		return store.Record{}, "invalid_totals", fmt.Sprintf("records[%d] cacheWriteTokens 不能大于 inputTokens，errors 不能大于 requests", index)
	}
	if record.TotalTokens != record.InputTokens+record.CacheReadTokens+record.OutputTokens {
		return store.Record{}, "invalid_totals", fmt.Sprintf("records[%d] totalTokens 必须等于 inputTokens + cacheReadTokens + outputTokens", index)
	}
	if record.TotalTokens > maxRecordTokens || record.Requests > maxRecordRequests {
		return store.Record{}, "record_too_large", fmt.Sprintf("records[%d] 超过单条上限（20B Tokens 或 200000 请求）", index)
	}
	if record.TotalTokens > 0 && record.Requests == 0 {
		return store.Record{}, "invalid_totals", fmt.Sprintf("records[%d] 有 Tokens 时必须提供 requests", index)
	}
	if record.Requests > 0 && record.TotalTokens/record.Requests > maxAvgTokensPerRequest {
		return store.Record{}, "record_too_large", fmt.Sprintf("records[%d] 单请求均次 Tokens 超过 5M 上限", index)
	}
	return record, "", ""
}

func buildHourly(raw []hourlyReportItem, now time.Time) ([]store.HourlyRecord, string, string) {
	if len(raw) == 0 {
		return nil, "", ""
	}
	if len(raw) > maxHourlyItems {
		return nil, "invalid_hourly", fmt.Sprintf("hourly 最多 %d 条", maxHourlyItems)
	}
	oldest := now.AddDate(0, 0, -7)
	newest := now.Add(2 * time.Hour)
	records := make([]store.HourlyRecord, 0, len(raw))
	for index, item := range raw {
		if !hourKeyPattern.MatchString(item.Hour) {
			return nil, "invalid_hour", fmt.Sprintf("hourly[%d].hour 必须为 YYYY-MM-DD HH", index)
		}
		parsedHour, err := time.ParseInLocation("2006-01-02 15", item.Hour, now.Location())
		if err != nil {
			return nil, "invalid_hour", fmt.Sprintf("hourly[%d].hour 不是合法小时", index)
		}
		if parsedHour.Before(oldest) || parsedHour.After(newest) {
			return nil, "invalid_hour", fmt.Sprintf("hourly[%d].hour 超出最近 7 天范围", index)
		}
		totalTokens, ok := parseCount(item.TotalTokens)
		if !ok || totalTokens > maxRecordTokens {
			return nil, "invalid_hourly", fmt.Sprintf("hourly[%d].totalTokens 必须为 0 到 20B 的整数", index)
		}
		requests, ok := parseCount(item.Requests)
		if !ok || requests > maxRecordRequests {
			return nil, "invalid_hourly", fmt.Sprintf("hourly[%d].requests 必须为 0 到 200000 的整数", index)
		}
		if totalTokens > 0 && requests == 0 {
			return nil, "invalid_hourly", fmt.Sprintf("hourly[%d] 有 Tokens 时必须提供 requests", index)
		}
		records = append(records, store.HourlyRecord{
			HourKey:     item.Hour,
			TotalTokens: totalTokens,
			Requests:    requests,
		})
	}
	return records, "", ""
}

const maxHourlyItems = 72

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

const replaceWindowTTL = 10 * time.Minute

func (s *server) markReplaceWindow(key string, now time.Time) {
	s.replaceMu.Lock()
	defer s.replaceMu.Unlock()
	for existing, ts := range s.replaceWindow {
		if now.Sub(ts) > replaceWindowTTL {
			delete(s.replaceWindow, existing)
		}
	}
	s.replaceWindow[key] = now
}

func (s *server) inReplaceWindow(key string, now time.Time) bool {
	s.replaceMu.Lock()
	defer s.replaceMu.Unlock()
	ts, ok := s.replaceWindow[key]
	return ok && now.Sub(ts) <= replaceWindowTTL
}
