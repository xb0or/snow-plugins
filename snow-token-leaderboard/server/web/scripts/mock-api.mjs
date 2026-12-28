import http from 'node:http';

const PORT = Number(process.env.PORT || 18081);
const MAX_BODY = 8 * 1024 * 1024;

let rngState = 2463534242;
function random() {
  rngState ^= rngState << 13;
  rngState >>>= 0;
  rngState ^= rngState >>> 17;
  rngState ^= rngState << 5;
  rngState >>>= 0;
  return rngState / 4294967296;
}

function randomInt(min, max) {
  return Math.floor(random() * (max - min + 1)) + min;
}

function pick(list) {
  return list[Math.floor(random() * list.length)];
}

function pad(value) {
  return String(value).padStart(2, '0');
}

function formatDate(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function addDays(date, delta) {
  const next = new Date(date);
  next.setDate(next.getDate() + delta);
  return next;
}

const NOW = new Date();
const TODAY = new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate());
const DATES = Array.from({ length: 30 }, (_, index) => formatDate(addDays(TODAY, index - 29)));

const MODEL_POOL = [
  'deepseek-v4.1-flash',
  'openrouter/deepseek-r1:free',
  'claude-sonnet-4.5',
  'gpt-5.1-codex',
  'gemini-3-pro',
  'qwen3-max',
  'kimi-k2-thinking',
  'z-ai/glm-5',
  'grok-4-fast'
];

const USER_NAMES = [
  '林深',
  '陈墨白',
  '苏晚',
  '周野',
  '沈知夏',
  '顾行舟',
  '江照',
  '许星河',
  '宋清和',
  '叶疏桐',
  '温以宁',
  '韩令仪',
  '白露',
  '程野',
  '谢无咎'
];

const USERS = USER_NAMES.map((displayName, index) => ({
  clientId: `seed-user-${String(index + 1).padStart(2, '0')}`,
  displayName,
  dailyBase: (4.2e8 / Math.pow(index + 1, 1.25)) * (0.7 + random() * 0.6),
  lastReportedAt: `${DATES[DATES.length - 1]}T${pad(8 + (index % 12))}:${pad((index * 7) % 60)}:00+08:00`
}));

const ROWS = [];
for (const user of USERS) {
  for (let dateIndex = 0; dateIndex < DATES.length; dateIndex += 1) {
    const weekday = addDays(TODAY, dateIndex - 29).getDay();
    const weekendFactor = weekday === 0 || weekday === 6 ? 0.55 : 1;
    const dayTotal = Math.round(user.dailyBase * weekendFactor * (0.55 + random() * 0.9));
    if (dayTotal <= 0) continue;
    const modelCount = randomInt(1, 3);
    const models = [];
    for (let index = 0; index < modelCount; index += 1) {
      const modelName = pick(MODEL_POOL);
      if (!models.includes(modelName)) models.push(modelName);
    }
    const weights = models.map(() => 0.2 + random());
    const weightSum = weights.reduce((sum, weight) => sum + weight, 0);
    models.forEach((modelName, index) => {
      const totalTokens = Math.max(1, Math.round((dayTotal * weights[index]) / weightSum));
      const cacheReadTokens = Math.round(totalTokens * (0.45 + random() * 0.45));
      const outputTokens = Math.round(totalTokens * (0.02 + random() * 0.08));
      const cacheWriteTokens = Math.round(totalTokens * (0.002 + random() * 0.01));
      const inputTokens = Math.max(0, totalTokens - cacheReadTokens - outputTokens - cacheWriteTokens);
      const requests = Math.max(1, Math.round(totalTokens / (18000 + random() * 62000)));
      const errors = random() < 0.08 ? randomInt(1, 2) : 0;
      ROWS.push({
        clientId: user.clientId,
        date: DATES[dateIndex],
        modelName,
        totalTokens,
        inputTokens,
        cacheReadTokens,
        cacheWriteTokens,
        outputTokens,
        requests,
        errors
      });
    });
  }
}

function emptyTotals() {
  return {
    totalTokens: 0,
    inputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: 0,
    requests: 0,
    errors: 0
  };
}

