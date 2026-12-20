package api

import (
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"github.com/kedou/snow-token-leaderboard/internal/store"
)

func securityRecord(date string, model string, total int64, requests int64) reportRecord {
	return reportRecord{
		Date:            date,
		ModelName:       model,
		TotalTokens:     jsonNumber(total),
		InputTokens:     jsonNumber(total),
		OutputTokens:    jsonNumber(0),
		CacheReadTokens: jsonNumber(0),
		Requests:        jsonNumber(requests),
		Errors:          jsonNumber(0),
	}
}

func securityPayload(clientID, secret, device string, records []reportRecord) reportRequest {
	return reportRequest{
		ClientID:     clientID,
		ClientSecret: secret,
		DeviceID:     device,
		DisplayName:  "安全测试",
		Range:        "7d",
		Records:      records,
	}
}

func expectStatus(t *testing.T, response *http.Response, raw []byte, want int, code string) {
	t.Helper()
	if response.StatusCode != want {
		t.Fatalf("status = %d, want %d, body = %s", response.StatusCode, want, string(raw))
	}
	if code != "" && decodeAPIError(t, raw).Error != code {
		t.Fatalf("error code = %q, want %q", decodeAPIError(t, raw).Error, code)
	}
}

func TestReportRejectsInvalidTotalsAndOversize(t *testing.T) {
	env := newTestEnv(t)
	date := clockNow.Format(store.DateLayout)
	secret := "secret-sec-0001-abcd"

	mismatch := recordFor(date, 1000, 1, 0)
	mismatch.TotalTokens = jsonNumber(999)
	resp, raw := env.postReport(t, securityPayload("client-sec-0001", secret, "device-sec-0001", []reportRecord{mismatch}))
	expectStatus(t, resp, raw, http.StatusBadRequest, "invalid_totals")

	noRequests := recordFor(date, 1000, 0, 0)
	resp, raw = env.postReport(t, securityPayload("client-sec-0001", secret, "device-sec-0001", []reportRecord{noRequests}))
	expectStatus(t, resp, raw, http.StatusBadRequest, "invalid_totals")

	tooLarge := securityRecord(date, "m", 20_000_000_001, 10_000)
	resp, raw = env.postReport(t, securityPayload("client-sec-0001", secret, "device-sec-0001", []reportRecord{tooLarge}))
	expectStatus(t, resp, raw, http.StatusBadRequest, "record_too_large")

	highAvg := securityRecord(date, "m", 6_000_000, 1)
	resp, raw = env.postReport(t, securityPayload("client-sec-0001", secret, "device-sec-0001", []reportRecord{highAvg}))
	expectStatus(t, resp, raw, http.StatusBadRequest, "record_too_large")
}

func TestReportDeviceLimit(t *testing.T) {
	env := newTestEnv(t)
	date := clockNow.Format(store.DateLayout)
	secret := "secret-device-limit"
	for index := 0; index < store.MaxDevicesPerAccount; index++ {
		device := "device-limit-" + string(rune('a'+index))
		resp, raw := env.postReport(t, securityPayload("client-device-limit", secret, device, []reportRecord{recordFor(date, 100, 1, 0)}))
		expectStatus(t, resp, raw, http.StatusOK, "")
	}
	resp, raw := env.postReport(t, securityPayload("client-device-limit", secret, "device-limit-extra", []reportRecord{recordFor(date, 100, 1, 0)}))
	expectStatus(t, resp, raw, http.StatusConflict, "device_limit")
}

func TestReportStaleDateRequiresReplace(t *testing.T) {
	env := newTestEnv(t)
	today := clockNow.Format(store.DateLayout)
	oldDate := clockNow.AddDate(0, 0, -31).Format(store.DateLayout)
	secret := "secret-stale-date"
	resp, raw := env.postReport(t, securityPayload("client-stale-date", secret, "device-stale-01", []reportRecord{recordFor(today, 100, 1, 0)}))
	expectStatus(t, resp, raw, http.StatusOK, "")

	resp, raw = env.postReport(t, securityPayload("client-stale-date", secret, "device-stale-01", []reportRecord{recordFor(oldDate, 100, 1, 0)}))
	expectStatus(t, resp, raw, http.StatusBadRequest, "stale_date")

	replace := securityPayload("client-stale-date", secret, "device-stale-01", []reportRecord{recordFor(oldDate, 100, 1, 0)})
	replace.ReplaceDevice = true
	resp, raw = env.postReport(t, replace)
	expectStatus(t, resp, raw, http.StatusOK, "")
}

