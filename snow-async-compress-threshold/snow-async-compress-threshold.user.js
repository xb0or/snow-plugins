// ==UserScript==
// @name         异步压缩阈值可调
// @name:en      Async Compress Threshold
// @name:zh-TW   非同步壓縮閾值可調
// @namespace    kedou
// @version      1.1.3
// @description  让每个 API 档案单独配置「异步压缩」开关的最高阈值（30%–100%），保存在档案配置中，导出/导入一并保留；开关的出现与启用逻辑沿用宿主实现。
// @description:en  Per-profile configurable upper threshold (30%–100%) for the Async compress switch, stored in the profile config and preserved across export/import.
// @author       kedou
// @license      MIT
// @icon         lucide:SlidersHorizontal
// @snow-target  client
// @snow-scope   global
// @snow-privacy apiKeys
// @run-at       document-idle
// @grant        GM_addStyle
// ==/UserScript==

(function () {
  "use strict";

  var CAP_KEY = "asyncCompressMaxThresholdPercent";
  var MIN_CAP = 30;
  var MAX_CAP = 100;
  var DEFAULT_CAP = 50;
  var DEFAULT_THRESHOLD_PERCENT = 80;
  var TAG = "[async-compress-threshold]";

  var LOCALES = {
    "zh-CN": {
      asyncLabel: "异步压缩",
      asyncHint: "压缩在后台进行，AI 不等待继续工作；压缩完成后，请求体从压缩节点处切换为压缩后的上下文。",
      limitLabel: "异步压缩阈值上限",
      limitHint: "当前 API 档案专用的异步压缩阈值上限：自动压缩阈值不超过它时才显示并可启用「异步压缩」。保存在档案配置中，导出/导入时一并保留。默认 50%。",
      on: "启用",
      off: "未启用"
    },
    "zh-TW": {
      asyncLabel: "非同步壓縮",
      asyncHint: "壓縮在背景進行，AI 不等待繼續工作；壓縮完成後，請求內容從壓縮節點處切換為壓縮後的上下文。",
      limitLabel: "非同步壓縮閾值上限",
      limitHint: "目前 API 檔案專用的非同步壓縮閾值上限：自動壓縮閾值不超過它時才顯示並可啟用「非同步壓縮」。儲存在檔案設定中，匯出/匯入時一併保留。預設 50%。",
      on: "啟用",
      off: "未啟用"
    },
    en: {
      asyncLabel: "Async compress",
      asyncHint: "Compaction runs in the background while the AI keeps working; once it finishes, the request switches to the compacted context from the compaction point.",
      limitLabel: "Async compress threshold cap",
      limitHint: "Threshold cap for this API profile: the Async compress switch is shown and can be enabled while the Auto compress threshold is at or below this percentage. Stored in the profile config so it survives export/import. Default: 50%.",
      on: "Enabled",
      off: "Not enabled"
    }
  };

  var IMPORT_NOTICE_RE = /^(已导入|已匯入|Imported)/;

  var ASYNC_LABELS = ["异步压缩", "非同步壓縮", "Async compress"];
  var AUTO_LABELS = ["自动压缩阈值", "自動壓縮閾值", "Auto compress threshold"];
  var PROFILE_LABELS = ["配置名称", "配置名稱", "Profile name"];

  function resolveLocale() {
    var tag = "";
    try {
      tag = String((snow.context && snow.context.locale) || "");
    } catch (e) {
      tag = "";
    }
    if (LOCALES[tag]) return LOCALES[tag];
    if (/^zh/i.test(tag)) return /tw|hk|hant/i.test(tag) ? LOCALES["zh-TW"] : LOCALES["zh-CN"];
    if (tag) return LOCALES.en;
    return LOCALES["zh-CN"];
  }

  var L = resolveLocale();

  function includesLabel(list, text) {
    for (var i = 0; i < list.length; i += 1) {
      if (list[i] === text) return true;
    }
    return false;
  }

  function clampCap(value) {
    var n = Number(value);
    if (!isFinite(n)) return DEFAULT_CAP;
    n = Math.round(n);
    if (n < MIN_CAP) return MIN_CAP;
    if (n > MAX_CAP) return MAX_CAP;
    return n;
  }

  function parseIntegerOrNull(value) {
    if (typeof value === "number") return Number.isInteger(value) ? value : null;
    var text = value == null ? "" : String(value);
    if (!text) return null;
    var parsed = parseInt(text, 10);
    return isNaN(parsed) ? null : parsed;
  }

  function normalizeThresholdPercent(value) {
    var parsed = parseIntegerOrNull(value);
    if (parsed == null) parsed = DEFAULT_THRESHOLD_PERCENT;
    if (parsed < MIN_CAP) return MIN_CAP;
    if (parsed > MAX_CAP) return MAX_CAP;
    return parsed;
  }

  function calculateDisplayThresholdPercent(maxContextTokens, thresholdTokens) {
    var tokens = parseIntegerOrNull(thresholdTokens);
    if (tokens == null || tokens <= 0) return DEFAULT_THRESHOLD_PERCENT;
    if (tokens <= MAX_CAP) return normalizeThresholdPercent(tokens);
    var context = parseIntegerOrNull(maxContextTokens);
    if (context == null || context <= 0) return DEFAULT_THRESHOLD_PERCENT;
    return normalizeThresholdPercent(Math.round((tokens / context) * 100));
  }

  function cloneObject(value) {
    var out = {};
    if (!value || typeof value !== "object") return out;
    for (var key in value) {
      if (Object.prototype.hasOwnProperty.call(value, key)) out[key] = value[key];
    }
    return out;
  }

  function readSnowcfg(parsed) {
    return parsed && parsed.snowcfg && typeof parsed.snowcfg === "object" && !Array.isArray(parsed.snowcfg)
      ? parsed.snowcfg
      : {};
  }

  function readCapFromSnowcfg(snowcfg) {
    if (!snowcfg) return DEFAULT_CAP;
    var raw = snowcfg[CAP_KEY];
    if (raw === undefined || raw === null || raw === "") return DEFAULT_CAP;
    return clampCap(raw);
  }

  function log() {
    try {
      var args = Array.prototype.slice.call(arguments);
      args.unshift(TAG);
      if (typeof snow !== "undefined" && snow && typeof snow.log === "function") {
        snow.log.apply(null, args);
      } else {
        console.log.apply(console, args);
      }
    } catch (e) {}
  }

  function delay(ms) {
    return new Promise(function (resolve) {
      setTimeout(resolve, ms);
    });
  }

  function isTransientError(error) {
    var text = "";
    if (error && typeof error === "object") {
      text = String(error.message || error.error || "") + " " + String(error);
    } else {
      text = String(error || "");
    }
    return /database is locked|SQLITE_BUSY|locked|busy|timeout/i.test(text);
  }

  function runWriteWithRetry(action, params, attempt) {
    attempt = attempt || 0;
    var pending;
    try {
      pending = Promise.resolve(snow.write.run(action, params));
    } catch (error) {
      pending = Promise.reject(error);
    }
    return pending.then(
      function (result) {
        if (result && result.ok) return result;
        if (attempt < 2 && isTransientError(result)) {
          return delay(350 * (attempt + 1)).then(function () {
            return runWriteWithRetry(action, params, attempt + 1);
          });
        }
        return result;
      },
      function (error) {
        if (attempt < 2 && isTransientError(error)) {
          return delay(350 * (attempt + 1)).then(function () {
            return runWriteWithRetry(action, params, attempt + 1);
          });
        }
        throw error;
      }
    );
  }

  function readApiProfiles(attempt) {
    attempt = attempt || 0;
    var pending;
    try {
      pending = Promise.resolve(snow.metadata.get(["apiProfiles"], {}));
    } catch (error) {
      pending = Promise.reject(error);
    }
    return pending.then(
      function (res) {
        var list = res && res.domains && res.domains.apiProfiles;
        if (!Array.isArray(list)) throw new Error("apiProfiles unavailable");
        return list;
      },
      function (error) {
        if (attempt < 2 && isTransientError(error)) {
          return delay(350 * (attempt + 1)).then(function () {
            return readApiProfiles(attempt + 1);
          });
        }
        throw error;
      }
    );
  }

  var CSS = [
    ".sac-tip{display:inline-flex;align-items:center;}",
    ".sac-tip:focus{outline:none;}",
    ".sac-tip:focus-visible{outline:2px solid var(--accent-blue,#3b82f6);outline-offset:2px;border-radius:50%;}",
    ".sac-tip-bubble{position:fixed;top:0;left:0;width:max-content;max-width:260px;padding:7px 9px;",
    "border-radius:var(--radius-md,8px);border:1px solid var(--border-color,rgba(127,127,127,.32));",
    "background:var(--bg-primary,#fff);color:var(--text-primary,inherit);",
    "box-shadow:var(--shadow-md,0 8px 24px rgba(0,0,0,.18));font-size:11.5px;font-weight:500;line-height:1.55;",
    "text-align:left;white-space:normal;opacity:0;visibility:hidden;pointer-events:none;",
    "transition:opacity .12s ease,visibility .12s ease;z-index:10000;}",
    ".sac-tip-bubble.is-open{opacity:1;visibility:visible;}"
  ].join("");

  GM_addStyle(CSS);

  var tipEl = null;

  function ensureTipEl() {
    if (tipEl && tipEl.isConnected) return tipEl;
    tipEl = document.createElement("div");
    tipEl.className = "sac-tip-bubble";
    tipEl.setAttribute("role", "tooltip");
    tipEl.setAttribute("data-sac", "tip");
    document.body.appendChild(tipEl);
    return tipEl;
  }

  function showTip(anchor) {
    var text = anchor.getAttribute("data-sac-tip") || "";
    if (!text) return;
    var el = ensureTipEl();
    el.textContent = text;
    el.classList.add("is-open");
    el.style.visibility = "hidden";
    var rect = anchor.getBoundingClientRect();
    var width = el.offsetWidth;
    var height = el.offsetHeight;
    var left = rect.left + rect.width / 2 - width / 2;
    var maxLeft = Math.max(8, window.innerWidth - width - 8);
    if (left < 8) left = 8;
    if (left > maxLeft) left = maxLeft;
    var top = rect.top - height - 8;
    if (top < 8) top = rect.bottom + 8;
    el.style.left = Math.round(left) + "px";
    el.style.top = Math.round(top) + "px";
    el.style.visibility = "visible";
  }

  function hideTip() {
    if (tipEl) tipEl.classList.remove("is-open");
  }

  function questionSvg() {
    var ns = "http://www.w3.org/2000/svg";
    var svg = document.createElementNS(ns, "svg");
    svg.setAttribute("xmlns", ns);
    svg.setAttribute("width", "12");
    svg.setAttribute("height", "12");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("class", "lucide lucide-circle-question-mark api-settings-hint-icon");
    svg.setAttribute("aria-hidden", "true");
    var circle = document.createElementNS(ns, "circle");
    circle.setAttribute("cx", "12");
    circle.setAttribute("cy", "12");
    circle.setAttribute("r", "10");
    svg.appendChild(circle);
    var path1 = document.createElementNS(ns, "path");
    path1.setAttribute("d", "M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3");
    svg.appendChild(path1);
    var path2 = document.createElementNS(ns, "path");
    path2.setAttribute("d", "M12 17h.01");
    svg.appendChild(path2);
    return svg;
  }

  function makeTip(text) {
    var anchor = document.createElement("span");
    anchor.className = "api-settings-hint-anchor sac-tip";
    anchor.tabIndex = 0;
    anchor.setAttribute("data-sac-tip", text);
    anchor.setAttribute("aria-label", text);
    anchor.addEventListener("click", function (event) {
      event.preventDefault();
      event.stopPropagation();
    });
    anchor.addEventListener("mouseenter", function () {
      showTip(anchor);
    });
    anchor.addEventListener("mouseleave", hideTip);
    anchor.addEventListener("focus", function () {
      showTip(anchor);
    });
    anchor.addEventListener("blur", hideTip);
    anchor.appendChild(questionSvg());
    return anchor;
  }

  function makeFieldLabel(text, tip) {
    var label = document.createElement("span");
    label.className = "api-settings-field-label";
    var textNode = document.createElement("span");
    textNode.className = "api-settings-field-label-text";
    textNode.textContent = text;
    label.appendChild(textNode);
    if (tip) label.appendChild(makeTip(tip));
    return label;
  }

  function rangeProgress(value) {
    return ((clampCap(value) - MIN_CAP) / (MAX_CAP - MIN_CAP)) * 100 + "%";
  }

  var domIdCounter = 0;

  function buildLimitRow(st) {
    var row = document.createElement("div");
    row.className = "api-settings-field sac-limit-field";
    row.setAttribute("data-sac", "limit-row");

    var slider = document.createElement("div");
    slider.className = "range-slider";

    var head = document.createElement("div");
    head.className = "range-slider-head";

    var inputId = "sac-limit-" + (++domIdCounter);
    var label = document.createElement("label");
    label.className = "range-slider-label";
    label.htmlFor = inputId;
    label.appendChild(makeFieldLabel(L.limitLabel, L.limitHint));
    head.appendChild(label);

    buildAsyncRow(st);
    head.appendChild(st.asyncToggleWrap);

    var valueText = document.createElement("span");
    valueText.className = "range-slider-value";
    valueText.textContent = st.capPercent + "%";
    head.appendChild(valueText);

    slider.appendChild(head);

    var input = document.createElement("input");
    input.id = inputId;
    input.className = "range-slider-input";
    input.type = "range";
    input.min = String(MIN_CAP);
    input.max = String(MAX_CAP);
    input.step = "1";
    input.value = String(st.capPercent);
    input.setAttribute("aria-label", L.limitLabel);
    input.style.setProperty("--range-progress", rangeProgress(st.capPercent));
    input.addEventListener("input", function () {
      var next = clampCap(input.value);
      st.capTouched = true;
      if (next !== st.capPercent) {
        st.capPercent = next;
      }
      updateRowProgress(st);
      syncAsyncVisibility(st);
      scheduleScan();
    });

    slider.appendChild(input);
    row.appendChild(slider);

    st.limitRow = row;
    st.limitInput = input;
    st.limitValue = valueText;
  }

  function buildAsyncRow(st) {
    var toggle = document.createElement("label");
    toggle.className = "toggle-switch sac-async-toggle";
    toggle.setAttribute("data-sac", "async-toggle");

    var input = document.createElement("input");
    input.type = "checkbox";
    input.hidden = true;
    input.checked = !!st.asyncOn;
    input.setAttribute("aria-label", L.asyncLabel);

    var slider = document.createElement("span");
    slider.className = "toggle-slider";

    var status = document.createElement("span");
    status.textContent = st.asyncOn ? L.on : L.off;

    input.addEventListener("change", function () {
      st.asyncOn = !!input.checked;
      st.userTouched = true;
      var text = st.asyncOn ? L.on : L.off;
      if (status.textContent !== text) status.textContent = text;
      scheduleScan();
    });

    toggle.appendChild(input);
    toggle.appendChild(slider);
    toggle.appendChild(status);

    st.asyncToggleWrap = toggle;
    st.asyncInput = input;
    st.asyncStatus = status;
  }

  function updateRowProgress(st) {
    if (!st.limitInput) return;
    var progress = rangeProgress(st.capPercent);
    if (st.limitInput.style.getPropertyValue("--range-progress") !== progress) {
      st.limitInput.style.setProperty("--range-progress", progress);
    }
    var text = st.capPercent + "%";
    if (st.limitValue.textContent !== text) st.limitValue.textContent = text;
    if (st.limitInput.value !== String(st.capPercent)) st.limitInput.value = String(st.capPercent);
  }

  function updateAsyncRow(st, show, saving, autoOn) {
    if (!st.asyncToggleWrap) return;
    var visibility = show ? "" : "hidden";
    if (st.asyncToggleWrap.style.visibility !== visibility) st.asyncToggleWrap.style.visibility = visibility;
    if (st.asyncInput.checked !== !!st.asyncOn) st.asyncInput.checked = !!st.asyncOn;
    var disabled = !!saving || !autoOn || (st.loading && !st.loaded);
    if (st.asyncInput.disabled !== disabled) st.asyncInput.disabled = disabled;
    var text = st.asyncOn ? L.on : L.off;
    if (st.asyncStatus.textContent !== text) st.asyncStatus.textContent = text;
  }

  function updateLimitRow(st, saving) {
    if (!st.limitRow) return;
    var disabled = !!saving || (st.loading && !st.loaded);
    if (st.limitInput.disabled !== disabled) st.limitInput.disabled = disabled;
    updateRowProgress(st);
  }

  function syncAsyncVisibility(st) {
    if (!st.modal || !st.modal.isConnected) return;
    var autoField = findAutoField(st.modal);
    if (!autoField) return;
    var thresholdInput = autoField.querySelector("input.range-slider-input");
    var threshold = thresholdInput ? parseInt(thresholdInput.value, 10) : NaN;
    if (!isFinite(threshold)) threshold = MIN_CAP;
    var autoToggle = autoField.querySelector('.range-slider-head > label.toggle-switch input[type="checkbox"]');
    var autoOn = autoToggle ? !!autoToggle.checked : true;
    var saving = !!st.modal.querySelector(".app-modal-footer .api-settings-form-btn.primary .spin");
    updateAsyncRow(st, threshold <= st.capPercent, saving, autoOn);
  }

  var states = new Map();

  function ensureState(modal) {
    var st = states.get(modal);
    if (st) return st;
    st = {
      modal: modal,
      profileName: "",
      metaRequested: false,
      loading: true,
      loaded: false,
      userTouched: false,
      capTouched: false,
      asyncOn: false,
      capPercent: DEFAULT_CAP,
      loadPromise: null,
      pendingSave: null,
      hostHidden: [],
      asyncToggleWrap: null,
      asyncInput: null,
      asyncStatus: null,
      limitRow: null,
      limitInput: null,
      limitValue: null
    };
    states.set(modal, st);
    return st;
  }

  function readProfileConfigState(record) {
    var parsed = parseObject(record && record.configJson);
    var snowcfg = readSnowcfg(parsed);
    return {
      asyncOn: snowcfg.asyncCompress === true,
      capPercent: readCapFromSnowcfg(snowcfg)
    };
  }

  function fetchProfileConfigState(profileName) {
    if (!profileName) return Promise.resolve(null);
    return readApiProfiles()
      .then(function (list) {
        for (var i = 0; i < list.length; i += 1) {
          if (list[i] && list[i].profileName === profileName) {
            return readProfileConfigState(list[i]);
          }
        }
        return { asyncOn: false, capPercent: DEFAULT_CAP };
      })
      .catch(function () {
        return null;
      });
  }

  function startMetaLoad(st, profileName) {
    st.metaRequested = true;
    st.profileName = profileName;
    st.loading = true;
    st.loadPromise = fetchProfileConfigState(profileName).then(function (saved) {
      if (states.get(st.modal) !== st) return saved;
      st.loading = false;
      st.loaded = true;
      if (saved) {
        if (!st.userTouched) st.asyncOn = saved.asyncOn === true;
        if (!st.capTouched) st.capPercent = clampCap(saved.capPercent);
      }
      scheduleScan();
      return saved;
    });
  }

  function readProfileName(modal) {
    var body = modal.querySelector(".api-settings-form-body");
    if (!body) return "";
    var labels = body.querySelectorAll("label.api-settings-field");
    for (var i = 0; i < labels.length; i += 1) {
      var label = labels[i];
      var caption = label.querySelector(":scope > span");
      if (!caption || !includesLabel(PROFILE_LABELS, caption.textContent.trim())) continue;
      var input = label.querySelector(":scope > input:not([type='range']):not([type='checkbox'])");
      if (input) return String(input.value || "").trim();
    }
    var firstGrid = body.querySelector(".api-settings-form-grid");
    if (!firstGrid) return "";
    var fallback = firstGrid.querySelector("label.api-settings-field > input:not([type='range']):not([type='checkbox'])");
    return fallback ? String(fallback.value || "").trim() : "";
  }

  function findAutoField(modal) {
    var fields = modal.querySelectorAll(".api-settings-auto-compress-field");
    var fallback = null;
    for (var i = 0; i < fields.length; i += 1) {
      var field = fields[i];
      var label = field.querySelector(".api-settings-field-label-text");
      if (label && includesLabel(AUTO_LABELS, label.textContent.trim())) return field;
      var input = field.querySelector('input.range-slider-input[min="30"][max="100"]');
      if (input && !fallback) fallback = field;
    }
    return fallback;
  }

  function findHostAsyncRow(autoField) {
    var grid = autoField.parentElement;
    if (!grid) return null;
    var children = grid.children;
    for (var i = 0; i < children.length; i += 1) {
      var el = children[i];
      if (!el.classList || !el.classList.contains("api-settings-field")) continue;
      if (el.getAttribute("data-sac")) continue;
      if (!el.querySelector(".toggle-switch")) continue;
      var label = el.querySelector(".api-settings-field-label-text");
      if (label && includesLabel(ASYNC_LABELS, label.textContent.trim())) return el;
    }
    return null;
  }

  function hideHostRow(st, row) {
    if (!row) return;
    if (row.style.getPropertyValue("display") !== "none") {
      row.style.setProperty("display", "none", "important");
    }
    if (st.hostHidden.indexOf(row) < 0) st.hostHidden.push(row);
  }

  function ensureRows(st, autoField) {
    if (!st.limitRow) buildLimitRow(st);
    if (autoField.nextElementSibling !== st.limitRow) {
      autoField.insertAdjacentElement("afterend", st.limitRow);
    }
  }

  function updateModal(st, modal) {
    var autoField = findAutoField(modal);
    if (!autoField) return;

    var profileName = readProfileName(modal);
    if (profileName) st.profileName = profileName;
    if (profileName && !st.metaRequested) {
      if (modal.querySelector("#api-settings-form")) {
        st.metaRequested = true;
        st.loading = false;
        st.loaded = true;
      } else {
        startMetaLoad(st, profileName);
      }
    }

    var thresholdInput = autoField.querySelector("input.range-slider-input");
    if (!thresholdInput) return;
    var threshold = parseInt(thresholdInput.value, 10);
    if (!isFinite(threshold)) threshold = MIN_CAP;

    var autoToggle = autoField.querySelector('.range-slider-head > label.toggle-switch input[type="checkbox"]');
    var autoOn = autoToggle ? !!autoToggle.checked : true;

    var hostRow = findHostAsyncRow(autoField);
    if (hostRow) {
      if (st.loading && !st.loaded && !st.userTouched) {
        var hostCheck = hostRow.querySelector('.toggle-switch input[type="checkbox"]');
        if (hostCheck) st.asyncOn = !!hostCheck.checked;
      }
      hideHostRow(st, hostRow);
    }

    ensureRows(st, autoField);

    var saving = !!modal.querySelector(".app-modal-footer .api-settings-form-btn.primary .spin");
    updateAsyncRow(st, threshold <= st.capPercent, saving, autoOn);
    updateLimitRow(st, saving);
  }

  function cleanupState(st) {
    if (st.limitRow && st.limitRow.parentNode) st.limitRow.parentNode.removeChild(st.limitRow);
    st.hostHidden.forEach(function (row) {
      if (row && row.isConnected) {
        row.style.removeProperty("display");
        row.removeAttribute("data-sac-hidden");
      }
    });
    st.hostHidden = [];
    st.asyncToggleWrap = null;
    st.asyncInput = null;
    st.asyncStatus = null;
    st.limitRow = null;
    st.limitInput = null;
    st.limitValue = null;
  }

  function parseObject(text) {
    try {
      var parsed = JSON.parse(text || "{}");
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch (e) {
      return {};
    }
  }

  function readSavedPercent(record, snowcfg) {
    var pct = Number(snowcfg && snowcfg.autoCompressThresholdPercent);
    if (isFinite(pct) && pct > 0) return Math.round(pct);
    var base = Number(record && record.maxContextTokens);
    var tokens = Number(record && record.autoCompressThreshold);
    if (!isFinite(tokens)) tokens = Number(snowcfg && snowcfg.autoCompressThreshold);
    if (base > 0 && isFinite(tokens) && tokens > 0) return Math.round((tokens / base) * 100);
    return null;
  }

  function buildUpsertInput(record, configJson) {
    return {
      profileName: record.profileName,
      displayName: record.displayName || record.profileName,
      isActive: !!record.isActive,
      baseUrl: record.baseUrl || "https://api.openai.com/v1",
      baseUrlMode: record.baseUrlMode || "auto",
      apiKey: "",
      requestMethod: record.requestMethod || "chat",
      advancedModel: record.advancedModel || "",
      basicModel: record.basicModel || "",
      supportsVision: record.supportsVision !== false,
      visionBaseUrl: record.visionBaseUrl || "",
      visionBaseUrlMode: record.visionBaseUrlMode || "auto",
      visionApiKey: "",
      visionRequestMethod: record.visionRequestMethod || record.requestMethod || "chat",
      visionModel: record.visionModel || "",
      maxContextTokens: record.maxContextTokens == null ? undefined : record.maxContextTokens,
      maxTokens: record.maxTokens == null ? undefined : record.maxTokens,
      streamIdleTimeoutSec: record.streamIdleTimeoutSec == null ? undefined : record.streamIdleTimeoutSec,
      enableAutoCompress: record.enableAutoCompress !== false,
      autoCompressThreshold: record.autoCompressThreshold == null ? undefined : record.autoCompressThreshold,
      maxRetries: record.maxRetries == null ? undefined : record.maxRetries,
      retryBaseDelayMs: record.retryBaseDelayMs == null ? undefined : record.retryBaseDelayMs,
      partialRetryMaxChars: record.partialRetryMaxChars == null ? undefined : record.partialRetryMaxChars,
      systemPromptIdsJson: record.systemPromptIdsJson || "",
      customHeaderSchemeId: record.customHeaderSchemeId || "",
      configJson: configJson,
      source: record.source || "manual"
    };
  }

  function updateOpenStates(profileName, desired, capPercent) {
    states.forEach(function (st) {
      if (st.profileName === profileName && !st.userTouched) {
        st.asyncOn = desired;
        if (!st.capTouched) st.capPercent = capPercent;
        st.loading = false;
        st.loaded = true;
        scheduleScan();
      }
    });
  }

  function finalizeSave(pending) {
    if (!pending || !pending.profileName) return Promise.resolve();
    var statePromise;
    if (pending.loading && pending.loadPromise) {
      statePromise = pending.loadPromise.then(function (saved) {
        if (saved) {
          return {
            asyncOn: pending.userTouched ? pending.asyncOn : saved.asyncOn === true,
            capPercent: pending.capTouched ? pending.capPercent : clampCap(saved.capPercent)
          };
        }
        return { asyncOn: pending.asyncOn, capPercent: pending.capPercent };
      });
    } else {
      statePromise = Promise.resolve({ asyncOn: pending.asyncOn, capPercent: pending.capPercent });
    }
    return statePromise
      .then(function (resolved) {
        var capPercent = clampCap(resolved.capPercent);
        var desired = !!(resolved.asyncOn && pending.thresholdPercent <= capPercent);
        return readApiProfiles().then(function (list) {
          var record = null;
          for (var i = 0; i < list.length; i += 1) {
            if (list[i] && list[i].profileName === pending.profileName) {
              record = list[i];
              break;
            }
          }
          if (!record) return;
          var parsed = parseObject(record.configJson);
          var snowcfg = readSnowcfg(parsed);
          var savedPercent = readSavedPercent(record, snowcfg);
          if (savedPercent != null && savedPercent !== pending.thresholdPercent) return;
          var storedCap = snowcfg[CAP_KEY];
          var capMatches =
            storedCap !== undefined &&
            storedCap !== null &&
            storedCap !== "" &&
            Number(storedCap) === capPercent &&
            clampCap(storedCap) === capPercent;
          if ((snowcfg.asyncCompress === true) === desired && capMatches) {
            updateOpenStates(pending.profileName, desired, capPercent);
            return;
          }
          var nextConfig = cloneObject(parsed);
          var nextSnowcfg = cloneObject(snowcfg);
          nextSnowcfg.asyncCompress = desired;
          nextSnowcfg[CAP_KEY] = capPercent;
          nextConfig.snowcfg = nextSnowcfg;
          var configJson = JSON.stringify(nextConfig);
          return runWriteWithRetry("apiProfiles.upsert", { config: buildUpsertInput(record, configJson) }).then(function (wr) {
            if (wr && wr.ok) {
              updateOpenStates(pending.profileName, desired, capPercent);
            } else {
              log("repair failed", wr && (wr.error || wr.denied || wr));
            }
          });
        });
      })
      .catch(function (error) {
        log("repair failed", error);
      });
  }

  function preparePendingSave(modal) {
    var st = ensureState(modal);
    if (!st.limitRow) return;
    var profileName = readProfileName(modal) || st.profileName;
    if (!profileName) {
      st.pendingSave = null;
      return;
    }
    var threshold = MIN_CAP;
    var autoField = findAutoField(modal);
    if (autoField) {
      var input = autoField.querySelector("input.range-slider-input");
      var value = input ? parseInt(input.value, 10) : NaN;
      if (isFinite(value)) threshold = value;
    }
    st.pendingSave = {
      profileName: profileName,
      thresholdPercent: threshold,
      capPercent: st.capPercent,
      asyncOn: !!st.asyncOn,
      userTouched: !!st.userTouched,
      capTouched: !!st.capTouched,
      loading: !!st.loading,
      loadPromise: st.loadPromise || null
    };
  }

  function clearPendingSave(modal) {
    var st = states.get(modal);
    if (st) st.pendingSave = null;
  }

  function findModal(target) {
    if (!target || !target.closest) return null;
    return target.closest(".api-settings-editor-modal");
  }

  function onDocumentClick(event) {
    var target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    var modal = findModal(target);
    if (!modal) return;
    var button = target.closest("button");
    if (button) {
      if (button.classList.contains("app-modal-close")) {
        clearPendingSave(modal);
      } else if (button.closest(".app-modal-footer") && button.classList.contains("api-settings-form-btn")) {
        if (button.classList.contains("primary")) {
          if (!button.disabled) preparePendingSave(modal);
        } else if (button.classList.contains("secondary")) {
          clearPendingSave(modal);
        }
      }
    }
    scheduleScan();
  }

  function onDocumentSubmit(event) {
    var form = event.target;
    if (!(form instanceof Element) || form.id !== "api-settings-form") return;
    var modal = findModal(form);
    if (modal) preparePendingSave(modal);
    scheduleScan();
  }

  function onDocumentInput(event) {
    var target = event.target;
    if (!(target instanceof Element)) return;
    if (target.closest("[data-sac]")) return;
    if (!findModal(target)) return;
    scheduleScan();
  }

  var scanTimer = null;
  var observer = null;
  var disposed = false;
  var lastImportNoticeText = "";
  var importReconcileTimer = null;
  var reconcileRunning = false;
  var reconcilePending = false;

  function scheduleScan() {
    if (disposed || scanTimer) return;
    scanTimer = setTimeout(function () {
      scanTimer = null;
      scan();
    }, 40);
  }

  function checkImportNotice() {
    var messageEl = document.querySelector(".auto-dismiss-notice.success .auto-dismiss-notice-message");
    var text = messageEl ? String(messageEl.textContent || "").trim() : "";
    if (!text) {
      lastImportNoticeText = "";
      return;
    }
    if (text === lastImportNoticeText) return;
    if (!IMPORT_NOTICE_RE.test(text)) return;
    lastImportNoticeText = text;
    scheduleImportReconcile();
  }

  function scheduleImportReconcile() {
    if (disposed || importReconcileTimer) return;
    importReconcileTimer = setTimeout(function () {
      importReconcileTimer = null;
      reconcileImportedProfiles();
    }, 250);
  }

  function reconcileRecord(record) {
    if (!record || !record.profileName) return Promise.resolve();
    var parsed = parseObject(record.configJson);
    var snowcfg = readSnowcfg(parsed);
    var cap = readCapFromSnowcfg(snowcfg);
    var threshold = calculateDisplayThresholdPercent(record.maxContextTokens, record.autoCompressThreshold);
    if (snowcfg.asyncCompress !== true || threshold <= cap) return Promise.resolve();
    var nextConfig = cloneObject(parsed);
    var nextSnowcfg = cloneObject(snowcfg);
    nextSnowcfg.asyncCompress = false;
    nextSnowcfg[CAP_KEY] = cap;
    nextConfig.snowcfg = nextSnowcfg;
    return runWriteWithRetry("apiProfiles.upsert", { config: buildUpsertInput(record, JSON.stringify(nextConfig)) }).then(function (wr) {
      if (wr && wr.ok) {
        updateOpenStates(record.profileName, false, cap);
        log("import reconciled", record.profileName, threshold, cap);
      } else {
        log("import reconcile failed", record.profileName, wr && (wr.error || wr.denied || wr));
      }
    });
  }

  function reconcileImportedProfiles() {
    if (disposed) return;
    if (reconcileRunning) {
      reconcilePending = true;
      return;
    }
    reconcileRunning = true;
    reconcilePending = false;
    readApiProfiles()
      .then(function (list) {
        var index = 0;
        function next() {
          if (disposed || index >= list.length) return Promise.resolve();
          var record = list[index];
          index += 1;
          return reconcileRecord(record).then(next, function (error) {
            log("import reconcile failed", error);
            return next();
          });
        }
        return next();
      })
      .catch(function (error) {
        log("import reconcile failed", error);
      })
      .then(function () {
        reconcileRunning = false;
        if (reconcilePending && !disposed) {
          reconcilePending = false;
          reconcileImportedProfiles();
        }
      });
  }

  function scan() {
    if (disposed) return;
    checkImportNotice();
    var modals = document.querySelectorAll(".api-settings-editor-modal");
    var seen = [];
    for (var i = 0; i < modals.length; i += 1) {
      var modal = modals[i];
      seen.push(modal);
      var st = ensureState(modal);
      try {
        updateModal(st, modal);
      } catch (error) {
        log("update failed", error);
      }
    }
    var gone = [];
    states.forEach(function (st, modal) {
      if (seen.indexOf(modal) < 0) gone.push({ modal: modal, st: st });
    });
    for (var j = 0; j < gone.length; j += 1) {
      var entry = gone[j];
      var pending = entry.st.pendingSave;
      entry.st.pendingSave = null;
      states.delete(entry.modal);
      cleanupState(entry.st);
      if (pending) void finalizeSave(pending);
    }
  }

  document.addEventListener("click", onDocumentClick, true);
  document.addEventListener("submit", onDocumentSubmit, true);
  document.addEventListener("input", onDocumentInput, true);
  document.addEventListener("change", onDocumentInput, true);

  observer = new MutationObserver(scheduleScan);
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });

  if (typeof snow !== "undefined" && snow && typeof snow.on === "function") {
    snow.on("view-enter", scheduleScan);
    snow.on("theme-change", scheduleScan);
  }

  if (typeof snow !== "undefined" && snow && typeof snow.onCleanup === "function") {
    snow.onCleanup(function () {
      disposed = true;
      if (scanTimer) {
        clearTimeout(scanTimer);
        scanTimer = null;
      }
      if (importReconcileTimer) {
        clearTimeout(importReconcileTimer);
        importReconcileTimer = null;
      }
      reconcilePending = false;
      if (observer) {
        observer.disconnect();
        observer = null;
      }
      document.removeEventListener("click", onDocumentClick, true);
      document.removeEventListener("submit", onDocumentSubmit, true);
      document.removeEventListener("input", onDocumentInput, true);
      document.removeEventListener("change", onDocumentInput, true);
      if (tipEl && tipEl.parentNode) tipEl.parentNode.removeChild(tipEl);
      tipEl = null;
      states.forEach(function (st) {
        st.pendingSave = null;
        cleanupState(st);
      });
      states.clear();
    });
  }

  scheduleScan();
})();