function addRow(target, row) {
  target.totalTokens += row.totalTokens;
  target.inputTokens += row.inputTokens;
  target.cacheReadTokens += row.cacheReadTokens;
  target.cacheWriteTokens += row.cacheWriteTokens;
  target.outputTokens += row.outputTokens;
  target.requests += row.requests;
  target.errors += row.errors;
}

function rangeDayCount(range) {
  if (range === 'today') return 1;
  if (range === '7d') return 7;
  if (range === '30d') return 30;
  if (range === 'all') return DATES.length;
  return 0;
}

function rangeDates(range) {
  if (range === 'yesterday') {
    return DATES.length >= 2 ? [DATES[DATES.length - 2]] : [];
  }
  const days = rangeDayCount(range);
  if (days <= 0) return null;
  return DATES.slice(DATES.length - days);
}

function aggregate(range) {
  const dates = rangeDates(range);
  if (!dates) return null;
  const dateSet = new Set(dates);
  const totals = emptyTotals();
  const byUser = new Map();
  const byModel = new Map();
  const byDay = new Map(dates.map((date) => [date, emptyTotals()]));
  const modelUsers = new Map();
  const userModels = new Map();

  for (const row of ROWS) {
    if (!dateSet.has(row.date)) continue;
    addRow(totals, row);
    if (!byUser.has(row.clientId)) {
      byUser.set(row.clientId, emptyTotals());
      userModels.set(row.clientId, new Map());
    }
    addRow(byUser.get(row.clientId), row);
    if (!byModel.has(row.modelName)) {
      byModel.set(row.modelName, emptyTotals());
      modelUsers.set(row.modelName, new Set());
    }
    addRow(byModel.get(row.modelName), row);
    modelUsers.get(row.modelName).add(row.clientId);
    addRow(byDay.get(row.date), row);
    const modelsForUser = userModels.get(row.clientId);
    modelsForUser.set(row.modelName, (modelsForUser.get(row.modelName) ?? 0) + row.totalTokens);
  }

  return { dates, totals, byUser, byModel, byDay, modelUsers, userModels };
}

function computeGlobal(range) {
  const data = aggregate(range);
  if (!data) return null;
  const { dates, totals, byUser, byDay } = data;
  const inputTotal = totals.inputTokens + totals.cacheReadTokens + totals.cacheWriteTokens;
  const participants = [...byUser.values()].filter((value) => value.totalTokens > 0).length;
  return {
    range,
    days: dates.length,
    firstDate: dates[0],
    lastDate: dates[dates.length - 1],
    totalTokens: totals.totalTokens,
    avgDailyTokens: Math.round(totals.totalTokens / dates.length),
    uncachedInputTokens: totals.inputTokens,
    cacheReadTokens: totals.cacheReadTokens,
    cacheWriteTokens: totals.cacheWriteTokens,
    inputTokens: inputTotal,
    outputTokens: totals.outputTokens,
    avgDailyOutputTokens: Math.round(totals.outputTokens / dates.length),
    cacheHitRate: inputTotal > 0 ? totals.cacheReadTokens / inputTotal : 0,
    requests: totals.requests,
    errors: totals.errors,
    successRate: totals.requests > 0 ? (totals.requests - totals.errors) / totals.requests : 1,
    users: participants,
    daily: dates.map((date) => {
      const point = byDay.get(date);
      return {
        date,
        uncachedInputTokens: point.inputTokens,
        cacheReadTokens: point.cacheReadTokens,
        cacheWriteTokens: point.cacheWriteTokens,
        outputTokens: point.outputTokens,
        totalTokens: point.totalTokens,
        requests: point.requests,
        errors: point.errors
      };
    })
  };
}

