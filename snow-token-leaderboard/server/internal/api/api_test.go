package api

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/kedou/snow-token-leaderboard/internal/store"
)

var clockNow = time.Date(2026, 12, 9, 18, 30, 0, 0, time.FixedZone("CST", 8*3600))

type fakeClock struct {
	mu      sync.Mutex
	current time.Time
}

func (c *fakeClock) now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.current
}

func (c *fakeClock) advance(delta time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.current = c.current.Add(delta)
}

type testEnv struct {
	server *httptest.Server
	store  *store.Store
	clock  *fakeClock
}

func newTestEnv(t *testing.T) *testEnv {
	t.Helper()
	return newTestEnvWith(t, []string{"*"}, "https://leaderboard.example.com")
}

func newTestEnvWith(t *testing.T, origins []string, publicURL string) *testEnv {
	t.Helper()
	path := filepath.Join(t.TempDir(), "leaderboard.db")
	clock := &fakeClock{current: clockNow}
	opened, err := store.Open(path, store.Options{Now: clock.now})
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	t.Cleanup(func() { opened.Close() })
	router := NewRouter(Options{
		Store:          opened,
		Now:            clock.now,
		AllowedOrigins: origins,
		PublicURL:      publicURL,
	})
	server := httptest.NewServer(router)
	t.Cleanup(server.Close)
	return &testEnv{server: server, store: opened, clock: clock}
}

func jsonNumber(value int64) json.Number {
	return json.Number(strconv.FormatInt(value, 10))
}

func recordFor(date string, total int64, requests int64, errors int64) reportRecord {
	return reportRecord{
		Date:             date,
		ModelName:        "test-model",
		TotalTokens:      jsonNumber(total),
		InputTokens:      jsonNumber(total / 4),
		OutputTokens:     jsonNumber(total - 2*(total/4)),
		CacheReadTokens:  jsonNumber(total / 4),
		CacheWriteTokens: jsonNumber(0),
		Requests:         jsonNumber(requests),
		Errors:           jsonNumber(errors),
	}
}

func (e *testEnv) postReport(t *testing.T, payload reportRequest) (*http.Response, []byte) {
	t.Helper()
	return requestJSON(t, http.MethodPost, e.server.URL+"/api/v1/usage/report", payload)
}

func (e *testEnv) get(t *testing.T, path string) (*http.Response, []byte) {
	t.Helper()
	return requestJSON(t, http.MethodGet, e.server.URL+path, nil)
}

func requestJSON(t *testing.T, method string, url string, payload any) (*http.Response, []byte) {
	t.Helper()
	var body io.Reader
	if payload != nil {
		encoded, err := json.Marshal(payload)
		if err != nil {
			t.Fatalf("marshal payload: %v", err)
		}
		body = bytes.NewReader(encoded)
	}
	request, err := http.NewRequest(method, url, body)
	if err != nil {
		t.Fatalf("build request: %v", err)
	}
	if payload != nil {
		request.Header.Set("Content-Type", "application/json")
	}
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatalf("execute request: %v", err)
	}
	defer response.Body.Close()
	raw, err := io.ReadAll(response.Body)
	if err != nil {
		t.Fatalf("read response: %v", err)
	}
	return response, raw
}

func decodeRank(t *testing.T, raw []byte) rankResponse {
	t.Helper()
	var value rankResponse
	if err := json.Unmarshal(raw, &value); err != nil {
		t.Fatalf("decode rank response %s: %v", string(raw), err)
	}
	return value
}

func decodeAPIError(t *testing.T, raw []byte) errorResponse {
	t.Helper()
	var value errorResponse
	if err := json.Unmarshal(raw, &value); err != nil {
		t.Fatalf("decode error response %s: %v", string(raw), err)
	}
	return value
}

func decodeLeaderboard(t *testing.T, raw []byte) leaderboardResponse {
	t.Helper()
	var value leaderboardResponse
	if err := json.Unmarshal(raw, &value); err != nil {
		t.Fatalf("decode leaderboard %s: %v", string(raw), err)
	}
	return value
}

func decodeGlobal(t *testing.T, raw []byte) globalStatsResponse {
	t.Helper()
	var value globalStatsResponse
	if err := json.Unmarshal(raw, &value); err != nil {
		t.Fatalf("decode global stats %s: %v", string(raw), err)
	}
	return value
}

