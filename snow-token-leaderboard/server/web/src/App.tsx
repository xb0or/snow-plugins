import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  GlobalStats,
  LeaderboardItem,
  LeaderboardResponse,
  ModelStatItem,
  Range,
  RankResponse,
  SortBy
} from './types';
import {
  describeError,
  fetchGlobalStats,
  fetchLeaderboard,
  fetchModelStats,
  fetchRank,
  fetchUserModels,
  isAbortError
} from './lib/api';
import { estimateUserCost, type UserCostEstimate } from './lib/pricing';
import { PAGE_SIZE, SEARCH_DEBOUNCE_MS } from './lib/constants';
import { toNumber } from './lib/format';
import { useDebouncedValue } from './hooks/useDebouncedValue';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { useTheme } from './hooks/useTheme';
import { useUiPreferences } from './hooks/useUiPreferences';
import { AmbientBackground } from './components/AmbientBackground';
import { TopNav, type ActiveTab } from './components/TopNav';
import { ErrorBar } from './components/ui';
import { KpiCards } from './components/KpiCards';
import { MyRankBanner } from './components/MyRankBanner';
import { Podium } from './components/Podium';
import { LeaderboardTable } from './components/LeaderboardTable';
import { TrendChart } from './components/TrendChart';
import { ModelSharePanel } from './components/ModelSharePanel';
import { ModelHistorySection } from './components/ModelHistorySection';
import { UserDetailDrawer } from './components/UserDetailDrawer';