function computeModels(range) {
  const data = aggregate(range);
  if (!data) return null;
  const { dates, totals, byModel, modelUsers } = data;
  const dateSet = new Set(dates);
  const modelDates = new Map();
  for (const row of ROWS) {
    if (!dateSet.has(row.date)) continue;
    if (!modelDates.has(row.modelName)) modelDates.set(row.modelName, new Set());
    modelDates.get(row.modelName).add(row.date);
  }
  const items = [...byModel.entries()]
    .map(([modelName, value]) => {
      const inputTotal = value.inputTokens + value.cacheReadTokens + value.cacheWriteTokens;
      const activeDates = [...(modelDates.get(modelName) ?? [])].sort();
      return {
        modelName,
        totalTokens: value.totalTokens,
        inputTokens: value.inputTokens,
        cacheReadTokens: value.cacheReadTokens,
        cacheWriteTokens: value.cacheWriteTokens,
        outputTokens: value.outputTokens,
        cacheHitRate: inputTotal > 0 ? value.cacheReadTokens / inputTotal : 0,
        requests: value.requests,
        errors: value.errors,
        users: modelUsers.get(modelName)?.size ?? 0,
        avgTokensPerRequest: value.requests > 0 ? value.totalTokens / value.requests : 0,
        share: totals.totalTokens > 0 ? value.totalTokens / totals.totalTokens : 0,
        firstDate: activeDates[0] ?? '',
        lastDate: activeDates[activeDates.length - 1] ?? '',
        activeDays: activeDates.length
      };
    })
    .sort((left, right) => right.totalTokens - left.totalTokens)
    .slice(0, 200);
  return { range, totalTokens: totals.totalTokens, items };
}

function computeUserModels(clientId, range) {
  const dates = rangeDates(range);
  if (!dates) return null;
  const dateSet = new Set(dates);
  const byModel = new Map();
  const modelDates = new Map();
  let grandTotal = 0;

  for (const row of ROWS) {
    if (row.clientId !== clientId || !dateSet.has(row.date)) continue;
    grandTotal += row.totalTokens;
    if (!byModel.has(row.modelName)) {
      byModel.set(row.modelName, emptyTotals());
      modelDates.set(row.modelName, new Set());
    }
    addRow(byModel.get(row.modelName), row);
    modelDates.get(row.modelName).add(row.date);
  }

  const items = [...byModel.entries()]
    .map(([modelName, value]) => {
      const inputTotal = value.inputTokens + value.cacheReadTokens + value.cacheWriteTokens;
      const activeDates = [...(modelDates.get(modelName) ?? [])].sort();
      return {
        modelName,
        totalTokens: value.totalTokens,
        inputTokens: value.inputTokens,
        cacheReadTokens: value.cacheReadTokens,
        cacheWriteTokens: value.cacheWriteTokens,
        outputTokens: value.outputTokens,
        cacheHitRate: inputTotal > 0 ? value.cacheReadTokens / inputTotal : 0,
        requests: value.requests,
        errors: value.errors,
        users: 1,
        avgTokensPerRequest: value.requests > 0 ? value.totalTokens / value.requests : 0,
        share: grandTotal > 0 ? value.totalTokens / grandTotal : 0,
        firstDate: activeDates[0] ?? '',
        lastDate: activeDates[activeDates.length - 1] ?? '',
        activeDays: activeDates.length
      };
    })
    .sort((left, right) => right.totalTokens - left.totalTokens);

  return { clientId, range, totalTokens: grandTotal, items };
}

function compareNames(left, right) {
  return left.displayName.localeCompare(right.displayName, 'zh-CN') || left.clientId.localeCompare(right.clientId);
}

function computeRankedUsers(range) {
  const data = aggregate(range);
  if (!data) return null;
  const { totals, byUser, userModels } = data;
  const ranked = [...byUser.entries()]
    .filter(([, value]) => value.totalTokens > 0)
    .map(([clientId, value]) => {
      const user = USERS.find((candidate) => candidate.clientId === clientId);
      const inputTotal = value.inputTokens + value.cacheReadTokens + value.cacheWriteTokens;
      const modelsForUser = userModels.get(clientId) ?? new Map();
      let topModel = '';
      let topTokens = -1;
      for (const [modelName, tokens] of modelsForUser.entries()) {
        if (tokens > topTokens) {
          topTokens = tokens;
          topModel = modelName;
        }
      }
      return {
        clientId,
        displayName: user?.displayName ?? '未命名用户',
        totalTokens: value.totalTokens,
        inputTokens: value.inputTokens,
        cacheReadTokens: value.cacheReadTokens,
        cacheWriteTokens: value.cacheWriteTokens,
        outputTokens: value.outputTokens,
        cacheHitRate: inputTotal > 0 ? value.cacheReadTokens / inputTotal : 0,
        requests: value.requests,
        errors: value.errors,
        topModel,
        lastReportedAt: user?.lastReportedAt ?? '',
        hourly: Array.from({ length: 24 }, (_, index) => {
          const wave = 0.15 + (((index * 7 + clientId.length) % 9) / 10);
          return Math.round((value.totalTokens / 24) * wave);
        })
      };
    })
    .sort((left, right) => right.totalTokens - left.totalTokens || compareNames(left, right));

  const totalUsers = ranked.length;
  const grandTotal = totals.totalTokens;
  return { ranked, totalUsers, grandTotal };
}