func TestHealthEndpoint(t *testing.T) {
	env := newTestEnv(t)
	response, raw := env.get(t, "/api/v1/health")
	if response.StatusCode != http.StatusOK {
		t.Fatalf("expected 200, got %d", response.StatusCode)
	}
	if ct := response.Header.Get("Content-Type"); ct != "application/json; charset=utf-8" {
		t.Fatalf("unexpected content type %q", ct)
	}
	if response.Header.Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("missing nosniff header")
	}
	if response.Header.Get("Referrer-Policy") != "no-referrer" {
		t.Fatalf("missing referrer policy header")
	}
	var health healthResponse
	if err := json.Unmarshal(raw, &health); err != nil {
		t.Fatalf("decode health: %v", err)
	}
	if !health.OK || health.Time == "" {
		t.Fatalf("unexpected health payload %+v", health)
	}
}

func TestReportRegisterAndIdempotent(t *testing.T) {
	env := newTestEnv(t)
	date := clockNow.Format(store.DateLayout)
	payload := reportRequest{
		ClientID:     "client-0001",
		ClientSecret: "secret-0001-abcdef",
		DisplayName:  "张三",
		Range:        "7d",
		Records:      []reportRecord{recordFor(date, 1000, 5, 1)},
	}

	response, raw := env.postReport(t, payload)
	if response.StatusCode != http.StatusOK {
		t.Fatalf("first report status %d body %s", response.StatusCode, string(raw))
	}
	first := decodeRank(t, raw)
	if first.Rank != 1 || first.TotalUsers != 1 || first.MyTokens != 1000 {
		t.Fatalf("unexpected first rank %+v", first)
	}
	if first.Range != "7d" {
		t.Fatalf("unexpected range %q", first.Range)
	}
	if first.LeaderboardURL != "https://leaderboard.example.com/?me=client-0001" {
		t.Fatalf("unexpected leaderboard url %q", first.LeaderboardURL)
	}

	response, raw = env.postReport(t, payload)
	if response.StatusCode != http.StatusOK {
		t.Fatalf("second report status %d body %s", response.StatusCode, string(raw))
	}
	second := decodeRank(t, raw)
	if second.MyTokens != 1000 || second.TotalUsers != 1 {
		t.Fatalf("repeat report must not accumulate, got %+v", second)
	}

	_, raw = env.get(t, "/api/v1/leaderboard?range=7d")
	board := decodeLeaderboard(t, raw)
	if board.Total != 1 || board.Items[0].TotalTokens != 1000 || board.Items[0].Requests != 5 {
		t.Fatalf("unexpected leaderboard after repeat %+v", board)
	}
	if board.Items[0].TopModel != "test-model" {
		t.Fatalf("unexpected top model %q", board.Items[0].TopModel)
	}
}

func TestReportWrongSecret(t *testing.T) {
	env := newTestEnv(t)
	date := clockNow.Format(store.DateLayout)
	base := reportRequest{
		ClientID:     "client-0002",
		ClientSecret: "secret-0002-abcdef",
		DisplayName:  "李四",
		Range:        "7d",
		Records:      []reportRecord{recordFor(date, 500, 1, 0)},
	}
	if response, raw := env.postReport(t, base); response.StatusCode != http.StatusOK {
		t.Fatalf("register status %d body %s", response.StatusCode, string(raw))
	}
	base.ClientSecret = "secret-other-999999"
	response, raw := env.postReport(t, base)
	if response.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403, got %d body %s", response.StatusCode, string(raw))
	}
	if code := decodeAPIError(t, raw).Error; code != "invalid_secret" {
		t.Fatalf("unexpected error code %q", code)
	}
}

