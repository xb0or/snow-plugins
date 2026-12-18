package store

import (
	"context"
	"errors"
	"math"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func testNow() time.Time {
	location := time.FixedZone("CST", 8*3600)
	return time.Date(2026, 12, 9, 18, 30, 0, 0, location)
}

func openTestStore(t *testing.T, now time.Time) *Store {
	t.Helper()
	path := filepath.Join(t.TempDir(), "test.db")
	opened, err := Open(path, Options{Now: func() time.Time { return now }})
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	t.Cleanup(func() { opened.Close() })
	return opened
}

func reportUser(t *testing.T, st *Store, clientID string, displayName string, secret string, records []Record) {
	t.Helper()
	err := st.Report(context.Background(), ReportInput{
		ClientID:    clientID,
		SecretHash:  HashSecret(secret),
		DisplayName: displayName,
		Records:     records,
	})
	if err != nil {
		t.Fatalf("report %s: %v", clientID, err)
	}
}

func dailyRecord(date string, total int64, requests int64, failures int64) Record {
	return Record{
		Date:             date,
		ModelName:        "test-model",
		TotalTokens:      total,
		InputTokens:      total / 4,
		CacheReadTokens:  total / 2,
		CacheWriteTokens: total / 8,
		OutputTokens:     total - total/4 - total/2,
		Requests:         requests,
		Errors:           failures,
	}
}

func TestPragmasApplied(t *testing.T) {
	st := openTestStore(t, testNow())
	var journal string
	if err := st.db.QueryRow(`PRAGMA journal_mode`).Scan(&journal); err != nil {
		t.Fatalf("read journal_mode: %v", err)
	}
	if strings.ToLower(journal) != "wal" {
		t.Fatalf("expected wal journal mode, got %q", journal)
	}
	var foreignKeys int
	if err := st.db.QueryRow(`PRAGMA foreign_keys`).Scan(&foreignKeys); err != nil {
		t.Fatalf("read foreign_keys: %v", err)
	}
	if foreignKeys != 1 {
		t.Fatalf("expected foreign_keys enabled, got %d", foreignKeys)
	}
	var busyTimeout int
	if err := st.db.QueryRow(`PRAGMA busy_timeout`).Scan(&busyTimeout); err != nil {
		t.Fatalf("read busy_timeout: %v", err)
	}
	if busyTimeout != 5000 {
		t.Fatalf("expected busy_timeout 5000, got %d", busyTimeout)
	}
	var synchronous int
	if err := st.db.QueryRow(`PRAGMA synchronous`).Scan(&synchronous); err != nil {
		t.Fatalf("read synchronous: %v", err)
	}
	if synchronous != 1 {
		t.Fatalf("expected synchronous NORMAL (1), got %d", synchronous)
	}
}

func TestReportIsIdempotent(t *testing.T) {
	now := testNow()
	st := openTestStore(t, now)
	date := now.Format(DateLayout)
	records := []Record{dailyRecord(date, 1_000_000, 10, 1)}

	reportUser(t, st, "client-0001", "用户一", "secret-0001-abcdef", records)
	reportUser(t, st, "client-0001", "用户一", "secret-0001-abcdef", records)

	stats, err := st.GlobalStats(context.Background(), "today", now)
	if err != nil {
		t.Fatalf("global stats: %v", err)
	}
	if stats.TotalTokens != 1_000_000 {
		t.Fatalf("expected 1000000 tokens after repeat report, got %d", stats.TotalTokens)
	}
	if stats.Requests != 10 {
		t.Fatalf("expected 10 requests, got %d", stats.Requests)
	}
}

func TestReportRejectsWrongSecret(t *testing.T) {
	now := testNow()
	st := openTestStore(t, now)
	date := now.Format(DateLayout)
	reportUser(t, st, "client-0002", "用户二", "secret-0002-abcdef", []Record{dailyRecord(date, 500, 1, 0)})

	err := st.Report(context.Background(), ReportInput{
		ClientID:    "client-0002",
		SecretHash:  HashSecret("wrong-secret-0002"),
		DisplayName: "用户二",
		Records:     []Record{dailyRecord(date, 900, 1, 0)},
	})
	if !errors.Is(err, ErrInvalidSecret) {
		t.Fatalf("expected ErrInvalidSecret, got %v", err)
	}
}

func TestRankNeighbors(t *testing.T) {
	now := testNow()
	st := openTestStore(t, now)
	date := now.Format(DateLayout)
	reportUser(t, st, "client-top", "榜首", "secret-top-000000", []Record{dailyRecord(date, 300, 3, 0)})
	reportUser(t, st, "client-mid", "中间", "secret-mid-000000", []Record{dailyRecord(date, 200, 2, 0)})
	reportUser(t, st, "client-low", "榜尾", "secret-low-000000", []Record{dailyRecord(date, 100, 1, 0)})

	window, err := ResolveWindow("7d", now)
	if err != nil {
		t.Fatalf("resolve window: %v", err)
	}
	result, err := st.Rank(context.Background(), "client-mid", window)
	if err != nil {
		t.Fatalf("rank: %v", err)
	}
	if result.Rank != 2 || result.TotalUsers != 3 || result.MyTokens != 200 {
		t.Fatalf("unexpected rank result: %+v", result)
	}
	if result.Prev == nil || result.Prev.DisplayName != "榜首" || result.Prev.Tokens != 300 {
		t.Fatalf("unexpected prev: %+v", result.Prev)
	}
	if result.Next == nil || result.Next.DisplayName != "榜尾" || result.Next.Tokens != 100 {
		t.Fatalf("unexpected next: %+v", result.Next)
	}

	first, err := st.Rank(context.Background(), "client-top", window)
	if err != nil {
		t.Fatalf("rank first: %v", err)
	}
	if first.Prev != nil {
		t.Fatalf("first place should have nil prev, got %+v", first.Prev)
	}
	if first.Next == nil || first.Next.Tokens != 200 {
		t.Fatalf("unexpected next for first place: %+v", first.Next)
	}

	last, err := st.Rank(context.Background(), "client-low", window)
	if err != nil {
		t.Fatalf("rank last: %v", err)
	}
	if last.Next != nil {
		t.Fatalf("last place should have nil next, got %+v", last.Next)
	}

	unknown, err := st.Rank(context.Background(), "client-unknown", window)
	if err != nil {
		t.Fatalf("rank unknown: %v", err)
	}
	if unknown.Rank != 4 || unknown.TotalUsers != 3 || unknown.MyTokens != 0 || unknown.Prev != nil || unknown.Next != nil {
		t.Fatalf("unexpected unknown rank: %+v", unknown)
	}
}

func TestLeaderboardTieBreakAndTopModel(t *testing.T) {
	now := testNow()
	st := openTestStore(t, now)
	date := now.Format(DateLayout)
	reportUser(t, st, "client-b", "阿波", "secret-bbbbbbbb", []Record{
		dailyRecord(date, 400, 4, 0),
		dailyRecord(date, 600, 6, 1),
	})
	reportUser(t, st, "client-a", "阿啊", "secret-aaaaaaaa", []Record{dailyRecord(date, 1000, 9, 2)})

	window, err := ResolveWindow("7d", now)
	if err != nil {
		t.Fatalf("resolve window: %v", err)
	}
	page, err := st.Leaderboard(context.Background(), LeaderboardQuery{
		Window: window, Sort: SortTotalTokens, Page: 1, PageSize: 50,
	})
	if err != nil {
		t.Fatalf("leaderboard: %v", err)
	}
	if page.Total != 2 || page.TotalUsers != 2 {
		t.Fatalf("unexpected totals: %+v", page)
	}
	if page.Items[0].ClientID != "client-a" || page.Items[0].Rank != 1 {
		t.Fatalf("unexpected first item: %+v", page.Items[0])
	}

	reportUser(t, st, "client-c", "阿啊", "secret-cccccccc", []Record{dailyRecord(date, 1000, 1, 0)})
	page, err = st.Leaderboard(context.Background(), LeaderboardQuery{
		Window: window, Sort: SortTotalTokens, Page: 1, PageSize: 50,
	})
	if err != nil {
		t.Fatalf("leaderboard ties: %v", err)
	}
	if page.Items[0].ClientID != "client-a" || page.Items[1].ClientID != "client-c" {
		t.Fatalf("tie should order by display name then client id, got %s, %s", page.Items[0].ClientID, page.Items[1].ClientID)
	}
}

func TestLeaderboardSortAndPaging(t *testing.T) {
	now := testNow()
	st := openTestStore(t, now)
	date := now.Format(DateLayout)
	reportUser(t, st, "client-a", "甲", "secret-aaaaaaaa", []Record{dailyRecord(date, 1000, 10, 0)})
	reportUser(t, st, "client-b", "乙", "secret-bbbbbbbb", []Record{dailyRecord(date, 900, 30, 0)})
	reportUser(t, st, "client-c", "丙", "secret-cccccccc", []Record{dailyRecord(date, 800, 20, 0)})

	window, err := ResolveWindow("7d", now)
	if err != nil {
		t.Fatalf("resolve window: %v", err)
	}
	byRequests, err := st.Leaderboard(context.Background(), LeaderboardQuery{
		Window: window, Sort: SortRequests, Page: 1, PageSize: 50,
	})
	if err != nil {
		t.Fatalf("sort by requests: %v", err)
	}
	if byRequests.Items[0].ClientID != "client-b" || byRequests.Items[1].ClientID != "client-c" {
		t.Fatalf("unexpected request order: %+v", byRequests.Items)
	}

	paged, err := st.Leaderboard(context.Background(), LeaderboardQuery{
		Window: window, Sort: SortTotalTokens, Page: 2, PageSize: 2,
	})
	if err != nil {
		t.Fatalf("paged leaderboard: %v", err)
	}
	if len(paged.Items) != 1 || paged.Items[0].ClientID != "client-c" {
		t.Fatalf("unexpected page 2: %+v", paged.Items)
	}

	searched, err := st.Leaderboard(context.Background(), LeaderboardQuery{
		Window: window, Sort: SortTotalTokens, Search: "乙", Page: 1, PageSize: 50,
	})
	if err != nil {
		t.Fatalf("search leaderboard: %v", err)
	}
	if searched.Total != 1 || len(searched.Items) != 1 || searched.Items[0].ClientID != "client-b" {
		t.Fatalf("unexpected search result: %+v", searched)
	}
	if searched.TotalUsers != 3 {
		t.Fatalf("search should not change totalUsers, got %d", searched.TotalUsers)
	}

	rate, err := st.Leaderboard(context.Background(), LeaderboardQuery{
		Window: window, Sort: SortCacheHitRate, Page: 1, PageSize: 50,
	})
	if err != nil {
		t.Fatalf("sort by cache hit rate: %v", err)
	}
	if len(rate.Items) != 3 {
		t.Fatalf("unexpected cache hit rate items: %+v", rate.Items)
	}
}

func TestRangeFiltering(t *testing.T) {
	now := testNow()
	st := openTestStore(t, now)
	daysAgo := func(n int) string { return now.AddDate(0, 0, -n).Format(DateLayout) }
	reportUser(t, st, "client-range", "范围", "secret-ranger00", []Record{
		dailyRecord(daysAgo(0), 100, 1, 0),
		dailyRecord(daysAgo(3), 200, 1, 0),
		dailyRecord(daysAgo(10), 300, 1, 0),
		dailyRecord(daysAgo(40), 400, 1, 0),
	})

	cases := []struct {
		rng  string
		want int64
	}{
		{"today", 100},
		{"7d", 300},
		{"30d", 600},
		{"all", 1000},
	}
	for _, tc := range cases {
		stats, err := st.GlobalStats(context.Background(), tc.rng, now)
		if err != nil {
			t.Fatalf("stats %s: %v", tc.rng, err)
		}
		if stats.TotalTokens != tc.want {
			t.Fatalf("range %s: expected %d tokens, got %d", tc.rng, tc.want, stats.TotalTokens)
		}
	}
}

func TestGlobalStatsDailyFillAndRates(t *testing.T) {
	now := testNow()
	st := openTestStore(t, now)
	today := now.Format(DateLayout)
	yesterday := now.AddDate(0, 0, -1).Format(DateLayout)

	err := st.Report(context.Background(), ReportInput{
		ClientID:    "client-stats",
		SecretHash:  HashSecret("secret-stats-000"),
		DisplayName: "统计",
		Records: []Record{
			{
				Date:        today,
				TotalTokens: 1000, InputTokens: 100, CacheReadTokens: 600, CacheWriteTokens: 100,
				OutputTokens: 300, Requests: 10, Errors: 1,
			},
			{
				Date:        yesterday,
				TotalTokens: 500, InputTokens: 50, CacheReadTokens: 300, CacheWriteTokens: 50,
				OutputTokens: 150, Requests: 5, Errors: 0,
			},
		},
	})
	if err != nil {
		t.Fatalf("report stats: %v", err)
	}

	stats, err := st.GlobalStats(context.Background(), "7d", now)
	if err != nil {
		t.Fatalf("global stats: %v", err)
	}
	if stats.Days != 7 || len(stats.Daily) != 7 {
		t.Fatalf("expected 7 days, got %d/%d", stats.Days, len(stats.Daily))
	}
	if stats.FirstDate != now.AddDate(0, 0, -6).Format(DateLayout) || stats.LastDate != today {
		t.Fatalf("unexpected bounds %s..%s", stats.FirstDate, stats.LastDate)
	}
	if stats.Daily[0].Date != stats.FirstDate || stats.Daily[6].Date != today {
		t.Fatalf("daily ordering broken: %+v", stats.Daily)
	}
	if stats.Daily[5].TotalTokens != 500 || stats.Daily[6].TotalTokens != 1000 {
		t.Fatalf("daily zero fill or values broken: %+v", stats.Daily)
	}
	if stats.Daily[0].TotalTokens != 0 {
		t.Fatalf("expected zero-filled day, got %+v", stats.Daily[0])
	}
	if stats.TotalTokens != 1500 || stats.Requests != 15 || stats.Errors != 1 {
		t.Fatalf("unexpected totals: %+v", stats)
	}
	if stats.InputTokens != 1200 {
		t.Fatalf("expected input total 1200, got %d", stats.InputTokens)
	}
	if stats.CacheReadTokens != 900 || stats.CacheWriteTokens != 150 || stats.OutputTokens != 450 {
		t.Fatalf("unexpected breakdown: %+v", stats)
	}
	if math.Abs(float64(stats.CacheReadTokens)/float64(stats.InputTokens)-0.75) > 1e-9 {
		t.Fatalf("unexpected cache hit rate")
	}
	if stats.Users != 1 {
		t.Fatalf("expected 1 user, got %d", stats.Users)
	}
}

func TestGlobalStatsAllRangeCappedAt366(t *testing.T) {
	now := testNow()
	st := openTestStore(t, now)
	old := now.AddDate(0, 0, -400).Format(DateLayout)
	recent := now.AddDate(0, 0, -10).Format(DateLayout)
	reportUser(t, st, "client-old", "老用户", "secret-old-00000", []Record{
		dailyRecord(old, 700, 1, 0),
		dailyRecord(recent, 300, 1, 0),
	})

	stats, err := st.GlobalStats(context.Background(), "all", now)
	if err != nil {
		t.Fatalf("global stats all: %v", err)
	}
	if stats.Days != 366 || len(stats.Daily) != 366 {
		t.Fatalf("expected 366 days capped, got %d", stats.Days)
	}
	if stats.FirstDate != now.AddDate(0, 0, -365).Format(DateLayout) {
		t.Fatalf("unexpected first date %s", stats.FirstDate)
	}
	if stats.TotalTokens != 300 {
		t.Fatalf("records older than the cap must be excluded, got %d", stats.TotalTokens)
	}
}

func TestReportMergesSameDateRows(t *testing.T) {
	st := openTestStore(t, testNow())
	date := testNow().Format(DateLayout)
	reportUser(t, st, "client-merge", "合并", "secret-merge-0001", []Record{
		dailyRecord(date, 600, 3, 0),
		dailyRecord(date, 400, 2, 1),
	})
	window, err := ResolveWindow("7d", testNow())
	if err != nil {
		t.Fatalf("resolve window: %v", err)
	}
	rank, err := st.Rank(context.Background(), "client-merge", window)
	if err != nil {
		t.Fatalf("rank: %v", err)
	}
	if rank.MyTokens != 1000 {
		t.Fatalf("same-day rows must merge, got %d", rank.MyTokens)
	}
	page, err := st.Leaderboard(context.Background(), LeaderboardQuery{
		Window: window, Sort: SortTotalTokens, Page: 1, PageSize: 10,
	})
	if err != nil {
		t.Fatalf("leaderboard: %v", err)
	}
	if page.Items[0].Requests != 5 || page.Items[0].Errors != 1 {
		t.Fatalf("unexpected merged counters %+v", page.Items[0])
	}
}

func TestMultiDeviceAggregates(t *testing.T) {
	st := openTestStore(t, testNow())
	date := testNow().Format(DateLayout)
	secret := "secret-multi-0001"
	report := func(device string, total int64, requests int64) {
		err := st.Report(context.Background(), ReportInput{
			ClientID:    "client-multi",
			DeviceID:    device,
			SecretHash:  HashSecret(secret),
			DisplayName: "多设备",
			Records:     []Record{dailyRecord(date, total, requests, 0)},
		})
		if err != nil {
			t.Fatalf("report %s: %v", device, err)
		}
	}
	report("device-0001", 600, 3)
	report("device-0002", 400, 2)
	window, err := ResolveWindow("7d", testNow())
	if err != nil {
		t.Fatalf("resolve window: %v", err)
	}
	rank, err := st.Rank(context.Background(), "client-multi", window)
	if err != nil {
		t.Fatalf("rank: %v", err)
	}
	if rank.MyTokens != 1000 {
		t.Fatalf("expected summed devices, got %d", rank.MyTokens)
	}
	page, err := st.Leaderboard(context.Background(), LeaderboardQuery{
		Window: window, Sort: SortTotalTokens, Page: 1, PageSize: 10,
	})
	if err != nil {
		t.Fatalf("leaderboard: %v", err)
	}
	if page.Total != 1 || page.Items[0].TotalTokens != 1000 || page.Items[0].Requests != 5 {
		t.Fatalf("unexpected multi-device aggregate %+v", page)
	}
}

func TestLegacyRowsReplacedByDeviceReport(t *testing.T) {
	st := openTestStore(t, testNow())
	date := testNow().Format(DateLayout)
	secret := "secret-legacy-replace"
	report := func(device string, total int64) {
		err := st.Report(context.Background(), ReportInput{
			ClientID:    "client-replace",
			DeviceID:    device,
			SecretHash:  HashSecret(secret),
			DisplayName: "替换旧数据",
			Records:     []Record{dailyRecord(date, total, 1, 0)},
		})
		if err != nil {
			t.Fatalf("report %s: %v", device, err)
		}
	}
	report("", 600)
	report("device-0001", 400)
	window, err := ResolveWindow("7d", testNow())
	if err != nil {
		t.Fatalf("resolve window: %v", err)
	}
	rank, err := st.Rank(context.Background(), "client-replace", window)
	if err != nil {
		t.Fatalf("rank: %v", err)
	}
	if rank.MyTokens != 400 {
		t.Fatalf("legacy rows must be replaced, got %d", rank.MyTokens)
	}
}

func TestRetireOnlyRemovesThatDevice(t *testing.T) {
	st := openTestStore(t, testNow())
	date := testNow().Format(DateLayout)
	secret := "secret-retire-0001"
	report := func(device string, total int64) {
		err := st.Report(context.Background(), ReportInput{
			ClientID:    "client-retire",
			DeviceID:    device,
			SecretHash:  HashSecret(secret),
			DisplayName: "退役设备",
			Records:     []Record{dailyRecord(date, total, 1, 0)},
		})
		if err != nil {
			t.Fatalf("report %s: %v", device, err)
		}
	}
	report("device-0001", 600)
	report("device-0002", 400)
	if err := st.Retire(context.Background(), RetireInput{
		ClientID: "client-retire", DeviceID: "device-0001", SecretHash: HashSecret(secret),
	}); err != nil {
		t.Fatalf("retire first device: %v", err)
	}
	window, err := ResolveWindow("7d", testNow())
	if err != nil {
		t.Fatalf("resolve window: %v", err)
	}
	rank, err := st.Rank(context.Background(), "client-retire", window)
	if err != nil {
		t.Fatalf("rank: %v", err)
	}
	if rank.MyTokens != 400 {
		t.Fatalf("expected remaining device tokens, got %d", rank.MyTokens)
	}
	if err := st.Retire(context.Background(), RetireInput{
		ClientID: "client-retire", DeviceID: "device-0002", SecretHash: HashSecret(secret),
	}); err != nil {
		t.Fatalf("retire second device: %v", err)
	}
	page, err := st.Leaderboard(context.Background(), LeaderboardQuery{
		Window: window, Sort: SortTotalTokens, Page: 1, PageSize: 10,
	})
	if err != nil {
		t.Fatalf("leaderboard: %v", err)
	}
	if page.Total != 0 {
		t.Fatalf("expected user removed, got %d", page.Total)
	}
}

func TestReportReplaceDeviceClearsOldRows(t *testing.T) {
	st := openTestStore(t, testNow())
	date := testNow().Format(DateLayout)
	secret := "secret-replace-device"
	report := func(model string, total int64, replace bool) {
		err := st.Report(context.Background(), ReportInput{
			ClientID:      "client-replace-device",
			DeviceID:      "device-0001",
			ReplaceDevice: replace,
			SecretHash:    HashSecret(secret),
			DisplayName:   "替换设备",
			Records:       []Record{{Date: date, ModelName: model, TotalTokens: total, InputTokens: total, Requests: 1}},
		})
		if err != nil {
			t.Fatalf("report %s: %v", model, err)
		}
	}
	report("deepseek-v4.1-flash", 600, false)
	report("gpt-6.2-sol", 400, true)
	window, err := ResolveWindow("7d", testNow())
	if err != nil {
		t.Fatalf("resolve window: %v", err)
	}
	page, err := st.Leaderboard(context.Background(), LeaderboardQuery{
		Window: window, Sort: SortTotalTokens, Page: 1, PageSize: 10,
	})
	if err != nil {
		t.Fatalf("leaderboard: %v", err)
	}
	if page.Total != 1 || page.Items[0].TotalTokens != 400 || page.Items[0].TopModel != "gpt-6.2-sol" {
		t.Fatalf("unexpected replace result %+v", page)
	}
}

func TestResolveWindowYesterday(t *testing.T) {
	now := testNow()
	expected := shiftDays(now.Format(DateLayout), -1)
	window, err := ResolveWindow("yesterday", now)
	if err != nil {
		t.Fatalf("resolve yesterday: %v", err)
	}
	if !window.HasStart || window.Start != expected || window.End != expected {
		t.Fatalf("unexpected yesterday window %+v", window)
	}
	if !IsValidRange("yesterday") {
		t.Fatalf("yesterday should be a valid range")
	}
}
