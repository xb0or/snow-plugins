// ==UserScript==
// @name         成本看板卸载前备份提醒
// @name:en      Usage Cost uninstall backup reminder
// @namespace    kedou
// @version      1.0.0
// @description  卸载「成本核算看板」插件前增加一步，提醒先导出数据备份
// @author       kedou
// @license      MIT
// @icon         lucide:ShieldAlert
// @snow-target  client
// @snow-scope   global
// @run-at       document-idle
// ==/UserScript==

(function () {
  "use strict";

  var TARGET_ID = "com.seagull.usage-cost";
  var STYLE_ID = "ucx-uninstall-guard-style";
  var MODAL_ID = "ucx-uninstall-guard-modal";
  var approvedBtn = null;
  var pendingBtn = null;
  var keyHandler = null;

  function isTargetRow(row) {
    if (!row) return false;
    var path = row.querySelector(".plugins-item-path");
    if (path && String(path.textContent || "").indexOf(TARGET_ID) >= 0) return true;
    var text = String(row.textContent || "");
    return /成本核算看板|Usage Cost/.test(text);
  }

  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = [
      ".ucxug-overlay{position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(15,23,42,.48);backdrop-filter:blur(2px);}",
      ".ucxug-modal{--ug-bg:#ffffff;--ug-muted:#f1f3f5;--ug-border:rgba(15,23,42,.1);--ug-text:#0f172a;--ug-sub:#64748b;--ug-accent:#2563eb;--ug-danger:#dc2626;width:min(430px,calc(100vw - 32px));max-height:calc(100vh - 32px);overflow:auto;box-sizing:border-box;padding:18px;border:1px solid var(--ug-border);border-radius:12px;background:var(--ug-bg);color:var(--ug-text);box-shadow:0 20px 60px rgba(15,23,42,.28);font:13px/1.55 -apple-system,BlinkMacSystemFont,\"Segoe UI\",\"Microsoft YaHei\",sans-serif;}",
      "html[data-theme=\"dark\"] .ucxug-modal{--ug-bg:#161a21;--ug-muted:#1e2530;--ug-border:rgba(255,255,255,.1);--ug-text:#e5e7eb;--ug-sub:#94a3b8;--ug-accent:#60a5fa;--ug-danger:#f87171;}",
      ".ucxug-head{display:flex;align-items:center;gap:8px;margin-bottom:10px;}",
      ".ucxug-icon{display:inline-flex;flex:none;color:var(--ug-danger);}",
      ".ucxug-title{font-size:15px;font-weight:600;line-height:1.35;}",
      ".ucxug-body{color:var(--ug-sub);font-size:12.5px;}",
      ".ucxug-body p{margin:0 0 8px;}",
      ".ucxug-body ol{margin:0 0 8px;padding-left:18px;}",
      ".ucxug-body li{margin:3px 0;}",
      ".ucxug-muted{color:var(--ug-sub);opacity:.85;}",
      ".ucxug-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:14px;flex-wrap:wrap;}",
      ".ucxug-btn{height:32px;padding:0 12px;border:1px solid var(--ug-border);border-radius:7px;background:var(--ug-bg);color:var(--ug-text);font:inherit;font-size:12.5px;cursor:pointer;white-space:nowrap;}",
      ".ucxug-btn:hover{background:var(--ug-muted);}",
      ".ucxug-btn.ucxug-danger{border-color:var(--ug-danger);background:var(--ug-danger);color:#ffffff;}",
      ".ucxug-btn.ucxug-danger:hover{filter:brightness(.94);}"
    ].join("\n");
    document.head.appendChild(style);
  }

  function closeModal() {
    var modal = document.getElementById(MODAL_ID);
    if (modal && modal.parentNode) modal.parentNode.removeChild(modal);
    if (keyHandler) {
      document.removeEventListener("keydown", keyHandler, true);
      keyHandler = null;
    }
    pendingBtn = null;
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function showModal(btn) {
    ensureStyle();
    closeModal();
    pendingBtn = btn;

    var overlay = el("div", "ucxug-overlay");
    overlay.id = MODAL_ID;
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-labelledby", "ucxug-title");

    var modal = el("div", "ucxug-modal");
    var head = el("div", "ucxug-head");
    var icon = document.createElement("span");
    icon.className = "ucxug-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="M12 8v4"/><path d="M12 16h.01"/></svg>';
    var title = el("div", "ucxug-title", "卸载前请先导出数据备份");
    title.id = "ucxug-title";
    head.appendChild(icon);
    head.appendChild(title);

    var body = el("div", "ucxug-body");
    body.appendChild(el("p", "", "卸载「成本核算看板」会删除插件目录和插件本地配置（自定义单价、筛选条件等）。用量明细仍保留在 Snow App 中，但看板配置无法恢复。"));
    var steps = document.createElement("ol");
    steps.appendChild(el("li", "", "打开「成本核算看板」面板。"));
    steps.appendChild(el("li", "", "点击右上角「导出」→「备份配置（JSON）」，需要时再「导出 CSV」。"));
    steps.appendChild(el("li", "", "确认备份文件已保存，再继续卸载。"));
    body.appendChild(steps);
    body.appendChild(el("p", "ucxug-muted", "若已完成备份，可继续进入系统的卸载确认。"));
    body.appendChild(el("p", "ucxug-muted", "备份 JSON 包含单价与筛选配置，重新安装后可据此恢复。"));

    var actions = el("div", "ucxug-actions");
    var cancelBtn = el("button", "ucxug-btn", "取消");
    cancelBtn.type = "button";
    cancelBtn.setAttribute("data-act", "cancel");
    cancelBtn.addEventListener("click", function () { closeModal(); });
    var continueBtn = el("button", "ucxug-btn ucxug-danger", "我已备份，继续卸载");
    continueBtn.type = "button";
    continueBtn.setAttribute("data-act", "continue");
    continueBtn.addEventListener("click", function () {
      var target = pendingBtn;
      closeModal();
      if (target) {
        approvedBtn = target;
        target.click();
      }
    });
    actions.appendChild(cancelBtn);
    actions.appendChild(continueBtn);

    modal.appendChild(head);
    modal.appendChild(body);
    modal.appendChild(actions);
    overlay.appendChild(modal);
    overlay.addEventListener("mousedown", function (e) {
      if (e.target === overlay) closeModal();
    });
    keyHandler = function (e) {
      if (e.key === "Escape") {
        e.preventDefault();
        closeModal();
      }
    };
    document.addEventListener("keydown", keyHandler, true);
    document.body.appendChild(overlay);
    cancelBtn.focus();
  }

  function onDocumentClick(e) {
    var target = e.target;
    var btn = target && target.closest ? target.closest("button.plugins-icon-btn.danger") : null;
    if (!btn) return;
    if (btn === approvedBtn) {
      approvedBtn = null;
      return;
    }
    var row = btn.closest(".plugins-item");
    if (!isTargetRow(row)) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    showModal(btn);
  }

  function cleanup() {
    document.removeEventListener("click", onDocumentClick, true);
    closeModal();
    var style = document.getElementById(STYLE_ID);
    if (style && style.parentNode) style.parentNode.removeChild(style);
  }

  document.addEventListener("click", onDocumentClick, true);
  try {
    if (typeof snow !== "undefined" && snow && typeof snow.onCleanup === "function") {
      snow.onCleanup(cleanup);
    }
  } catch (e) {
    /* ignore */
  }
})();