func TestReportValidation(t *testing.T) {
	date := clockNow.Format(store.DateLayout)
	manyRecords := make([]reportRecord, 0, maxRecords+1)
	for i := 0; i < maxRecords+1; i++ {
		manyRecords = append(manyRecords, recordFor(date, 1, 1, 0))
	}

	cases := []struct {
		name   string
		mutate func(*reportRequest)
		code   string
	}{
		{"negative", func(p *reportRequest) { p.Records[0].TotalTokens = json.Number("-1") }, "invalid_number"},
		{"decimal", func(p *reportRequest) { p.Records[0].OutputTokens = json.Number("1.5") }, "invalid_number"},
		{"too-large-number", func(p *reportRequest) { p.Records[0].Requests = json.Number("1000000000000001") }, "invalid_number"},
		{"invalid-date", func(p *reportRequest) { p.Records[0].Date = "2026-02-30" }, "invalid_date"},
		{"old-date", func(p *reportRequest) { p.Records[0].Date = "1999-12-31" }, "invalid_date"},
		{"empty-model", func(p *reportRequest) { p.Records[0].ModelName = "" }, "invalid_model_name"},
		{"long-model", func(p *reportRequest) { p.Records[0].ModelName = strings.Repeat("m", 129) }, "invalid_model_name"},
		{"bad-device", func(p *reportRequest) { p.DeviceID = "bad device!" }, "invalid_device_id"},
		{"control-display-name", func(p *reportRequest) { p.DisplayName = "坏\x01名字" }, "invalid_display_name"},
		{"empty-display-name", func(p *reportRequest) { p.DisplayName = "   " }, "invalid_display_name"},
		{"invalid-range", func(p *reportRequest) { p.Range = "90d" }, "invalid_range"},
		{"short-secret", func(p *reportRequest) { p.ClientSecret = "short" }, "invalid_client_secret"},
		{"short-client-id", func(p *reportRequest) { p.ClientID = "abc" }, "invalid_client_id"},
		{"too-many-records", func(p *reportRequest) { p.Records = manyRecords }, "invalid_records"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			env := newTestEnv(t)
			payload := reportRequest{
				ClientID:     "client-valid1",
				ClientSecret: "secret-valid-abcdef",
				DisplayName:  "测试",
				Range:        "7d",
				Records:      []reportRecord{recordFor(date, 100, 1, 0)},
			}
			tc.mutate(&payload)
			response, raw := env.postReport(t, payload)
			if response.StatusCode != http.StatusBadRequest {
				t.Fatalf("expected 400, got %d body %s", response.StatusCode, string(raw))
			}
			if code := decodeAPIError(t, raw).Error; code != tc.code {
				t.Fatalf("expected error %q, got %q", tc.code, code)
			}
		})
	}
}

func TestReportEmptyRecordsRegisters(t *testing.T) {
	env := newTestEnv(t)
	response, raw := env.postReport(t, reportRequest{
		ClientID:     "client-empty01",
		ClientSecret: "secret-empty-abcdef",
		DisplayName:  "空记录",
		Range:        "today",
		Records:      []reportRecord{},
	})
	if response.StatusCode != http.StatusOK {
		t.Fatalf("expected 200, got %d body %s", response.StatusCode, string(raw))
	}
	rank := decodeRank(t, raw)
	if rank.Rank != 1 || rank.TotalUsers != 0 || rank.MyTokens != 0 {
		t.Fatalf("unexpected empty report rank %+v", rank)
	}
	response, raw = env.get(t, "/api/v1/usage/rank?clientId=client-empty01&range=today")
	if response.StatusCode != http.StatusOK {
		t.Fatalf("rank status %d body %s", response.StatusCode, string(raw))
	}
	rank = decodeRank(t, raw)
	if rank.Rank != 1 || rank.TotalUsers != 0 || rank.PrevUser != nil || rank.NextUser != nil {
		t.Fatalf("unexpected unranked payload %+v", rank)
	}
}

