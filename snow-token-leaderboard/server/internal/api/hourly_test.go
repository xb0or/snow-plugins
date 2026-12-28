package api

import (
	"context"
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"github.com/kedou/snow-token-leaderboard/internal/store"
)

func hourlyPayload(clientID, secret, device, date string, hourly []hourlyReportItem) reportRequest {
	payload := securityPayload(clientID, secret, device, []reportRecord{recordFor(date, 1000, 10, 0)})
	payload.Hourly = hourly
	return payload
}

func leaderboardItem(t *testing.T, env *testEnv, clientID string) leaderboardItemView {
	t.Helper()
	resp, raw := env.get(t, "/api/v1/leaderboard?range=today&pageSize=50")
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("leaderboard status = %d body = %s", resp.StatusCode, string(raw))
	}
	var page leaderboardResponse
	if err := json.Unmarshal(raw, &page); err != nil {
		t.Fatalf("decode leaderboard: %v", err)
	}
	for _, item := range page.Items {
		if item.ClientID == clientID {
			return item
		}
	}
	t.Fatalf("leaderboard missing client %s", clientID)
	return leaderboardItemView{}
}

func TestReportHourlyAndLeaderboard(t *testing.T) {
	env := newTestEnv(t)
	date := clockNow.Format(store.DateLayout)
	clientID := "client-hourly-001"
	secret := "secret-hourly-0001"

	resp, raw := env.postReport(t, hourlyPayload(clientID, secret, "device-hourly-01", date, []hourlyReportItem{
		{Hour: "2026-12-09 18", TotalTokens: jsonNumber(600), Requests: jsonNumber(6)},
		{Hour: "2026-12-09 17", TotalTokens: jsonNumber(400), Requests: jsonNumber(4)},
	}))
	expectStatus(t, resp, raw, http.StatusOK, "")

	item := leaderboardItem(t, env, clientID)
	if len(item.Hourly) != 24 {
		t.Fatalf("hourly length = %d, want 24", len(item.Hourly))
	}
	if item.Hourly[23] != 600 || item.Hourly[22] != 400 || item.Hourly[0] != 0 {
		t.Fatalf("unexpected hourly values: %v", item.Hourly)
	}

	resp, raw = env.postReport(t, hourlyPayload(clientID, secret, "device-hourly-02", date, []hourlyReportItem{
		{Hour: "2026-12-09 18", TotalTokens: jsonNumber(300), Requests: jsonNumber(3)},
	}))
	expectStatus(t, resp, raw, http.StatusOK, "")
	item = leaderboardItem(t, env, clientID)
	if item.Hourly[23] != 900 {
		t.Fatalf("multi-device hourly sum = %d, want 900", item.Hourly[23])
	}

	resp, raw = env.postReport(t, hourlyPayload(clientID, secret, "device-hourly-01", date, []hourlyReportItem{
		{Hour: "2026-12-09 18", TotalTokens: jsonNumber(700), Requests: jsonNumber(7)},
	}))
	expectStatus(t, resp, raw, http.StatusOK, "")
	item = leaderboardItem(t, env, clientID)
	if item.Hourly[23] != 1000 || item.Hourly[22] != 0 {
		t.Fatalf("hourly replace failed: %v", item.Hourly)
	}

	noHourly := securityPayload(clientID, secret, "device-hourly-01", []reportRecord{recordFor(date, 1000, 10, 0)})
	resp, raw = env.postReport(t, noHourly)
	expectStatus(t, resp, raw, http.StatusOK, "")
	item = leaderboardItem(t, env, clientID)
	if item.Hourly[23] != 1000 {
		t.Fatalf("report without hourly should keep hourly, got %v", item.Hourly)
	}

	retire := retireRequest{ClientID: clientID, ClientSecret: secret, DeviceID: "device-hourly-01"}
	resp, raw = requestJSON(t, http.MethodPost, env.server.URL+"/api/v1/usage/retire", retire)
	expectStatus(t, resp, raw, http.StatusOK, "")

	hourKeys := make([]string, 24)
	for index := 0; index < 24; index++ {
		hourKeys[index] = clockNow.Add(-time.Duration(23-index) * time.Hour).Format("2006-01-02 15")
	}
	hourlyMap, err := env.store.HourlyByClients(context.Background(), []string{clientID}, hourKeys)
	if err != nil {
		t.Fatalf("query hourly: %v", err)
	}
	if hourlyMap[clientID]["2026-12-09 18"] != 300 {
		t.Fatalf("retire should remove only device hourly, got %v", hourlyMap[clientID])
	}
}

func TestReportHourlyValidation(t *testing.T) {
	env := newTestEnv(t)
	date := clockNow.Format(store.DateLayout)
	clientID := "client-hourly-002"
	secret := "secret-hourly-0002"

	cases := []struct {
		name   string
		hourly []hourlyReportItem
		code   string
	}{
		{"bad format", []hourlyReportItem{{Hour: "2026-12-09 25", TotalTokens: jsonNumber(10), Requests: jsonNumber(1)}}, "invalid_hour"},
		{"too old", []hourlyReportItem{{Hour: "2026-12-01 10", TotalTokens: jsonNumber(10), Requests: jsonNumber(1)}}, "invalid_hour"},
		{"future", []hourlyReportItem{{Hour: "2026-12-09 21", TotalTokens: jsonNumber(10), Requests: jsonNumber(1)}}, "invalid_hour"},
		{"no requests", []hourlyReportItem{{Hour: "2026-12-09 18", TotalTokens: jsonNumber(10), Requests: jsonNumber(0)}}, "invalid_hourly"},
	}
	for _, tc := range cases {
		resp, raw := env.postReport(t, hourlyPayload(clientID, secret, "device-hourly-03", date, tc.hourly))
		if resp.StatusCode != http.StatusBadRequest || decodeAPIError(t, raw).Error != tc.code {
			t.Fatalf("%s: status = %d body = %s, want 400 %s", tc.name, resp.StatusCode, string(raw), tc.code)
		}
	}

	many := make([]hourlyReportItem, 0, 73)
	for index := 0; index < 73; index++ {
		many = append(many, hourlyReportItem{Hour: "2026-12-09 18", TotalTokens: jsonNumber(1), Requests: jsonNumber(1)})
	}
	resp, raw := env.postReport(t, hourlyPayload(clientID, secret, "device-hourly-03", date, many))
	if resp.StatusCode != http.StatusBadRequest || decodeAPIError(t, raw).Error != "invalid_hourly" {
		t.Fatalf("too many hourly: status = %d body = %s", resp.StatusCode, string(raw))
	}
}
