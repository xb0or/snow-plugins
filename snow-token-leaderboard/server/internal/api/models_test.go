package api

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/kedou/snow-token-leaderboard/internal/store"
)

func TestModelStatsAndUserModels(t *testing.T) {
	now := time.Date(2026, 12, 11, 10, 0, 0, 0, time.Local)
	st, err := store.Open(filepath.Join(t.TempDir(), "test.db"), store.Options{Now: func() time.Time { return now }})
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	t.Cleanup(func() { _ = st.Close() })

	router := NewRouter(Options{Store: st, Now: func() time.Time { return now }})

	reportPayload := `{
		"clientId": "client_alpha_01",
		"clientSecret": "secret_alpha_0123456789",
		"displayName": "Alpha",
		"range": "7d",
		"records": [
			{
				"date": "2026-12-10",
				"modelName": "xxx/deepseek-v4.1",
				"totalTokens": 1000,
				"inputTokens": 400,
				"cacheReadTokens": 400,
				"cacheWriteTokens": 50,
				"outputTokens": 150,
				"requests": 10,
				"errors": 1
			},
			{
				"date": "2026-12-11",
				"modelName": "claude-sonnet-4.5",
				"totalTokens": 500,
				"inputTokens": 200,
				"cacheReadTokens": 200,
				"cacheWriteTokens": 0,
				"outputTokens": 100,
				"requests": 5,
				"errors": 0
			}
		]
	}`

	req := httptest.NewRequest(http.MethodPost, "/api/v1/usage/report", strings.NewReader(reportPayload))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("report status = %d, body = %s", rec.Code, rec.Body.String())
	}

	reqModels := httptest.NewRequest(http.MethodGet, "/api/v1/stats/models?range=7d", nil)
	recModels := httptest.NewRecorder()
	router.ServeHTTP(recModels, reqModels)
	if recModels.Code != http.StatusOK {
		t.Fatalf("stats/models status = %d, body = %s", recModels.Code, recModels.Body.String())
	}
	var globalModels modelStatsResponse
	if err := json.Unmarshal(recModels.Body.Bytes(), &globalModels); err != nil {
		t.Fatalf("decode global models: %v", err)
	}
	if globalModels.TotalTokens != 1500 || globalModels.TotalModels != 2 || globalModels.Truncated || len(globalModels.Items) != 2 {
		t.Fatalf("unexpected globalModels: %+v", globalModels)
	}
	if globalModels.Items[0].ModelName != "xxx/deepseek-v4.1" || globalModels.Items[0].ActiveDays != 1 {
		t.Fatalf("unexpected first model: %+v", globalModels.Items[0])
	}

	reqUserModels := httptest.NewRequest(http.MethodGet, "/api/v1/users/client_alpha_01/models?range=7d", nil)
	recUserModels := httptest.NewRecorder()
	router.ServeHTTP(recUserModels, reqUserModels)
	if recUserModels.Code != http.StatusOK {
		t.Fatalf("users/{clientId}/models status = %d, body = %s", recUserModels.Code, recUserModels.Body.String())
	}
	var userModels userModelsResponse
	if err := json.Unmarshal(recUserModels.Body.Bytes(), &userModels); err != nil {
		t.Fatalf("decode user models: %v", err)
	}
	if userModels.ClientID != "client_alpha_01" || userModels.TotalTokens != 1500 || userModels.TotalModels != 2 || userModels.Truncated || len(userModels.Items) != 2 {
		t.Fatalf("unexpected userModels: %+v", userModels)
	}
}

func postReport(t *testing.T, router http.Handler, payload any) {
	t.Helper()
	body, err := json.Marshal(payload)
	if err != nil {
		t.Fatalf("marshal report: %v", err)
	}
	req := httptest.NewRequest(http.MethodPost, "/api/v1/usage/report", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("report status = %d, body = %s", rec.Code, rec.Body.String())
	}
}

func getJSON(t *testing.T, router http.Handler, path string, target any) {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, path, nil)
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET %s status = %d, body = %s", path, rec.Code, rec.Body.String())
	}
	if err := json.Unmarshal(rec.Body.Bytes(), target); err != nil {
		t.Fatalf("decode %s: %v", path, err)
	}
}

func findModelStat(t *testing.T, items []modelStatView, name string) modelStatView {
	t.Helper()
	for _, item := range items {
		if item.ModelName == name {
			return item
		}
	}
	t.Fatalf("model %q not found", name)
	return modelStatView{}
}