func TestRankNeighborsAndGaps(t *testing.T) {
	env := newTestEnv(t)
	date := clockNow.Format(store.DateLayout)
	users := []struct {
		id     string
		name   string
		secret string
		total  int64
	}{
		{"client-top01", "榜首", "secret-top-000001", 3000},
		{"client-mid01", "中间", "secret-mid-000001", 2000},
		{"client-low01", "榜尾", "secret-low-000001", 1000},
	}
	for _, user := range users {
		response, raw := env.postReport(t, reportRequest{
			ClientID:     user.id,
			ClientSecret: user.secret,
			DisplayName:  user.name,
			Range:        "7d",
			Records:      []reportRecord{recordFor(date, user.total, 1, 0)},
		})
		if response.StatusCode != http.StatusOK {
			t.Fatalf("report %s status %d body %s", user.id, response.StatusCode, string(raw))
		}
	}

	response, raw := env.get(t, "/api/v1/usage/rank?clientId=client-mid01&range=7d")
	if response.StatusCode != http.StatusOK {
		t.Fatalf("rank status %d body %s", response.StatusCode, string(raw))
	}
	rank := decodeRank(t, raw)
	if rank.Rank != 2 || rank.TotalUsers != 3 || rank.MyTokens != 2000 {
		t.Fatalf("unexpected rank %+v", rank)
	}
	if rank.PrevUser == nil || rank.PrevUser.DisplayName != "榜首" || rank.PrevUser.Tokens != 3000 || rank.PrevUser.GapTokens != 1000 {
		t.Fatalf("unexpected prev user %+v", rank.PrevUser)
	}
	if rank.NextUser == nil || rank.NextUser.DisplayName != "榜尾" || rank.NextUser.Tokens != 1000 || rank.NextUser.LeadTokens != 1000 {
		t.Fatalf("unexpected next user %+v", rank.NextUser)
	}

	_, raw = env.get(t, "/api/v1/usage/rank?clientId=client-top01&range=7d")
	top := decodeRank(t, raw)
	if top.Rank != 1 || top.PrevUser != nil {
		t.Fatalf("first place should have nil prev %+v", top)
	}

	response, raw = env.get(t, "/api/v1/usage/rank?clientId=client-unknown1&range=7d")
	if response.StatusCode != http.StatusOK {
		t.Fatalf("unknown rank status %d body %s", response.StatusCode, string(raw))
	}
	unknown := decodeRank(t, raw)
	if unknown.Rank != 4 || unknown.TotalUsers != 3 || unknown.MyTokens != 0 {
		t.Fatalf("unexpected unknown rank %+v", unknown)
	}
	if unknown.PrevUser != nil || unknown.NextUser != nil {
		t.Fatalf("unknown user must have nil neighbors %+v", unknown)
	}
}

func TestRankRequiresClientID(t *testing.T) {
	env := newTestEnv(t)
	response, raw := env.get(t, "/api/v1/usage/rank")
	if response.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400, got %d", response.StatusCode)
	}
	if code := decodeAPIError(t, raw).Error; code != "invalid_client_id" {
		t.Fatalf("unexpected code %q", code)
	}
	response, raw = env.get(t, "/api/v1/usage/rank?clientId=client-valid1&range=90d")
	if response.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 for bad range, got %d", response.StatusCode)
	}
	if code := decodeAPIError(t, raw).Error; code != "invalid_range" {
		t.Fatalf("unexpected code %q", code)
	}
}

func TestLeaderboardSortingPagingSearch(t *testing.T) {
	env := newTestEnv(t)
	date := clockNow.Format(store.DateLayout)
	fixtures := []struct {
		id       string
		name     string
		total    int64
		requests int64
	}{
		{"client-alpha1", "阿尔法", 1000, 10},
		{"client-bravo1", "布拉沃", 900, 90},
		{"client-charl1", "查理", 800, 50},
	}
	for _, fixture := range fixtures {
		response, raw := env.postReport(t, reportRequest{
			ClientID:     fixture.id,
			ClientSecret: "secret-" + fixture.id,
			DisplayName:  fixture.name,
			Range:        "7d",
			Records:      []reportRecord{recordFor(date, fixture.total, fixture.requests, 0)},
		})
		if response.StatusCode != http.StatusOK {
			t.Fatalf("report %s status %d body %s", fixture.id, response.StatusCode, string(raw))
		}
	}

	_, raw := env.get(t, "/api/v1/leaderboard?range=7d")
	board := decodeLeaderboard(t, raw)
	if board.SortBy != "total_tokens" || board.Page != 1 || board.PageSize != 50 {
		t.Fatalf("unexpected defaults %+v", board)
	}
	if len(board.Items) != 3 || board.Items[0].ClientID != "client-alpha1" || board.Items[2].ClientID != "client-charl1" {
		t.Fatalf("unexpected token order %+v", board.Items)
	}
	if board.Items[0].Rank != 1 || board.Items[0].CacheHitRate != 0.5 {
		t.Fatalf("unexpected first item %+v", board.Items[0])
	}

	_, raw = env.get(t, "/api/v1/leaderboard?range=7d&sortBy=requests")
	board = decodeLeaderboard(t, raw)
	if board.Items[0].ClientID != "client-bravo1" || board.Items[0].Rank != 2 {
		t.Fatalf("unexpected requests order or rank %+v", board.Items[0])
	}

	_, raw = env.get(t, "/api/v1/leaderboard?range=7d&page=2&pageSize=2")
	board = decodeLeaderboard(t, raw)
	if board.Page != 2 || len(board.Items) != 1 || board.Items[0].ClientID != "client-charl1" {
		t.Fatalf("unexpected page 2 %+v", board)
	}

	_, raw = env.get(t, "/api/v1/leaderboard?range=7d&search=%E5%B8%83")
	board = decodeLeaderboard(t, raw)
	if board.Total != 1 || board.TotalUsers != 3 || len(board.Items) != 1 || board.Items[0].ClientID != "client-bravo1" {
		t.Fatalf("unexpected search result %+v", board)
	}

	_, raw = env.get(t, "/api/v1/leaderboard?range=7d&pageSize=200")
	if board = decodeLeaderboard(t, raw); board.PageSize != 200 {
		t.Fatalf("pageSize 200 should be accepted")
	}
}

