package api

import (
	"encoding/json"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/kedou/snow-token-leaderboard/internal/store"
)

const (
	maxTokenValue          = int64(1_000_000_000_000_000)
	maxRecords             = 2000
	maxSearchRunes         = 64
	minDateValue           = "2000-01-01"
	maxRecordTokens        = int64(20_000_000_000)
	maxRecordRequests      = int64(200_000)
	maxAvgTokensPerRequest = int64(5_000_000)
	maxBatchDateTokens     = int64(20_000_000_000)
)

var clientIDPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{8,64}$`)

var datePattern = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)

var hourKeyPattern = regexp.MustCompile(`^\d{4}-\d{2}-\d{2} (?:[01]\d|2[0-3])$`)

func validClientID(value string) bool {
	return clientIDPattern.MatchString(value)
}

func normalizeDeviceID(value string) (string, bool) {
	trimmed := strings.TrimSpace(value)
	if trimmed == "" {
		return "legacy", true
	}
	if !clientIDPattern.MatchString(trimmed) {
		return "", false
	}
	return trimmed, true
}

func validClientSecret(value string) bool {
	if len(value) < 16 || len(value) > 128 {
		return false
	}
	for i := 0; i < len(value); i++ {
		if value[i] < 0x21 || value[i] > 0x7e {
			return false
		}
	}
	return true
}

func normalizeDisplayName(value string) (string, bool) {
	trimmed := strings.TrimSpace(value)
	length := utf8.RuneCountInString(trimmed)
	if length < 1 || length > 32 {
		return "", false
	}
	if hasControlChars(trimmed) {
		return "", false
	}
	return trimmed, true
}

func validModelName(value string) bool {
	length := utf8.RuneCountInString(value)
	if length < 1 || length > 128 {
		return false
	}
	return !hasControlChars(value)
}

func hasControlChars(value string) bool {
	for _, char := range value {
		if unicode.IsControl(char) {
			return true
		}
	}
	return false
}

func validUsageDate(value string, maxDate string) bool {
	if !datePattern.MatchString(value) {
		return false
	}
	parsed, err := time.Parse(store.DateLayout, value)
	if err != nil {
		return false
	}
	if parsed.Format(store.DateLayout) != value {
		return false
	}
	if value < minDateValue || value > maxDate {
		return false
	}
	return true
}

func parseCount(raw json.Number) (int64, bool) {
	text := raw.String()
	if text == "" {
		return 0, true
	}
	if strings.ContainsAny(text, ".eE") {
		return 0, false
	}
	value, err := strconv.ParseInt(text, 10, 64)
	if err != nil {
		return 0, false
	}
	if value < 0 || value > maxTokenValue {
		return 0, false
	}
	return value, true
}

func resolveRange(rng string) string {
	trimmed := strings.TrimSpace(rng)
	if trimmed == "" {
		return "7d"
	}
	return trimmed
}