func TestReportDailyLimit(t *testing.T) {
	env := newTestEnv(t)
	date := clockNow.Format(store.DateLayout)
	secret := "secret-daily-limit"
	resp, raw := env.postReport(t, securityPayload("client-daily-limit", secret, "device-daily-01", []reportRecord{securityRecord(date, "model-one", 15_000_000_000, 3000)}))
	expectStatus(t, resp, raw, http.StatusOK, "")

	resp, raw = env.postReport(t, securityPayload("client-daily-limit", secret, "device-daily-01", []reportRecord{securityRecord(date, "model-two", 15_000_000_000, 3000)}))
	expectStatus(t, resp, raw, http.StatusBadRequest, "daily_limit")
}

func TestReportFullSyncBatches(t *testing.T) {
	env := newTestEnv(t)
	oldDate := clockNow.AddDate(0, 0, -60).Format(store.DateLayout)
	secret := "secret-full-sync-batch"
	first := securityPayload("client-full-sync-batch", secret, "device-full-sync-1", []reportRecord{recordFor(oldDate, 100, 1, 0)})
	first.ReplaceDevice = true
	first.FullSync = true
	resp, raw := env.postReport(t, first)
	expectStatus(t, resp, raw, http.StatusOK, "")

	secondRecord := recordFor(clockNow.AddDate(0, 0, -61).Format(store.DateLayout), 100, 1, 0)
	second := securityPayload("client-full-sync-batch", secret, "device-full-sync-1", []reportRecord{secondRecord})
	second.FullSync = true
	resp, raw = env.postReport(t, second)
	expectStatus(t, resp, raw, http.StatusOK, "")

	legacySecond := securityPayload("client-full-sync-batch", secret, "device-full-sync-1", []reportRecord{recordFor(clockNow.AddDate(0, 0, -62).Format(store.DateLayout), 100, 1, 0)})
	resp, raw = env.postReport(t, legacySecond)
	expectStatus(t, resp, raw, http.StatusOK, "")

	env.clock.advance(11 * time.Minute)
	sameOld := securityPayload("client-full-sync-batch", secret, "device-full-sync-1", []reportRecord{recordFor(oldDate, 100, 1, 0)})
	resp, raw = env.postReport(t, sameOld)
	expectStatus(t, resp, raw, http.StatusOK, "")

	changedOld := securityPayload("client-full-sync-batch", secret, "device-full-sync-1", []reportRecord{recordFor(oldDate, 200, 1, 0)})
	resp, raw = env.postReport(t, changedOld)
	expectStatus(t, resp, raw, http.StatusBadRequest, "stale_date")
}

func TestLeaderboardFlagsNewAccountAndHighAvg(t *testing.T) {
	env := newTestEnv(t)
	date := clockNow.Format(store.DateLayout)
	resp, raw := env.postReport(t, securityPayload("client-flag-new01", "secret-flag-new01", "device-flag-0001", []reportRecord{securityRecord(date, "m", 150_000_000, 100)}))
	expectStatus(t, resp, raw, http.StatusOK, "")
	resp, raw = env.postReport(t, securityPayload("client-flag-avg01", "secret-flag-avg01", "device-flag-0002", []reportRecord{securityRecord(date, "m", 3_000_000, 1)}))
	expectStatus(t, resp, raw, http.StatusOK, "")

	getResp, getRaw := env.get(t, "/api/v1/leaderboard?range=today&pageSize=10")
	if getResp.StatusCode != http.StatusOK {
		t.Fatalf("leaderboard status = %d body = %s", getResp.StatusCode, string(getRaw))
	}
	var page leaderboardResponse
	if err := json.Unmarshal(getRaw, &page); err != nil {
		t.Fatalf("decode leaderboard: %v", err)
	}
	flags := map[string]map[string]bool{}
	for _, item := range page.Items {
		set := map[string]bool{}
		for _, flag := range item.Flags {
			set[flag] = true
		}
		flags[item.ClientID] = set
	}
	if !flags["client-flag-new01"]["new_account"] || flags["client-flag-new01"]["high_avg"] {
		t.Fatalf("unexpected new account flags %+v", flags["client-flag-new01"])
	}
	if !flags["client-flag-avg01"]["high_avg"] || flags["client-flag-avg01"]["new_account"] {
		t.Fatalf("unexpected high avg flags %+v", flags["client-flag-avg01"])
	}
}