func TestLeaderboardRejectsBadParameters(t *testing.T) {
	env := newTestEnv(t)
	cases := []string{
		"pageSize=0",
		"pageSize=201",
		"page=0",
		"page=abc",
		"sortBy=tokens",
		"range=90d",
		"search=" + strings.Repeat("a", 65),
	}
	for _, query := range cases {
		response, raw := env.get(t, "/api/v1/leaderboard?"+query)
		if response.StatusCode != http.StatusBadRequest {
			t.Fatalf("query %q: expected 400, got %d body %s", query, response.StatusCode, string(raw))
		}
	}
}

func TestStatsGlobal(t *testing.T) {
	env := newTestEnv(t)
	today := clockNow.Format(store.DateLayout)
	yesterday := clockNow.AddDate(0, 0, -1).Format(store.DateLayout)

	response, raw := env.postReport(t, reportRequest{
		ClientID:     "client-stats1",
		ClientSecret: "secret-stats-abcdef",
		DisplayName:  "统计甲",
		Range:        "7d",
		Records: []reportRecord{
			recordFor(today, 1000, 10, 1),
			recordFor(yesterday, 400, 4, 0),
		},
	})
	if response.StatusCode != http.StatusOK {
		t.Fatalf("report status %d body %s", response.StatusCode, string(raw))
	}
	response, raw = env.postReport(t, reportRequest{
		ClientID:     "client-stats2",
		ClientSecret: "secret-stats-000002",
		DisplayName:  "统计乙",
		Range:        "7d",
		Records:      []reportRecord{recordFor(today, 600, 6, 0)},
	})
	if response.StatusCode != http.StatusOK {
		t.Fatalf("second report status %d body %s", response.StatusCode, string(raw))
	}

	response, raw = env.get(t, "/api/v1/stats/global?range=7d")
	if response.StatusCode != http.StatusOK {
		t.Fatalf("global stats status %d body %s", response.StatusCode, string(raw))
	}
	global := decodeGlobal(t, raw)
	if global.Days != 7 || len(global.Daily) != 7 {
		t.Fatalf("expected 7 daily buckets, got %d", len(global.Daily))
	}
	if global.FirstDate != clockNow.AddDate(0, 0, -6).Format(store.DateLayout) || global.LastDate != today {
		t.Fatalf("unexpected bounds %s..%s", global.FirstDate, global.LastDate)
	}
	if global.TotalTokens != 2000 || global.Users != 2 || global.Requests != 20 || global.Errors != 1 {
		t.Fatalf("unexpected global totals %+v", global)
	}
	if global.Daily[6].TotalTokens != 1600 || global.Daily[5].TotalTokens != 400 {
		t.Fatalf("unexpected daily values %+v", global.Daily)
	}
	if global.Daily[0].TotalTokens != 0 {
		t.Fatalf("expected zero filled day")
	}
	if global.SuccessRate != 0.95 {
		t.Fatalf("unexpected success rate %v", global.SuccessRate)
	}
	if global.InputTokens != global.UncachedInputTokens+global.CacheReadTokens+global.CacheWriteTokens {
		t.Fatalf("input tokens mismatch %+v", global)
	}
	if global.CacheHitRate != ratio(global.CacheReadTokens, global.InputTokens) {
		t.Fatalf("unexpected cache hit rate %v", global.CacheHitRate)
	}

}