export default function App() {
  const { mode, resolved, setTheme, cycleTheme } = useTheme();
  const {
    preset,
    setPreset,
    density,
    setDensity,
    chartType,
    setChartType,
    chartMetric,
    setChartMetric,
    motionLevel,
    setMotionLevel,
    resetPreferences
  } = useUiPreferences();

  const me = useMemo(() => {
    const value = new URLSearchParams(window.location.search).get('me');
    return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
  }, []);

  const [activeTab, setActiveTab] = useState<ActiveTab>('leaderboard');
  const [range, setRange] = useState<Range>('7d');
  const [sortBy, setSortBy] = useState<SortBy>('total_tokens');
  const [searchInput, setSearchInput] = useState('');
  const search = useDebouncedValue(searchInput, SEARCH_DEBOUNCE_MS);
  const [page, setPage] = useState(1);
  const [excludeCache, setExcludeCache] = useState(false);
  const [refreshToken, setRefreshToken] = useState(0);
  const [selectedUser, setSelectedUser] = useState<LeaderboardItem | null>(null);

  const [globalStats, setGlobalStats] = useState<GlobalStats | null>(null);
  const [modelStats, setModelStats] = useState<ModelStatItem[]>([]);
  const [modelTotalTokens, setModelTotalTokens] = useState(0);
  const [topItems, setTopItems] = useState<LeaderboardItem[]>([]);
  const [board, setBoard] = useState<LeaderboardResponse | null>(null);
  const [myRank, setMyRank] = useState<RankResponse | null>(null);
  const [statsLoading, setStatsLoading] = useState(true);
  const [modelStatsDegraded, setModelStatsDegraded] = useState(false);
  const [boardLoading, setBoardLoading] = useState(true);
  const [meLoading, setMeLoading] = useState(false);
  const [statsError, setStatsError] = useState('');
  const [boardError, setBoardError] = useState('');
  const [userCosts, setUserCosts] = useState<Record<string, UserCostEstimate | null>>({});
  const [globalCost, setGlobalCost] = useState<number | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    setStatsLoading(true);
    setStatsError('');
    setModelStatsDegraded(false);
    if (me) {
      setMyRank(null);
      setMeLoading(true);
    } else {
      setMeLoading(false);
    }

    const requests: Array<Promise<unknown>> = [
      fetchGlobalStats(range, controller.signal).then((data) => {
        if (!cancelled) setGlobalStats(data);
      }),
      fetchLeaderboard({ range, sortBy: 'total_tokens', page: 1, pageSize: 3 }, controller.signal).then((data) => {
        if (!cancelled) setTopItems(Array.isArray(data.items) ? data.items : []);
      }),
      fetchModelStats(range, controller.signal)
        .then((data) => {
          if (!cancelled) {
            setModelStats(Array.isArray(data.items) ? data.items : []);
            setModelTotalTokens(toNumber(data.totalTokens));
            setModelStatsDegraded(false);
          }
        })
        .catch((error: unknown) => {
          if (!cancelled && !isAbortError(error)) {
            setModelStats([]);
            setModelTotalTokens(0);
            setModelStatsDegraded(true);
          }
        })
    ];

    if (me) {
      requests.push(
        fetchRank(me, range, controller.signal)
          .then((data) => {
            if (!cancelled) setMyRank(data);
          })
          .catch((error: unknown) => {
            if (!cancelled && !isAbortError(error)) setMyRank(null);
          })
          .finally(() => {
            if (!cancelled) setMeLoading(false);
          })
      );
    }

    void Promise.allSettled(requests).then((results) => {
      if (cancelled) return;
      const rejected = results.filter(
        (result): result is PromiseRejectedResult => result.status === 'rejected' && !isAbortError(result.reason)
      );
      if (rejected.length > 0) {
        setStatsError(`部分数据加载失败：${describeError(rejected[0].reason)}`);
      }
      setStatsLoading(false);
    });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [range, refreshToken, me]);

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    setBoardLoading(true);
    setBoardError('');

    fetchLeaderboard({ range, sortBy, search, page, pageSize: PAGE_SIZE }, controller.signal)
      .then((data) => {
        if (!cancelled) setBoard(data);
      })
      .catch((error: unknown) => {
        if (!cancelled && !isAbortError(error)) setBoardError(describeError(error));
      })
      .finally(() => {
        if (!cancelled) setBoardLoading(false);
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [range, sortBy, search, page, refreshToken]);

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    setUserCosts({});
    setGlobalCost(null);

    const loadCosts = async () => {
      try {
        const allUsers = await fetchLeaderboard(
          { range, sortBy: 'total_tokens', page: 1, pageSize: 200 },
          controller.signal
        );
        const ids = (allUsers.items ?? []).map((item) => item.clientId).filter(Boolean);
        const results = await Promise.all(
          ids.map(async (clientId) => {
            try {
              const response = await fetchUserModels(clientId, range, controller.signal);
              return [
                clientId,
                estimateUserCost(
                  Array.isArray(response.items) ? response.items : [],
                  Boolean(response.truncated)
                )
              ] as const;
            } catch (error: unknown) {
              if (isAbortError(error)) return [clientId, undefined] as const;
              return [clientId, null] as const;
            }
          })
        );
        if (cancelled) return;
        const map: Record<string, UserCostEstimate | null> = {};
        let total = 0;
        let counted = 0;
        for (const [clientId, estimate] of results) {
          if (estimate === undefined) continue;
          map[clientId] = estimate;
          if (estimate) {
            total += estimate.total;
            counted += 1;
          }
        }
        setUserCosts(map);
        setGlobalCost(counted > 0 ? total : null);
      } catch (error: unknown) {
        if (!cancelled && !isAbortError(error)) {
          setUserCosts({});
          setGlobalCost(null);
        }
      }
    };

    void loadCosts();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [range, refreshToken]);

  const handleRangeChange = useCallback((next: Range) => {
    setRange(next);
    setPage(1);
  }, []);

  const handleSortBy = useCallback((next: SortBy) => {
    setSortBy(next);
    setPage(1);
  }, []);

  const handleSearchInput = useCallback((next: string) => {
    setSearchInput(next);
    setPage(1);
  }, []);

  const handlePageChange = useCallback((next: number) => {
    setPage(next);
  }, []);

  const handleRefresh = useCallback(() => {
    setRefreshToken((token) => token + 1);
  }, []);

  const toggleExcludeCache = useCallback(() => {
    setExcludeCache((value) => !value);
  }, []);

  const focusSearch = useCallback(() => {
    searchInputRef.current?.focus();
    searchInputRef.current?.select();
  }, []);

  const handleEscape = useCallback(() => {
    setSelectedUser(null);
  }, []);

  useKeyboardShortcuts({
    onFocusSearch: focusSearch,
    onRangeChange: handleRangeChange,
    onCycleTheme: cycleTheme,
    onRefresh: handleRefresh,
    onEscape: handleEscape
  });

  const refreshing = statsLoading || boardLoading;
  const errorMessage = Array.from(new Set([statsError, boardError].filter((message) => message.length > 0))).join('；');
  const daily = globalStats?.daily ?? [];
  const maxTokensReference = toNumber(topItems[0]?.totalTokens);

  const myRankValue = toNumber(myRank?.rank);
  const myTotalUsers = toNumber(myRank?.totalUsers);
  const meHasData = Boolean(myRank) && myRankValue >= 1 && myRankValue <= myTotalUsers;
  const locatePage = myRankValue > 0 ? Math.ceil(myRankValue / PAGE_SIZE) : 1;
  const canLocate = meHasData && sortBy === 'total_tokens' && searchInput.trim().length === 0 && locatePage !== page;

  const podiumSection = (
    <div>
      {statsLoading || topItems.length > 0 ? (
        <div className="mb-2 flex items-baseline justify-between gap-2">
          <div className="flex items-baseline gap-2">
            <h2 className="text-sm font-semibold text-ink">领奖台</h2>
            <span className="text-xs text-muted">按总 Tokens 排名</span>
          </div>
          <span className="hidden text-[11px] text-muted sm:inline">点击卡片或列表行查看历史模型明细</span>
        </div>
      ) : null}
      <Podium
        items={topItems}
        loading={statsLoading}
        preset={preset}
        me={me}
        costs={userCosts}
        onSelectUser={setSelectedUser}
      />
    </div>
  );

  const tableSection = (
    <LeaderboardTable
      board={board}
      loading={boardLoading}
      range={range}
      sortBy={sortBy}
      onSortBy={handleSortBy}
      searchInput={searchInput}
      onSearchInput={handleSearchInput}
      page={page}
      onPageChange={handlePageChange}
      me={me}
      preset={preset}
      density={density}
      onDensityChange={setDensity}
      onSelectUser={setSelectedUser}
      searchInputRef={searchInputRef}
      maxTokensReference={maxTokensReference}
      costs={userCosts}
    />
  );

  const myRankBanner = (
    <MyRankBanner
      me={me}
      myRank={myRank}
      meLoading={meLoading}
      canLocate={canLocate}
      onLocate={() => handlePageChange(locatePage)}
      preset={preset}
    />
  );

  return (
    <div className="relative isolate min-h-screen">
      <AmbientBackground preset={preset} theme={resolved} motionLevel={motionLevel} />

      <TopNav
        activeTab={activeTab}
        onTabChange={setActiveTab}
        modelCount={modelStats.length}
        range={range}
        onRangeChange={handleRangeChange}
        onRefresh={handleRefresh}
        refreshing={refreshing}
        themeMode={mode}
        resolvedTheme={resolved}
        onCycleTheme={cycleTheme}
        onThemeChange={setTheme}
        preset={preset}
        onPresetChange={setPreset}
        density={density}
        onDensityChange={setDensity}
        motionLevel={motionLevel}
        onMotionLevelChange={setMotionLevel}
        chartType={chartType}
        onChartTypeChange={setChartType}
        chartMetric={chartMetric}
        onChartMetricChange={setChartMetric}
        onResetPreferences={resetPreferences}
      />

      <main
        key={`${activeTab}-${preset}`}
        className="panel-enter relative z-10 mx-auto flex max-w-[1240px] flex-col gap-4 px-4 pb-10 pt-4 sm:gap-5 sm:px-6 sm:pt-5"
      >
        {errorMessage.length > 0 ? (
          <ErrorBar message={errorMessage} onRetry={handleRefresh} retrying={refreshing} />
        ) : null}

        {activeTab === 'models' ? (
          <>
            <KpiCards
              stats={globalStats}
              loading={statsLoading}
              preset={preset}
              animateNumbers={motionLevel !== 'off'}
              estimatedCost={globalCost}
            />
            <ModelHistorySection
              items={modelStats}
              totalTokens={modelTotalTokens}
              loading={statsLoading}
              range={range}
              density={density}
            />
            <TrendChart
              daily={daily}
              excludeCache={excludeCache}
              onToggleExclude={toggleExcludeCache}
              theme={resolved}
              preset={preset}
              chartType={chartType}
              onChartTypeChange={setChartType}
              chartMetric={chartMetric}
              onChartMetricChange={setChartMetric}
              loading={statsLoading}
            />
          </>
        ) : preset === 'cyber' ? (
          <>
            {myRankBanner}
            <KpiCards
              stats={globalStats}
              loading={statsLoading}
              preset={preset}
              animateNumbers={motionLevel !== 'off'}
              estimatedCost={globalCost}
            />
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              <div className="lg:col-span-8">
                <TrendChart
                  daily={daily}
                  excludeCache={excludeCache}
                  onToggleExclude={toggleExcludeCache}
                  theme={resolved}
                  preset={preset}
                  chartType={chartType}
                  onChartTypeChange={setChartType}
                  chartMetric={chartMetric}
                  onChartMetricChange={setChartMetric}
                  loading={statsLoading}
                  compact
                />
              </div>
              <div className="lg:col-span-4">
                <ModelSharePanel
                  items={board?.items ?? topItems}
                  modelStats={modelStats}
                  loading={boardLoading && statsLoading}
                  theme={resolved}
                  preset={preset}
                  degraded={modelStatsDegraded}
                  onViewAll={() => setActiveTab('models')}
                />
              </div>
            </div>
            {podiumSection}
            {tableSection}
          </>
        ) : preset === 'snow' ? (
          <>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              <div className="lg:col-span-5">
                <KpiCards
                  stats={globalStats}
                  loading={statsLoading}
                  preset={preset}
                  animateNumbers={motionLevel !== 'off'}
                  estimatedCost={globalCost}
                />
              </div>
              <div className="lg:col-span-7">
                <TrendChart
                  daily={daily}
                  excludeCache={excludeCache}
                  onToggleExclude={toggleExcludeCache}
                  theme={resolved}
                  preset={preset}
                  chartType={chartType}
                  onChartTypeChange={setChartType}
                  chartMetric={chartMetric}
                  onChartMetricChange={setChartMetric}
                  loading={statsLoading}
                  compact
                />
              </div>
            </div>
            {myRankBanner}
            {podiumSection}
            {tableSection}
          </>
        ) : (
          <>
            <KpiCards
              stats={globalStats}
              loading={statsLoading}
              preset={preset}
              animateNumbers={motionLevel !== 'off'}
              estimatedCost={globalCost}
            />
            {myRankBanner}
            <div>
              {podiumSection}
              {tableSection}
            </div>
            <TrendChart
              daily={daily}
              excludeCache={excludeCache}
              onToggleExclude={toggleExcludeCache}
              theme={resolved}
              preset={preset}
              chartType={chartType}
              onChartTypeChange={setChartType}
              chartMetric={chartMetric}
              onChartMetricChange={setChartMetric}
              loading={statsLoading}
            />
          </>
        )}

        <footer className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-muted">
          <span>数据来自 Snow App 客户端上报，按服务端口径聚合，仅含用量数值</span>
          <span className="font-mono tabular-nums">
            {globalStats ? `区间 ${globalStats.firstDate} 至 ${globalStats.lastDate}` : ''}
          </span>
        </footer>
      </main>

      <UserDetailDrawer
        user={selectedUser}
        range={range}
        isMe={Boolean(me) && selectedUser?.clientId === me}
        cost={selectedUser ? (userCosts[selectedUser.clientId] ?? null) : null}
        onClose={() => setSelectedUser(null)}
        theme={resolved}
        preset={preset}
      />
    </div>
  );
}