func TestModelStatsTotalsAndTruncation(t *testing.T) {
	now := time.Date(2026, 12, 11, 10, 0, 0, 0, time.Local)
	st, err := store.Open(filepath.Join(t.TempDir(), "test.db"), store.Options{Now: func() time.Time { return now }})
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	t.Cleanup(func() { _ = st.Close() })
	router := NewRouter(Options{Store: st, Now: func() time.Time { return now }})

	const (
		clientID = "client_beta_01"
		secret   = "secret_beta_0123456789"
	)

	records := make([]map[string]any, 0, 201)
	for i := 0; i < 201; i++ {
		total := int64(1)
		if i == 200 {
			total = 1000
		}
		records = append(records, map[string]any{
			"date":             "2026-12-10",
			"modelName":        fmt.Sprintf("model-%03d", i),
			"totalTokens":      total,
			"inputTokens":      total,
			"outputTokens":     0,
			"cacheReadTokens":  0,
			"cacheWriteTokens": 0,
			"requests":         1,
			"errors":           0,
		})
	}
	postReport(t, router, map[string]any{
		"clientId":     clientID,
		"clientSecret": secret,
		"deviceId":     "device_beta_0001",
		"displayName":  "Beta",
		"range":        "7d",
		"records":      records,
	})

	var stats modelStatsResponse
	getJSON(t, router, "/api/v1/stats/models?range=7d", &stats)
	if stats.TotalTokens != 1200 || stats.TotalModels != 201 || !stats.Truncated {
		t.Fatalf("unexpected totals: %+v", stats)
	}
	if len(stats.Items) != 200 {
		t.Fatalf("items length = %d, want 200", len(stats.Items))
	}
	if stats.Items[0].ModelName != "model-200" || stats.Items[0].TotalTokens != 1000 {
		t.Fatalf("unexpected first item: %+v", stats.Items[0])
	}
	if stats.Items[0].Share != 0.833333 {
		t.Fatalf("share = %v, want 0.833333", stats.Items[0].Share)
	}

	postReport(t, router, map[string]any{
		"clientId":     clientID,
		"clientSecret": secret,
		"deviceId":     "device_beta_0002",
		"displayName":  "Beta",
		"range":        "7d",
		"records": []map[string]any{
			{
				"date":             "2026-12-10",
				"modelName":        "model-000",
				"totalTokens":      500,
				"inputTokens":      500,
				"outputTokens":     0,
				"cacheReadTokens":  0,
				"cacheWriteTokens": 0,
				"requests":         1,
				"errors":           0,
			},
		},
	})

	getJSON(t, router, "/api/v1/stats/models?range=7d", &stats)
	if stats.TotalTokens != 1700 {
		t.Fatalf("totalTokens after multi-device = %d, want 1700", stats.TotalTokens)
	}
	model000 := findModelStat(t, stats.Items, "model-000")
	if model000.TotalTokens != 501 || model000.Users != 1 {
		t.Fatalf("unexpected model-000: %+v", model000)
	}
	if stats.Items[0].Share != 0.588235 {
		t.Fatalf("share after multi-device = %v, want 0.588235", stats.Items[0].Share)
	}

	var userStats userModelsResponse
	getJSON(t, router, "/api/v1/users/"+clientID+"/models?range=7d", &userStats)
	if userStats.ClientID != clientID || userStats.TotalTokens != 1700 || userStats.TotalModels != 201 || !userStats.Truncated {
		t.Fatalf("unexpected user totals: %+v", userStats)
	}
	if len(userStats.Items) != 200 {
		t.Fatalf("user items length = %d, want 200", len(userStats.Items))
	}
	userModel000 := findModelStat(t, userStats.Items, "model-000")
	if userModel000.TotalTokens != 501 || userModel000.Users != 1 {
		t.Fatalf("unexpected user model-000: %+v", userModel000)
	}

	postReport(t, router, map[string]any{
		"clientId":     clientID,
		"clientSecret": secret,
		"deviceId":     "device_beta_0001",
		"displayName":  "Beta",
		"range":        "all",
		"records": []map[string]any{
			{
				"date":             "2025-11-06",
				"modelName":        "ancient-model",
				"totalTokens":      999999,
				"inputTokens":      999999,
				"outputTokens":     0,
				"cacheReadTokens":  0,
				"cacheWriteTokens": 0,
				"requests":         1,
				"errors":           0,
			},
		},
	})

	var allStats modelStatsResponse
	getJSON(t, router, "/api/v1/stats/models?range=all", &allStats)
	if allStats.TotalTokens != 1700 || allStats.TotalModels != 201 {
		t.Fatalf("unexpected all-range totals: %+v", allStats)
	}
	for _, item := range allStats.Items {
		if item.ModelName == "ancient-model" {
			t.Fatalf("ancient model should be outside the 365-day all window")
		}
	}
}