func TestRangeFilterThroughAPI(t *testing.T) {
	env := newTestEnv(t)
	today := clockNow.Format(store.DateLayout)
	old := clockNow.AddDate(0, 0, -10).Format(store.DateLayout)
	response, raw := env.postReport(t, reportRequest{
		ClientID:     "client-range1",
		ClientSecret: "secret-range-abcdef",
		DisplayName:  "区间",
		Range:        "all",
		Records: []reportRecord{
			recordFor(today, 100, 1, 0),
			recordFor(old, 200, 1, 0),
		},
	})
	if response.StatusCode != http.StatusOK {
		t.Fatalf("report status %d body %s", response.StatusCode, string(raw))
	}

	_, raw = env.get(t, "/api/v1/stats/global?range=today")
	if global := decodeGlobal(t, raw); global.TotalTokens != 100 || global.Days != 1 {
		t.Fatalf("unexpected today stats %+v", global)
	}
	_, raw = env.get(t, "/api/v1/stats/global?range=7d")
	if global := decodeGlobal(t, raw); global.TotalTokens != 100 || global.Days != 7 {
		t.Fatalf("unexpected 7d stats %+v", global)
	}
	_, raw = env.get(t, "/api/v1/stats/global?range=30d")
	if global := decodeGlobal(t, raw); global.TotalTokens != 300 || global.Days != 30 {
		t.Fatalf("unexpected 30d stats %+v", global)
	}
	_, raw = env.get(t, "/api/v1/leaderboard?range=today")
	if board := decodeLeaderboard(t, raw); board.Items[0].TotalTokens != 100 {
		t.Fatalf("unexpected today leaderboard %+v", board.Items)
	}
	_, raw = env.get(t, "/api/v1/leaderboard?range=all")
	if board := decodeLeaderboard(t, raw); board.Items[0].TotalTokens != 300 {
		t.Fatalf("unexpected all leaderboard %+v", board.Items)
	}
}

func TestReportRateLimit(t *testing.T) {
	env := newTestEnv(t)
	date := clockNow.Format(store.DateLayout)
	payload := reportRequest{
		ClientID:     "client-limit1",
		ClientSecret: "secret-limit-abcdef",
		DisplayName:  "限流",
		Range:        "7d",
		Records:      []reportRecord{recordFor(date, 10, 1, 0)},
	}
	for i := 0; i < 20; i++ {
		response, raw := env.postReport(t, payload)
		if response.StatusCode != http.StatusOK {
			t.Fatalf("request %d failed with %d body %s", i+1, response.StatusCode, string(raw))
		}
	}
	response, raw := env.postReport(t, payload)
	if response.StatusCode != http.StatusTooManyRequests {
		t.Fatalf("expected 429, got %d body %s", response.StatusCode, string(raw))
	}
	if retryAfter := response.Header.Get("Retry-After"); retryAfter != "30" {
		t.Fatalf("expected Retry-After 30, got %q", retryAfter)
	}
	if code := decodeAPIError(t, raw).Error; code != "rate_limited" {
		t.Fatalf("unexpected code %q", code)
	}

	env.clock.advance(61 * time.Second)
	response, raw = env.postReport(t, payload)
	if response.StatusCode != http.StatusOK {
		t.Fatalf("expected window reset, got %d body %s", response.StatusCode, string(raw))
	}
}