function buildLeaderboard(range, sortBy, search, page, pageSize) {
  const result = computeRankedUsers(range);
  if (!result) return null;
  const { ranked, totalUsers, grandTotal } = result;
  const withRank = ranked.map((item, index) => ({ ...item, rank: index + 1 }));
  const keyword = search.trim().toLowerCase();
  const filtered = keyword.length > 0
    ? withRank.filter((item) => item.displayName.toLowerCase().includes(keyword))
    : withRank;

  const sorted = [...filtered];
  sorted.sort((left, right) => {
    if (sortBy === 'output_tokens') {
      return right.outputTokens - left.outputTokens || compareNames(left, right);
    }
    if (sortBy === 'requests') {
      return right.requests - left.requests || compareNames(left, right);
    }
    if (sortBy === 'cache_hit_rate') {
      return right.cacheHitRate - left.cacheHitRate || right.totalTokens - left.totalTokens || compareNames(left, right);
    }
    return right.totalTokens - left.totalTokens || compareNames(left, right);
  });

  const total = sorted.length;
  const maxPage = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(Math.max(1, page), maxPage);
  const start = (safePage - 1) * pageSize;
  return {
    range,
    sortBy,
    page: safePage,
    pageSize,
    total,
    totalUsers,
    grandTotal,
    items: sorted.slice(start, start + pageSize)
  };
}

function buildRank(clientId, range) {
  const result = computeRankedUsers(range);
  if (!result) return null;
  const { ranked, totalUsers } = result;
  const leaderboardUrl = `http://localhost:${PORT}/?me=${clientId}`;
  const updatedAt = new Date().toISOString();
  const index = ranked.findIndex((item) => item.clientId === clientId);
  if (index < 0) {
    return {
      rank: totalUsers + 1,
      totalUsers,
      myTokens: 0,
      range,
      prevUser: null,
      nextUser: null,
      leaderboardUrl,
      updatedAt
    };
  }
  const mine = ranked[index];
  const previous = index > 0 ? ranked[index - 1] : null;
  const next = index + 1 < ranked.length ? ranked[index + 1] : null;
  return {
    rank: index + 1,
    totalUsers,
    myTokens: mine.totalTokens,
    range,
    prevUser: previous
      ? { displayName: previous.displayName, tokens: previous.totalTokens, gapTokens: previous.totalTokens - mine.totalTokens }
      : null,
    nextUser: next
      ? { displayName: next.displayName, tokens: next.totalTokens, leadTokens: mine.totalTokens - next.totalTokens }
      : null,
    leaderboardUrl,
    updatedAt
  };
}

function sendJson(response, status, payload) {
  const body = JSON.stringify(payload);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'X-Content-Type-Options': 'nosniff'
  });
  response.end(body);
}

function sendError(response, status, code, message) {
  sendJson(response, status, { error: code, message });
}

function parsePositiveInt(value, fallback) {
  const parsed = Number.parseInt(value ?? '', 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return parsed;
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error('body too large'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    request.on('error', reject);
  });
}

const SORT_KEYS = new Set(['total_tokens', 'output_tokens', 'requests', 'cache_hit_rate']);

