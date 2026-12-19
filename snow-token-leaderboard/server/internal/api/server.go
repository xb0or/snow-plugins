package api

import (
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/kedou/snow-token-leaderboard/internal/store"
)

type Options struct {
	Store          *store.Store
	Now            func() time.Time
	AllowedOrigins []string
	PublicURL      string
	Static         http.Handler
}

type server struct {
	store         *store.Store
	now           func() time.Time
	publicURL     string
	reportIP      *rateLimiter
	reportClient  *rateLimiter
	replaceLimit  *rateLimiter
	rankIP        *rateLimiter
	replaceMu     sync.Mutex
	replaceWindow map[string]time.Time
}

func NewRouter(opts Options) http.Handler {
	now := opts.Now
	if now == nil {
		now = time.Now
	}
	instance := &server{
		store:         opts.Store,
		now:           now,
		publicURL:     strings.TrimSuffix(strings.TrimSpace(opts.PublicURL), "/"),
		reportIP:      newRateLimiter(30, time.Minute, now),
		reportClient:  newRateLimiter(20, time.Minute, now),
		replaceLimit:  newRateLimiter(1, time.Minute, now),
		rankIP:        newRateLimiter(120, time.Minute, now),
		replaceWindow: make(map[string]time.Time),
	}
	static := opts.Static
	if static == nil {
		static = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			http.NotFound(w, r)
		})
	}

	router := chi.NewRouter()
	router.Use(recoverMiddleware)
	router.Use(securityHeaders)
	router.Use(corsMiddleware(opts.AllowedOrigins))
	router.Route("/api/v1", func(r chi.Router) {
		r.Get("/health", instance.handleHealth)
		r.Post("/usage/report", instance.handleReport)
		r.Post("/usage/retire", instance.handleRetire)
		r.Get("/usage/rank", instance.handleRank)
		r.Get("/leaderboard", instance.handleLeaderboard)
		r.Get("/stats/global", instance.handleGlobalStats)
		r.Get("/stats/models", instance.handleModelStats)
		r.Get("/users/{clientId}/models", instance.handleUserModels)
	})
	router.NotFound(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/") {
			writeError(w, http.StatusNotFound, "not_found", "接口不存在")
			return
		}
		static.ServeHTTP(w, r)
	})
	router.MethodNotAllowed(func(w http.ResponseWriter, r *http.Request) {
		writeError(w, http.StatusMethodNotAllowed, "method_not_allowed", "请求方法不被支持")
	})
	return router
}

func (s *server) leaderboardURL(r *http.Request, clientID string) string {
	base := s.publicURL
	if base == "" {
		scheme := "http"
		if forwarded := strings.TrimSpace(r.Header.Get("X-Forwarded-Proto")); forwarded != "" {
			scheme = strings.TrimSpace(strings.Split(forwarded, ",")[0])
		} else if r.TLS != nil {
			scheme = "https"
		}
		base = scheme + "://" + r.Host
	}
	return base + "/?me=" + url.QueryEscape(clientID)
}

type healthResponse struct {
	OK   bool   `json:"ok"`
	Time string `json:"time"`
}

func (s *server) handleHealth(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, healthResponse{OK: true, Time: s.now().Format(time.RFC3339)})
}
