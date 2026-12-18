package store

import "time"

const DateLayout = "2006-01-02"

type Window struct {
	Start    string
	End      string
	HasStart bool
}

func (w Window) clause() (string, []any) {
	if w.HasStart {
		return "date >= ? AND date <= ?", []any{w.Start, w.End}
	}
	return "date <= ?", []any{w.End}
}

func ResolveWindow(rng string, now time.Time) (Window, error) {
	today := now.Format(DateLayout)
	switch rng {
	case "today":
		return Window{Start: today, End: today, HasStart: true}, nil
	case "yesterday":
		day := shiftDays(today, -1)
		return Window{Start: day, End: day, HasStart: true}, nil
	case "7d":
		return Window{Start: shiftDays(today, -6), End: today, HasStart: true}, nil
	case "30d":
		return Window{Start: shiftDays(today, -29), End: today, HasStart: true}, nil
	case "all":
		return Window{End: today}, nil
	}
	return Window{}, ErrInvalidRange
}

func IsValidRange(rng string) bool {
	switch rng {
	case "today", "yesterday", "7d", "30d", "all":
		return true
	}
	return false
}

func shiftDays(date string, delta int) string {
	parsed, err := time.Parse(DateLayout, date)
	if err != nil {
		return date
	}
	return parsed.AddDate(0, 0, delta).Format(DateLayout)
}

func daysBetween(start string, end string) int {
	started, err := time.Parse(DateLayout, start)
	if err != nil {
		return 1
	}
	ended, err := time.Parse(DateLayout, end)
	if err != nil {
		return 1
	}
	days := int(ended.Sub(started).Hours()/24) + 1
	if days < 1 {
		return 1
	}
	return days
}

func enumerateDates(start string, end string) []string {
	days := daysBetween(start, end)
	dates := make([]string, 0, days)
	for i := 0; i < days; i++ {
		dates = append(dates, shiftDays(start, i))
	}
	return dates
}