func TestRankRateLimit(t *testing.T) {
	env := newTestEnv(t)
	for i := 0; i < 120; i++ {
		response, raw := env.get(t, "/api/v1/usage/rank?clientId=client-valid1")
		if response.StatusCode != http.StatusOK {
			t.Fatalf("request %d failed with %d body %s", i+1, response.StatusCode, string(raw))
		}
	}
	response, raw := env.get(t, "/api/v1/usage/rank?clientId=client-valid1")
	if response.StatusCode != http.StatusTooManyRequests {
		t.Fatalf("expected 429, got %d body %s", response.StatusCode, string(raw))
	}
	env.clock.advance(time.Minute)
	response, _ = env.get(t, "/api/v1/usage/rank?clientId=client-valid1")
	if response.StatusCode != http.StatusOK {
		t.Fatalf("expected reset window, got %d", response.StatusCode)
	}
}

func TestCORSPreflightAndHeaders(t *testing.T) {
	env := newTestEnvWith(t, []string{"https://app.example.com"}, "")
	request, err := http.NewRequest(http.MethodOptions, env.server.URL+"/api/v1/leaderboard", nil)
	if err != nil {
		t.Fatalf("build preflight: %v", err)
	}
	request.Header.Set("Origin", "https://app.example.com")
	request.Header.Set("Access-Control-Request-Method", "GET")
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatalf("preflight: %v", err)
	}
	response.Body.Close()
	if response.StatusCode != http.StatusNoContent {
		t.Fatalf("expected 204, got %d", response.StatusCode)
	}
	if origin := response.Header.Get("Access-Control-Allow-Origin"); origin != "https://app.example.com" {
		t.Fatalf("unexpected allow origin %q", origin)
	}
	if methods := response.Header.Get("Access-Control-Allow-Methods"); methods != "GET,POST,OPTIONS" {
		t.Fatalf("unexpected methods %q", methods)
	}
	if headers := response.Header.Get("Access-Control-Allow-Headers"); headers != "Content-Type" {
		t.Fatalf("unexpected headers %q", headers)
	}
	if vary := response.Header.Get("Vary"); !strings.Contains(vary, "Origin") {
		t.Fatalf("missing Vary Origin: %q", vary)
	}

	request, err = http.NewRequest(http.MethodGet, env.server.URL+"/api/v1/health", nil)
	if err != nil {
		t.Fatalf("build health: %v", err)
	}
	request.Header.Set("Origin", "https://evil.example.com")
	response, err = http.DefaultClient.Do(request)
	if err != nil {
		t.Fatalf("health: %v", err)
	}
	response.Body.Close()
	if origin := response.Header.Get("Access-Control-Allow-Origin"); origin != "" {
		t.Fatalf("unexpected allow origin for unknown origin %q", origin)
	}
}

func TestLeaderboardURLCandidates(t *testing.T) {
	env := newTestEnvWith(t, []string{"*"}, "")
	request, err := http.NewRequest(http.MethodGet, env.server.URL+"/api/v1/health", nil)
	if err != nil {
		t.Fatalf("build request: %v", err)
	}
	request.Header.Set("X-Forwarded-Proto", "https")
	request.Host = "leader.example.com"
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatalf("health: %v", err)
	}
	response.Body.Close()

	clientID := "client-host001"
	payload := reportRequest{
		ClientID:     clientID,
		ClientSecret: "secret-host-abcdef",
		DisplayName:  "推断",
		Range:        "7d",
		Records:      []reportRecord{},
	}
	response, raw := env.postReport(t, payload)
	if response.StatusCode != http.StatusOK {
		t.Fatalf("report status %d body %s", response.StatusCode, string(raw))
	}
	var forwardReq *http.Request
	forwardReq, err = http.NewRequest(http.MethodGet, env.server.URL+"/api/v1/usage/rank?clientId="+clientID, nil)
	if err != nil {
		t.Fatalf("build rank request: %v", err)
	}
	forwardReq.Header.Set("X-Forwarded-Proto", "https")
	forwardReq.Host = "leader.example.com"
	response, err = http.DefaultClient.Do(forwardReq)
	if err != nil {
		t.Fatalf("rank: %v", err)
	}
	raw, err = io.ReadAll(response.Body)
	response.Body.Close()
	if err != nil {
		t.Fatalf("read rank: %v", err)
	}
	rank := decodeRank(t, raw)
	if rank.LeaderboardURL != "https://leader.example.com/?me="+clientID {
		t.Fatalf("unexpected inferred url %q", rank.LeaderboardURL)
	}
}