const server = http.createServer(async (request, response) => {
  if (!request.url) {
    sendError(response, 400, 'bad_request', '缺少请求 URL');
    return;
  }
  if (request.method === 'OPTIONS') {
    response.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    });
    response.end();
    return;
  }

  const url = new URL(request.url, `http://localhost:${PORT}`);
  const path = url.pathname;
  const range = url.searchParams.get('range') ?? '7d';

  if (path === '/api/v1/health' && request.method === 'GET') {
    sendJson(response, 200, { ok: true, time: new Date().toISOString() });
    return;
  }

  if (path === '/api/v1/stats/global' && request.method === 'GET') {
    if (rangeDayCount(range) === 0) {
      sendError(response, 400, 'invalid_range', 'range 必须是 today、7d、30d 或 all');
      return;
    }
    const payload = computeGlobal(range);
    if (!payload) {
      sendError(response, 400, 'invalid_range', 'range 必须是 today、7d、30d 或 all');
      return;
    }
    sendJson(response, 200, payload);
    return;
  }

  if (path === '/api/v1/stats/models' && request.method === 'GET') {
    if (rangeDayCount(range) === 0) {
      sendError(response, 400, 'invalid_range', 'range 必须是 today、7d、30d 或 all');
      return;
    }
    const payload = computeModels(range);
    if (!payload) {
      sendError(response, 400, 'invalid_range', 'range 必须是 today、7d、30d 或 all');
      return;
    }
    sendJson(response, 200, payload);
    return;
  }

  const userModelsMatch = path.match(/^\/api\/v1\/users\/([^/]+)\/models$/);
  if (userModelsMatch && request.method === 'GET') {
    if (rangeDayCount(range) === 0) {
      sendError(response, 400, 'invalid_range', 'range 必须是 today、7d、30d 或 all');
      return;
    }
    const clientId = decodeURIComponent(userModelsMatch[1]).trim();
    if (!clientId) {
      sendError(response, 400, 'missing_client_id', '缺少 clientId');
      return;
    }
    const payload = computeUserModels(clientId, range);
    if (!payload) {
      sendError(response, 400, 'invalid_range', 'range 必须是 today、7d、30d 或 all');
      return;
    }
    sendJson(response, 200, payload);
    return;
  }

  if (path === '/api/v1/leaderboard' && request.method === 'GET') {
    if (rangeDayCount(range) === 0) {
      sendError(response, 400, 'invalid_range', 'range 必须是 today、7d、30d 或 all');
      return;
    }
    const sortBy = url.searchParams.get('sortBy') ?? 'total_tokens';
    if (!SORT_KEYS.has(sortBy)) {
      sendError(response, 400, 'invalid_sort', 'sortBy 不受支持');
      return;
    }
    const search = (url.searchParams.get('search') ?? '').slice(0, 64);
    const page = parsePositiveInt(url.searchParams.get('page'), 1);
    const pageSize = Math.min(200, parsePositiveInt(url.searchParams.get('pageSize'), 50));
    const payload = buildLeaderboard(range, sortBy, search, page, pageSize);
    if (!payload) {
      sendError(response, 400, 'invalid_range', 'range 必须是 today、7d、30d 或 all');
      return;
    }
    delete payload.grandTotal;
    sendJson(response, 200, payload);
    return;
  }

  if (path === '/api/v1/usage/rank' && request.method === 'GET') {
    if (rangeDayCount(range) === 0) {
      sendError(response, 400, 'invalid_range', 'range 必须是 today、7d、30d 或 all');
      return;
    }
    const clientId = (url.searchParams.get('clientId') ?? '').trim();
    if (clientId.length === 0) {
      sendError(response, 400, 'missing_client_id', '缺少 clientId');
      return;
    }
    const payload = buildRank(clientId, range);
    if (!payload) {
      sendError(response, 400, 'invalid_range', 'range 必须是 today、7d、30d 或 all');
      return;
    }
    sendJson(response, 200, payload);
    return;
  }

  if (path === '/api/v1/usage/report' && request.method === 'POST') {
    try {
      const raw = await readBody(request);
      const body = JSON.parse(raw);
      if (typeof body?.clientId !== 'string' || body.clientId.length < 8 || !Array.isArray(body.records)) {
        sendError(response, 400, 'invalid_payload', 'clientId 或 records 不合法');
        return;
      }
      const rank = buildRank(body.clientId, typeof body.range === 'string' ? body.range : '7d');
      if (!rank) {
        sendError(response, 400, 'invalid_range', 'range 必须是 today、7d、30d 或 all');
        return;
      }
      sendJson(response, 200, rank);
    } catch (error) {
      sendError(response, 400, 'invalid_payload', error instanceof Error ? error.message : '请求体不合法');
    }
    return;
  }

  sendError(response, 404, 'not_found', '接口不存在');
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`mock api listening on http://127.0.0.1:${PORT} users=${USERS.length} rows=${ROWS.length} days=${DATES.length}`);
});