func TestAPINotFoundAndMethodNotAllowed(t *testing.T) {
	env := newTestEnv(t)
	response, raw := env.get(t, "/api/v1/unknown")
	if response.StatusCode != http.StatusNotFound {
		t.Fatalf("expected 404, got %d", response.StatusCode)
	}
	if code := decodeAPIError(t, raw).Error; code != "not_found" {
		t.Fatalf("unexpected code %q", code)
	}
	response, raw = requestJSON(t, http.MethodPost, env.server.URL+"/api/v1/leaderboard", map[string]string{})
	if response.StatusCode != http.StatusMethodNotAllowed {
		t.Fatalf("expected 405, got %d body %s", response.StatusCode, string(raw))
	}
}

func TestPayloadTooLarge(t *testing.T) {
	env := newTestEnv(t)
	body := `{"clientId":"client-big0001","records":[` + strings.Repeat(`{"date":"2026-12-09"},`, 700000) + `{}]}`
	request, err := http.NewRequest(http.MethodPost, env.server.URL+"/api/v1/usage/report", strings.NewReader(body))
	if err != nil {
		t.Fatalf("build request: %v", err)
	}
	request.Header.Set("Content-Type", "application/json")
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatalf("execute request: %v", err)
	}
	defer response.Body.Close()
	raw, err := io.ReadAll(response.Body)
	if err != nil {
		t.Fatalf("read response: %v", err)
	}
	if response.StatusCode != http.StatusRequestEntityTooLarge {
		t.Fatalf("expected 413, got %d body %s", response.StatusCode, string(raw))
	}
}

func TestClientIPPrefersFlyHeader(t *testing.T) {
	request := httptest.NewRequest(http.MethodGet, "/", nil)
	request.RemoteAddr = "172.16.0.2:1234"
	request.Header.Set("Fly-Client-IP", "203.0.113.9")
	t.Setenv("FLY_APP_NAME", "snow-token-leaderboard")
	if got := clientIP(request); got != "203.0.113.9" {
		t.Fatalf("expected Fly-Client-IP, got %q", got)
	}
	t.Setenv("FLY_APP_NAME", "")
	if got := clientIP(request); got != "172.16.0.2" {
		t.Fatalf("expected RemoteAddr outside Fly, got %q", got)
	}
	request.Header.Set("Fly-Client-IP", "not-an-ip")
	t.Setenv("FLY_APP_NAME", "snow-token-leaderboard")
	if got := clientIP(request); got != "172.16.0.2" {
		t.Fatalf("expected fallback for invalid header, got %q", got)
	}
}

func TestRetireEndpoint(t *testing.T) {
	env := newTestEnv(t)
	date := clockNow.Format(store.DateLayout)
	base := reportRequest{
		ClientID:     "client-retire-api",
		ClientSecret: "secret-retire-api01",
		DeviceID:     "device-0001",
		DisplayName:  "退役接口",
		Range:        "7d",
		Records:      []reportRecord{recordFor(date, 1000, 1, 0)},
	}
	response, raw := env.postReport(t, base)
	if response.StatusCode != http.StatusOK {
		t.Fatalf("report status %d body %s", response.StatusCode, raw)
	}

	wrong := retireRequest{
		ClientID:     base.ClientID,
		ClientSecret: "wrong-secret-000000",
		DeviceID:     base.DeviceID,
	}
	response, raw = requestJSON(t, http.MethodPost, env.server.URL+"/api/v1/usage/retire", wrong)
	if response.StatusCode != http.StatusForbidden {
		t.Fatalf("wrong secret must be 403, got %d body %s", response.StatusCode, raw)
	}

	valid := retireRequest{
		ClientID:     base.ClientID,
		ClientSecret: base.ClientSecret,
		DeviceID:     base.DeviceID,
	}
	response, raw = requestJSON(t, http.MethodPost, env.server.URL+"/api/v1/usage/retire", valid)
	if response.StatusCode != http.StatusOK {
		t.Fatalf("retire status %d body %s", response.StatusCode, raw)
	}

	_, raw = env.get(t, "/api/v1/leaderboard?range=7d")
	board := decodeLeaderboard(t, raw)
	if board.Total != 0 || len(board.Items) != 0 {
		t.Fatalf("retired user must disappear, got %+v", board)
	}
}
