// The same selects feed the tools, history and recommendation engine. Only the
// results screen gets these larger controls. Never maintain a second choice list.
function createHairPickers(panel, destination) {
  const group = document.createElement("div");
  group.className = "hair-pickers";
  const menu = document.createElement("dialog");
  menu.className = "hair-choice-menu";
  menu.id = "hair-choice-menu";
  const list = document.createElement("div");
  list.setAttribute("role", "listbox");
  menu.append(list);
  document.body.append(menu);
  let active = null;

  function dismiss() {
    if (!active) return;
    const {button} = active;
    active = null;
    button.setAttribute("aria-expanded", "false");
    if (menu.open) menu.close();
  }

  function choose(index) {
    if (!active) return;
    const {select} = active;
    dismiss();
    if (!Number.isInteger(index) || !select.options[index] || index === select.selectedIndex) return;
    select.selectedIndex = index;
    select.dispatchEvent(new Event("input", {bubbles: true}));
    select.dispatchEvent(new Event("change", {bubbles: true}));
  }

  function moveFocus(index) {
    for (const row of list.children) row.tabIndex = -1;
    const row = list.children[index];
    row.tabIndex = 0;
    row.focus({preventScroll: true});
    if (menu.scrollHeight > menu.clientHeight) row.scrollIntoView({block: "nearest", behavior: "instant"});
  }

  menu.addEventListener("cancel", event => { event.preventDefault(); dismiss(); });
  menu.addEventListener("click", event => {
    if (event.target === menu) dismiss();
  });
  menu.addEventListener("keydown", event => {
    menu.classList.add("by-keyboard");
    const count = list.children.length;
    const index = Array.from(list.children).indexOf(document.activeElement);
    const next = {ArrowDown: (index + 1) % count, ArrowUp: (index + count - 1) % count,
                  Home: 0, End: count - 1}[event.key];
    if (next === undefined) return;
    event.preventDefault();
    moveFocus(next);
  });
  window.addEventListener("resize", () => { if (menu.open) dismiss(); });

  function showWebMenu(title, labels, selected, anchor) {
    menu.setAttribute("aria-label", title);
    list.setAttribute("aria-label", title);
    list.replaceChildren(...labels.map((label, index) => {
      const option = document.createElement("button");
      option.type = "button";
      option.setAttribute("role", "option");
      option.setAttribute("aria-selected", String(selected === index));
      option.tabIndex = selected === index ? 0 : -1;
      option.textContent = label;
      option.onclick = () => choose(index);
      return option;
    }));
    // Keep the popup inside the visible group when possible. The last rows
    // can open upwards without covering the blue report button.
    menu.showModal();
    const clamp = (n, lo, hi) => Math.max(lo, Math.min(n, hi));
    const bounds = group.getBoundingClientRect();
    const first = Math.max(10, bounds.top + 4);
    const inset = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--hair-tab-inset")) || 0;
    const bottom = innerHeight - inset - 10;
    const last = Math.min(bottom, bounds.bottom - 4) - menu.offsetHeight;
    const center = anchor.top + anchor.height / 2;
    const row = list.children[selected];
    const aligned = center - row.offsetTop - row.offsetHeight / 2;
    const top = first <= last ? clamp(aligned, first, last) : clamp(aligned, 10, bottom - menu.offsetHeight);
    const left = clamp(anchor.right - menu.offsetWidth + 5, 10, document.documentElement.clientWidth - menu.offsetWidth - 10);
    menu.style.top = top + "px";
    menu.style.left = left + "px";
    menu.style.transformOrigin = (anchor.left + anchor.width / 2 - left) + "px " + (center - top) + "px";
    // Some WebKit compositors skip backdrop blur in the top layer. Keep the
    // text on underlying pills from showing through the translucent surface.
    for (const chip of group.querySelectorAll(".hair-choice-chip")) {
      const rect = chip.getBoundingClientRect();
      const y = rect.top + rect.height / 2;
      chip.classList.toggle("under-menu", y > top && y < top + menu.offsetHeight);
    }
    moveFocus(selected);
  }

  async function open(button, select, title, chip, keyboard) {
    if (active) return;
    const request = {button, select};
    active = request;
    button.setAttribute("aria-expanded", "true");
    const rect = chip.getBoundingClientRect();
    const labels = Array.from(select.options, option => option.text);
    const selected = Math.max(0, select.selectedIndex);
    const bridge = globalThis.webkit?.messageHandlers?.hairPreference;
    if (bridge) {
      try {
        const reply = await bridge.postMessage({
          title, labels, selected,
          anchor: [rect.left / innerWidth, rect.top / innerHeight, rect.width / innerWidth, rect.height / innerHeight],
        });
        if (active !== request) return;
        if (Number.isInteger(reply)) return choose(reply); // -1 means cancelled.
      } catch { /* The local menu also works without an available presenter. */ }
    }
    if (active === request) {
      menu.classList.toggle("by-keyboard", keyboard);
      showWebMenu(title, labels, selected, rect);
    }
  }

  const sync = Array.from(panel.querySelectorAll("select:not(#shape-override)"), select => {
    const title = select.closest("label").firstChild.textContent.trim();
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.preference = select.id;
    button.id = "hair-choice-" + select.id;
    button.setAttribute("aria-haspopup", "dialog");
    button.setAttribute("aria-expanded", "false");
    const chip = document.createElement("span");
    chip.className = "hair-choice-chip";
    button.append(title, chip);
    group.append(button);
    const update = () => {
      chip.textContent = (select.selectedOptions[0] || select.options[0]).text;
      button.setAttribute("aria-label", title + tx("，") + chip.textContent);
    };
    select.addEventListener("change", update);
    button.onclick = event => open(button, select, title, chip, event.isTrusted && event.detail === 0);
    button.onkeydown = event => {
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      event.preventDefault();
      open(button, select, title, chip, true);
    };
    return update;
  });
  destination.append(group);
  return {dismiss, refresh: () => sync.forEach(update => update())};
}

function createHairFlow(startScan) {
  const body = document.body;
  const legacy = document.querySelector("main.container");
  const welcome = byId("hair-welcome");
  const home = byId("hair-home");
  const nav = byId("hair-nav");
  const historyView = byId("hair-history-view");
  const authView = byId("hair-auth-view");
  const studioView = byId("hair-studio-view");
  const reviewHeading = byId("hair-review-heading");
  const reviewActions = byId("hair-review-actions");
  const results = byId("hair-results");
  const resultButton = byId("hair-show-results");
  const retryButton = byId("hair-scan-again");
  const pickers = createHairPickers(legacy.querySelector(".preferences"), byId("hair-preferences"));
  const report = byId("hair-report");
  const navHistoryBtn = byId("hair-nav-history");
  const navAuthBtn = byId("hair-nav-auth");
  const clearHistoryBtn = byId("hair-clear-history");
  const logoutBtn = byId("hair-auth-logout");
  legacy.prepend(reviewHeading);
  legacy.querySelector(".workspace").after(reviewActions);
  legacy.before(nav);
  nav.after(historyView, authView, studioView);
  body.classList.add("hair-x");
  // The native host supplies the initial route after WKWebView finishes loading.
  // Keep the desktop import form out of its first composited frame.
  if (native) legacy.hidden = true;

  const HISTORY_KEY = "hairx_history_v2";
  const ACCOUNT_KEY = "hairx_account_v1";
  let screen = "welcome";
  let navigationRevision = 0;
  let previousScreen = "home";
  let resultsScrollY = 0;
  let reviewReady = false;
  let viewingHistory = false;
  let historyEntries = [];
  let clearConfirmTimer = null;
  let currentAccount = null;
  let logoutConfirmTimer = null;

  let activeTryonContext = null;
  let activeRecommendations = [];
  let activeStyleIndex = 0;
  let showHairOnModel = true;
  let skinMode = 0;
  let hairColor = "black";
  let activeYaw = 0;
  let activePitch = -0.05;
  let tryonViewer = null;
  let tryonDetach = null;
  let tryonObserver = null;
  let currentFaceShapeName = "";
  let currentPosterDataUrl = null;
  let lastBuiltScene = null;
  let posterRequestSeq = 0;
  let activePosterRequestId = "";

  function makeChevronRight(cls = "hair-ico-sm") {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 20 20");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.75");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("class", cls);
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "M7.5 4.5L13 10l-5.5 5.5");
    svg.append(path);
    return svg;
  }

  function triggerHaptic(style = "light") {
    if (!native) return;
    try {
      native.postMessage({action: "haptic", style});
    } catch {}
  }

  function replayEnter(el) {
    if (!el) return;
    el.classList.remove("hair-view-enter");
    void el.offsetWidth;
    el.classList.add("hair-view-enter");
  }

  // The SwiftUI host is the source of truth for the four tabs. Only an open
  // measurement, archive, or fitting session owns this offline workspace.
  let workspaceRoot = "";
  let restoredEntry = null;
  let catalogModel = "";
  let historyScrollY = 0;
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");

  const workspaceTitles = {
    optics: tx("镜框推荐"), history: tx("测量记录"), auth: tx("个人资料"), tools: tx("测量工具"),
    studio: tx("3D 试戴"), results: tx("测量结果"), review: tx("面部模型"),
  };

  let titleCollapsed = false;
  window.addEventListener("scroll", () => {
    const collapsed = window.scrollY > 48;
    if (titleCollapsed === collapsed || !["results", "history", "auth"].includes(screen)) return;
    titleCollapsed = collapsed;
    syncWorkspace();
  }, {passive: true});

  function syncWorkspace() {
    if (!workspaceRoot || !native) return;
    const posterOpen = !byId("hair-poster-sheet").hidden;
    const canReturn = posterOpen || (screen === "studio" && !catalogModel) ||
      screen === "results" || (screen === "history" && workspaceRoot === "auth") ||
      (screen === "review" && ["history", "tools"].includes(workspaceRoot));
    const largeTitle = ["results", "history", "auth"].includes(screen);
    const title = largeTitle && !titleCollapsed ? "" : workspaceTitles[screen] || "Hair X";
    native.postMessage({action: "workspace", screen, title: posterOpen ? tx("定妆照") : title,
                        back: canReturn ? "yes" : "no"});
  }

  function workspaceBack() {
    if (byId("hair-choice-menu").open) { pickers.dismiss(); return; }
    if (!byId("hair-poster-sheet").hidden) { closePosterSheet(); return; }
    if (screen === "studio" && !catalogModel) return show("results", {restoreScroll: true});
    if (screen === "results" && viewingHistory) {
      viewingHistory = false;
      restoredEntry = null;
      show("history");
      window.scrollTo(0, historyScrollY);
      return;
    }
    if (screen === "results") return show("review");
    if (screen === "history" && workspaceRoot === "auth") return show("auth");
    if (screen === "review" && ["history", "tools"].includes(workspaceRoot)) return show(workspaceRoot);
    native?.postMessage({action: "closeWorkspace"});
  }

  globalThis.hairWorkspaceBack = workspaceBack;

  function storedContext(entry) {
    let faceBuffer = null;
    if (entry?.mesh && typeof Hair3D !== "undefined") {
      try { faceBuffer = Hair3D.decodeMeshCompact(entry.mesh); } catch {}
    }
    return {
      faceBuffer,
      points: entry?.points || null,
      frontDimensions: entry?.result?.frontDimensions || null,
      depthFeatures: entry?.result?.depthFeatures || null,
      faceTexture: entry?.faceTexture || null,
      faceUVs: entry?.faceUVs || null,
      skinTone: entry?.skinTone || null,
    };
  }

  function currentFitting(scan) {
    if (!scan || !Array.isArray(scan.hairlineCenter)) return null;
    try {
      const {buffer, points: landmarks, measureForehead} = offline.prepareFaceScan(scan);
      if (!landmarks || !measureForehead) return null;
      const sides = measureForehead(scan.hairlineCenter, landmarks);
      if (!sides) return null;
      const marked = {...landmarks, ...sides, forehead_top: scan.hairlineCenter};
      const {frontDimensions, depthFeatures} = offline.analyze({mode: "mesh", unit: "m", points: marked});
      return {faceBuffer: buffer, points: marked, frontDimensions, depthFeatures};
    } catch {
      return null;
    }
  }

  // Only Swift persists favorites. This view reflects the catalog snapshot,
  // even when a saved report was created before a style was favorited.
  let favoriteIDs = new Set();
  globalThis.receiveHairFavorites = ids => {
    favoriteIDs = new Set(Array.isArray(ids) ? ids : []);
    for (const button of document.querySelectorAll("[data-favorite-id]")) {
      const saved = favoriteIDs.has(button.dataset.favoriteId);
      if (saved && button.getAttribute("aria-pressed") === "false" &&
          !reduceMotion.matches && button.getClientRects().length) {
        button.querySelector("svg").animate([
          {transform: "scale(.88)"}, {transform: "scale(1.22)"}, {transform: "scale(1)"}
        ], {duration: 320, easing: "ease-out"});
      }
      button.setAttribute("aria-pressed", String(saved));
    }
  };

  function favoriteButton(style) {
    if (!native || !style?.id || !bundledStyles.some(cut => cut.id === style.id)) return null;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "hair-favorite";
    button.dataset.favoriteId = style.id;
    button.setAttribute("aria-label", tx("收藏") + style.name);
    button.setAttribute("aria-pressed", String(favoriteIDs.has(style.id)));
    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    icon.setAttribute("viewBox", "0 0 24 24");
    icon.setAttribute("aria-hidden", "true");
    const heart = document.createElementNS(icon.namespaceURI, "path");
    heart.setAttribute("d", "M12 20.6C10.1 19 2 13.7 2 8.4a5.2 5.2 0 0 1 10-2 5.2 5.2 0 0 1 10 2c0 5.3-8.1 10.6-10 12.2Z");
    icon.append(heart);
    button.append(icon);
    button.addEventListener("click", () => native.postMessage({action: "favorite", id: style.id}));
    return button;
  }

  // Keep the original analysis and archives intact, including older reports.
  function styleCopy(style) {
    return (style?.reason || style?.description || "")
      .replace("目录适配所选发质。目录适配所选发量。", "适合你选择的发质和发量。")
      .replace("目录适配所选发质。", "适合你选择的发质。")
      .replace("目录适配所选发量。", "适合你选择的发量。")
      .replace("顶部蓬度与脸长比例较匹配。", "顶部蓬度适合你的脸长。")
      .replace("下颌附近的发量分布与轮廓较匹配。", "两侧的发量能衬托下颌轮廓。")
      .replace("三维下颌线条偏柔和，利落短侧边有助于增强立体感。", "你的下颌线柔和，剪短两侧会让轮廓更清晰。");
  }

  globalThis.openHairWorkspace = (route, historyJSON, accountJSON, fittingScan = null, savedIDs = []) => {
    if (!native || typeof route !== "string") return false;
    globalThis.receiveHairFavorites(savedIDs);
    globalThis.receiveNativeHistory(historyJSON);
    globalThis.receiveNativeAccount(accountJSON);
    workspaceRoot = route;
    body.classList.add("has-native-navigation");
    if (route === "optics") {
      show("optics");
      const panel = document.createElement("section");
      panel.className = "hair-container optics";
      legacy.before(panel);
      const saved = historyEntries.find(entry => Eyewear.usable(entry.result));
      globalThis.receiveNativeScan = Eyewear.mount(panel, offline, native, saved);
    } else if (route.startsWith("style/")) {
      const cut = bundledStyles.find(style => style.id === route.slice(6));
      if (!cut) return false;
      const live = currentFitting(fittingScan);
      const saved = fittingScan ? null : historyEntries.find(item => item.mesh);
      activeTryonContext = live || storedContext(saved);
      catalogModel = live ? tx("本次测量头模") : activeTryonContext.faceBuffer ? tx("最近保存的头模") : tx("标准头模");
      currentFaceShapeName = catalogModel;
      activeRecommendations = [HairLocale.cut(cut)];
      byId("hair-studio-styles").hidden = true;
      openTryonStudio(0);
    } else if (["history", "auth", "tools"].includes(route)) {
      show(route);
    } else if (route !== "scan") return false;
    return true;
  };

  // A requested image can only be resolved by a bundled catalog ID in Swift.
  globalThis.showHairPortrait = (id, data) => {
    for (const target of document.querySelectorAll("[data-portrait]")) {
      if (target.dataset.portrait !== id) continue;
      const photo = new Image();
      photo.alt = "";
      photo.onload = () => {
        target.replaceChildren(photo);
        target.classList.add("has-photo");
      };
      photo.src = "data:image/jpeg;base64," + data;
    }
  };

  function appendPortrait(parent, style) {
    const cover = document.createElement("div");
    cover.className = "hair-look-cover";
    if (typeof renderSketch === "function") cover.append(renderSketch(style.sketch || style.family));
    parent.append(cover);
    if (native && style.id) {
      cover.dataset.portrait = style.id;
      native.postMessage({action: "portrait", id: style.id});
    }
  }

  function enrichStyle(style) {
    if (!style) return null;
    const catalog = typeof bundledStyles !== "undefined" && Array.isArray(bundledStyles) ? bundledStyles : [];
    const matched = catalog.find(item => item.id === style.id);
    return matched ? {...matched, ...style} : style;
  }

  function trimResultForStorage(result) {
    if (!result) return null;
    return {
      mode: result.mode,
      inputUnit: result.inputUnit,
      unit: result.unit,
      dimensions: result.dimensions,
      ratios: result.ratios,
      frontDimensions: result.frontDimensions,
      frontRatios: result.frontRatios,
      depthFeatures: result.depthFeatures ?? null,
      recommendationVersion: result.recommendationVersion,
      ...(result.regionInput ? {regionInput: result.regionInput, regionWeights: result.regionWeights} : {}),
      ...(result.featureLayout ? {featureLayout: result.featureLayout, layoutInput: result.layoutInput} : {}),
      faceShape: result.faceShape ?? null,
      recommendations: (result.recommendations || []).slice(0, 3),
      tips: result.tips || [],
      preferences: result.preferences || null,
    };
  }

  function savedSummary(count) {
    return bi(`本机已保存 ${count} 条测量记录`, `${count} ${count === 1 ? "scan" : "scans"} saved on this device`);
  }

  function updateHistoryBadges() {
    const count = historyEntries.length;
    for (const id of ["hair-history-badge", "hair-nav-history-badge"]) {
      const el = byId(id);
      if (!el) continue;
      el.hidden = count === 0;
      el.textContent = String(count);
    }
    const summaryEl = byId("hair-auth-history-summary");
    if (summaryEl) {
      summaryEl.textContent = savedSummary(count);
    }
  }

  function resetClearConfirm() {
    if (clearConfirmTimer) {
      clearTimeout(clearConfirmTimer);
      clearConfirmTimer = null;
    }
    if (clearHistoryBtn) {
      clearHistoryBtn.classList.remove("confirming");
      clearHistoryBtn.textContent = tx("清空全部");
    }
  }

  function saveHistoryStore() {
    let entries = historyEntries.slice(0, 20);
    let json = JSON.stringify(entries);
    while (entries.length > 1 && json.length > 6 * 1024 * 1024) {
      entries.pop();
      json = JSON.stringify(entries);
    }
    historyEntries = entries;
    if (native) {
      try {
        native.postMessage({action: "saveHistory", text: json});
      } catch {}
    }
    try {
      localStorage.setItem(HISTORY_KEY, json);
    } catch {}
    updateHistoryBadges();
  }

  function localDate(value) {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleString(bi("zh-CN", "en-US"), {
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
    });
  }

  function renderHistoryList() {
    updateHistoryBadges();
    const emptyEl = byId("hair-history-empty");
    const list = byId("hair-history-list");
    if (!list) return;
    if (emptyEl) emptyEl.hidden = historyEntries.length > 0;
    if (clearHistoryBtn) clearHistoryBtn.hidden = historyEntries.length === 0;
    resetClearConfirm();

    list.replaceChildren(...historyEntries.map((entry, idx) => {
      const li = node("li", "");
      li.className = "hair-history-card";

      const top = node("div", "");
      top.className = "hair-history-top";
      const badges = node("div", "");
      badges.className = "hair-history-badges";
      const shapeName = tx(entry.result?.faceShape?.name) || tx("面部测量");
      const shapeTag = node("span", shapeName);
      shapeTag.className = "hair-tag";
      badges.append(shapeTag);
      if (entry.mesh) {
        const meshTag = node("span", tx("3D 头模"));
        meshTag.className = "hair-tag is-3d";
        badges.append(meshTag);
      }
      const dateStr = localDate(entry.savedAt);
      const dateEl = node("span", dateStr);
      dateEl.className = "hair-history-date";
      top.append(badges, dateEl);

      const front = entry.result?.frontDimensions;
      const unit = entry.result?.unit || "mm";
      const dimsText = front
        ? `${tx("脸长")} ${front.length.toFixed(0)} · ${tx("颧宽")} ${front.cheek.toFixed(0)} · ${tx("额宽")} ${front.forehead.toFixed(0)} · ${tx("下颌宽")} ${front.jaw.toFixed(0)} ${unit}`
        : `${tx("颧宽")} ${(entry.result?.dimensions?.cheek ?? 0).toFixed(0)} ${unit}`;
      const dimsEl = node("div", dimsText);
      dimsEl.className = "hair-history-dims";

      const stylesRow = node("div", "");
      stylesRow.className = "hair-history-styles";
      for (const rec of (entry.result?.recommendations || []).slice(0, 3)) {
        const chip = node("span", HairLocale.cut(rec).name);
        chip.className = "hair-history-style-chip";
        stylesRow.append(chip);
      }

      const footer = node("div", "");
      footer.className = "hair-history-footer";
      const openBtn = document.createElement("button");
      openBtn.type = "button";
      openBtn.className = "hair-history-open";
      openBtn.append(
        node("span", entry.mesh ? tx("查看报告与 3D 试戴") : tx("查看报告与头模试戴")),
        makeChevronRight("hair-ico-sm")
      );
      openBtn.addEventListener("click", () => {
        triggerHaptic("light");
        openHistoryEntry(entry);
      });

      const delBtn = node("button", tx("删除"));
      delBtn.type = "button";
      delBtn.className = "hair-history-del";
      delBtn.addEventListener("click", () => {
        if (!delBtn.classList.contains("confirming")) {
          triggerHaptic("warning");
          delBtn.classList.add("confirming");
          delBtn.textContent = tx("确认删除");
          setTimeout(() => {
            delBtn.classList.remove("confirming");
            delBtn.textContent = tx("删除");
          }, 3000);
          return;
        }
        triggerHaptic("light");
        historyEntries.splice(idx, 1);
        saveHistoryStore();
        renderHistoryList();
      });
      footer.append(openBtn, delBtn);

      li.append(top, dimsEl, stylesRow, footer);
      return li;
    }));
  }

  function openHistoryEntry(entry) {
    if (!entry?.result) return;
    viewingHistory = true;
    restoredEntry = entry;
    historyScrollY = window.scrollY;
    activeTryonContext = storedContext(entry);
    activeStyleIndex = 0;
    showHairOnModel = true;
    renderMetricsAndShape(entry.result);
    renderRecommendations(entry.result, {isRestored: true});
    show("results");
  }

  globalThis.receiveNativeHistory = jsonText => {
    try {
      const parsed = JSON.parse(jsonText);
      if (Array.isArray(parsed)) {
        historyEntries = parsed.filter(item => item && item.result).slice(0, 20);
        renderHistoryList();
      }
    } catch {}
  };

  if (!native) {
    try {
      const localJson = localStorage.getItem(HISTORY_KEY);
      if (localJson) globalThis.receiveNativeHistory(localJson);
    } catch {}
  }
  renderHistoryList();

  clearHistoryBtn?.addEventListener("click", () => {
    if (!clearHistoryBtn.classList.contains("confirming")) {
      triggerHaptic("warning");
      clearHistoryBtn.classList.add("confirming");
      clearHistoryBtn.textContent = tx("确认清空？");
      clearConfirmTimer = setTimeout(resetClearConfirm, 3000);
      return;
    }
    triggerHaptic("medium");
    historyEntries = [];
    saveHistoryStore();
    renderHistoryList();
  });

  function sanitizeAccount(raw) {
    if (!raw || typeof raw !== "object") return null;
    const rawName = typeof raw.displayName === "string" ? HairLocale.displayName(raw).trim().slice(0, 20) : "";
    const shortId = Math.floor(1000 + Math.random() * 9000);
    return {
      id: typeof raw.id === "string" && raw.id ? raw.id.slice(0, 32) : `guest_${shortId}`,
      provider: "guest",
      displayName: rawName || `${tx("游客")} ${shortId}`,
      loginAt: typeof raw.loginAt === "string" ? raw.loginAt : new Date().toISOString(),
    };
  }

  function setInlineFeedback(el, message, isError = false) {
    if (!el) return;
    if (!message) {
      el.hidden = true;
      el.textContent = "";
      el.classList.remove("is-error");
      return;
    }
    el.hidden = false;
    el.textContent = message;
    el.classList.toggle("is-error", isError);
  }

  function resetLogoutConfirm() {
    if (logoutConfirmTimer) {
      clearTimeout(logoutConfirmTimer);
      logoutConfirmTimer = null;
    }
    if (logoutBtn) {
      logoutBtn.classList.remove("confirming");
      logoutBtn.textContent = tx("移除本机资料");
    }
  }

  function renderAuthUI() {
    const signedIn = Boolean(currentAccount);
    const pills = [
      {btn: byId("hair-open-auth"), dot: byId("hair-auth-pill-dot"), label: byId("hair-auth-pill-label")},
      {btn: navAuthBtn, dot: byId("hair-nav-auth-dot"), label: byId("hair-nav-auth-label")},
    ];
    for (const item of pills) {
      if (!item.btn || !item.label || !item.dot) continue;
      item.btn.classList.toggle("is-signed-in", signedIn);
      item.label.textContent = signedIn ? currentAccount.displayName : tx("游客登录");
      item.dot.hidden = !signedIn;
    }

    const guestEl = byId("hair-auth-guest");
    const profileEl = byId("hair-auth-profile");
    if (guestEl) guestEl.hidden = signedIn;
    if (profileEl) profileEl.hidden = !signedIn;
    if (!signedIn) {
      resetLogoutConfirm();
      setInlineFeedback(byId("hair-auth-profile-msg"), "");
      return;
    }

    const avatar = byId("hair-auth-avatar");
    if (avatar) {
      avatar.textContent = currentAccount.displayName.slice(0, 1).toUpperCase() || tx("游");
    }
    const nameEl = byId("hair-auth-name");
    if (nameEl) nameEl.textContent = currentAccount.displayName;
    const metaEl = byId("hair-auth-meta");
    if (metaEl) {
      const timeStr = localDate(currentAccount.loginAt);
      metaEl.textContent = timeStr ? tx("创建于 ") + timeStr : "";
    }
    const nickInput = byId("hair-auth-nickname");
    if (nickInput && document.activeElement !== nickInput) {
      nickInput.value = currentAccount.displayName;
    }
    const summaryEl = byId("hair-auth-history-summary");
    if (summaryEl) {
      summaryEl.textContent = savedSummary(historyEntries.length);
    }
  }

  function saveAccountStore() {
    if (currentAccount) {
      const json = JSON.stringify(currentAccount);
      if (native) {
        try {
          native.postMessage({action: "saveAccount", text: json});
        } catch {}
      }
      try {
        localStorage.setItem(ACCOUNT_KEY, json);
      } catch {}
    } else {
      if (native) {
        try {
          native.postMessage({action: "clearAccount"});
        } catch {}
      }
      try {
        localStorage.removeItem(ACCOUNT_KEY);
      } catch {}
    }
    renderAuthUI();
  }

  function signInAsGuest() {
    const shortId = Math.floor(1000 + Math.random() * 9000);
    currentAccount = sanitizeAccount({
      id: `guest_${shortId}`,
      displayName: `${tx("游客")} ${shortId}`,
      loginAt: new Date().toISOString(),
    });
    saveAccountStore();
    triggerHaptic("success");
  }

  globalThis.receiveNativeAccount = jsonText => {
    try {
      const parsed = JSON.parse(jsonText);
      const valid = sanitizeAccount(parsed);
      if (valid) {
        currentAccount = valid;
        renderAuthUI();
        if (screen === "welcome") show("home");
      }
    } catch {}
  };

  if (!native) {
    try {
      const localAccount = localStorage.getItem(ACCOUNT_KEY);
      if (localAccount) globalThis.receiveNativeAccount(localAccount);
    } catch {}
  }
  renderAuthUI();

  byId("hair-guest-enter")?.addEventListener("click", () => {
    signInAsGuest();
    show("home");
  });

  byId("hair-auth-guest-btn")?.addEventListener("click", () => {
    signInAsGuest();
    show(workspaceRoot ? "auth" : "home");
  });

  byId("hair-auth-save-name")?.addEventListener("click", () => {
    if (!currentAccount) return;
    const nickInput = byId("hair-auth-nickname");
    const profileMsg = byId("hair-auth-profile-msg");
    const nextName = (nickInput?.value || "").trim().slice(0, 20);
    if (!nextName) {
      triggerHaptic("warning");
      setInlineFeedback(profileMsg, tx("昵称不能为空"), true);
      nickInput?.focus();
      return;
    }
    currentAccount.displayName = nextName;
    saveAccountStore();
    triggerHaptic("success");
    setInlineFeedback(profileMsg, tx("昵称已更新并保存在本机。"));
  });

  logoutBtn?.addEventListener("click", () => {
    if (!currentAccount) return;
    if (!logoutBtn.classList.contains("confirming")) {
      triggerHaptic("warning");
      logoutBtn.classList.add("confirming");
      logoutBtn.textContent = tx("确认移除资料？保留测量记录");
      logoutConfirmTimer = setTimeout(resetLogoutConfirm, 3000);
      return;
    }
    triggerHaptic("medium");
    resetLogoutConfirm();
    currentAccount = null;
    saveAccountStore();
    show(workspaceRoot ? "auth" : "welcome");
  });

  const NAV_TITLES = {
    studio: tx("3D 试戴预览"),
  };

  function show(next, {restoreScroll = false} = {}) {
    pickers.dismiss();
    if (workspaceRoot && (next === "home" || next === "welcome")) {
      native.postMessage({action: "closeWorkspace"});
      return;
    }
    if (screen === "results" && next === "studio") {
      resultsScrollY = window.scrollY;
    }
    if (next !== "history" && next !== "auth" && next !== "studio" && screen !== next) {
      previousScreen = screen;
    }
    if (screen === "auth" && next !== "auth") {
      resetLogoutConfirm();
    }
    const revision = ++navigationRevision;
    screen = next;
    body.dataset.hairScreen = screen;
    titleCollapsed = restoreScroll && resultsScrollY > 48;
    body.classList.toggle("is-restored", viewingHistory);
    body.classList.toggle("is-catalog", Boolean(catalogModel));
    if (welcome) welcome.hidden = screen !== "welcome";
    home.hidden = screen !== "home";
    nav.hidden = Boolean(workspaceRoot) || screen === "welcome" || screen === "home";
    if (historyView) historyView.hidden = screen !== "history";
    if (authView) authView.hidden = screen !== "auth";
    if (studioView) studioView.hidden = screen !== "studio";
    legacy.hidden = screen !== "review" && screen !== "tools";
    reviewHeading.hidden = screen !== "review";
    reviewActions.hidden = screen !== "review";
    results.hidden = screen !== "results";
    if (navHistoryBtn) navHistoryBtn.hidden = screen === "history";
    if (navAuthBtn) navAuthBtn.hidden = screen === "auth";

    if (screen === "results") pickers.refresh();

    const navTitleEl = byId("hair-nav-title");
    if (navTitleEl) navTitleEl.textContent = NAV_TITLES[screen] || "";

    byId("hair-back-title").textContent = screen === "studio"
      ? tx("报告")
      : screen === "results"
        ? (viewingHistory ? tx("历史记录") : tx("扫描"))
        : tx("返回");

    const activePanel = {
      welcome,
      home,
      history: historyView,
      auth: authView,
      studio: studioView,
      results,
      review: legacy,
      tools: legacy,
    }[screen];
    replayEnter(activePanel);

    if (restoreScroll && screen === "results") {
      window.scrollTo(0, resultsScrollY);
    } else {
      window.scrollTo(0, 0);
    }

    if (screen !== "studio") {
      syncWorkspace();
      return;
    }

    // SwiftUI fades the web view in on the workspace message. Give WebKit
    // a frame to commit the canvas first. A hidden view may throttle RAF.
    let announced = false;
    const presentStudio = () => {
      if (announced || revision !== navigationRevision) return;
      announced = true;
      syncWorkspace();
    };
    const fallback = setTimeout(presentStudio, 800);
    requestAnimationFrame(() => {
      if (revision !== navigationRevision) return;
      renderTryonStudio({keepView: false});
      requestAnimationFrame(() => {
        clearTimeout(fallback);
        presentStudio();
      });
    });
  }

  byId("hair-start").addEventListener("click", () => {
    triggerHaptic("medium");
    viewingHistory = false;
    startScan();
  });
  byId("hair-history-start")?.addEventListener("click", () => {
    triggerHaptic("medium");
    viewingHistory = false;
    startScan();
  });
  retryButton.addEventListener("click", () => {
    triggerHaptic("medium");
    viewingHistory = false;
    startScan();
  });
  const emptyImport = byId("empty");
  emptyImport.setAttribute("role", "button");
  emptyImport.setAttribute("aria-label", tx("导入 PLY 文件"));
  emptyImport.tabIndex = 0;
  emptyImport.addEventListener("click", () => byId("mesh-file").click());
  emptyImport.addEventListener("keydown", event => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    byId("mesh-file").click();
  });

  byId("hair-open-tools").addEventListener("click", () => {
    triggerHaptic("light");
    viewingHistory = false;
    show("tools");
  });
  byId("hair-open-history")?.addEventListener("click", () => {
    triggerHaptic("light");
    renderHistoryList();
    show("history");
  });
  navHistoryBtn?.addEventListener("click", () => {
    triggerHaptic("light");
    renderHistoryList();
    show("history");
  });
  byId("hair-auth-goto-history")?.addEventListener("click", () => {
    triggerHaptic("light");
    renderHistoryList();
    show("history");
  });
  byId("hair-open-auth")?.addEventListener("click", () => {
    triggerHaptic("light");
    renderAuthUI();
    show("auth");
  });
  navAuthBtn?.addEventListener("click", () => {
    triggerHaptic("light");
    renderAuthUI();
    show("auth");
  });
  byId("hair-auth-skip")?.addEventListener("click", () => {
    triggerHaptic("light");
    if (workspaceRoot) return workspaceBack();
    const fallback = currentAccount ? "home" : "welcome";
    show(previousScreen && previousScreen !== "auth" ? previousScreen : fallback);
  });
  byId("hair-back").addEventListener("click", () => {
    triggerHaptic("light");
    if (screen === "studio") {
      show("results", {restoreScroll: true});
    } else if (screen === "results") {
      if (viewingHistory) {
        viewingHistory = false;
        show("history");
      } else {
        show("review");
      }
    } else if (screen === "history" || screen === "auth") {
      const fallback = currentAccount ? "home" : "welcome";
      show(previousScreen && previousScreen !== screen ? previousScreen : fallback);
    } else {
      show(currentAccount ? "home" : "welcome");
    }
  });
  byId("hair-inspect")?.addEventListener("click", () => {
    if (reviewReady && !viewingHistory) show("review");
  });
  resultButton.addEventListener("click", () => {
    if (reviewReady) {
      triggerHaptic("medium");
      viewingHistory = false;
      show("results");
    }
  });

  function ensureTryonViewer() {
    const canvas = byId("hair-tryon-canvas");
    if (!canvas) return null;
    if (tryonViewer) return tryonViewer;
    try {
      tryonViewer = new MeshView(canvas, {studioPortrait: true});
      tryonDetach = tryonViewer.attachControls(canvas, {
        turntable: true,
        onChange: () => {
          byId("hair-studio-angles")?.querySelectorAll(".hair-chip").forEach(btn => btn.classList.remove("is-active"));
        },
      });
      tryonObserver = new ResizeObserver(() => {
        if (!canvas.clientWidth || !canvas.clientHeight) return;
        const scale = Math.min(3, window.devicePixelRatio || 1);
        const w = Math.max(1, Math.round(canvas.clientWidth * scale));
        const h = Math.max(1, Math.round(canvas.clientHeight * scale));
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
        tryonViewer.draw();
      });
      tryonObserver.observe(canvas);
      return tryonViewer;
    } catch {
      return null;
    }
  }

  function syncStudioUI(sceneStats, activeRec) {
    updatePalette();
    const badge = byId("hair-studio-badge");
    if (badge) {
      const facesW = sceneStats && !workspaceRoot ? bi(`${(sceneStats.faces / 10000).toFixed(1)}万面`, `${sceneStats.faces.toLocaleString()} faces`) : "";
      badge.textContent = showHairOnModel && activeRec
        ? `${activeRec.name}${facesW ? " · " + facesW : ""}`
        : `${bi("原头模预览", "Bare head")}${facesW ? " · " + facesW : ""}`;
    }
    const toggleBtn = byId("hair-toggle-hair");
    const favorite = byId("hair-studio-favorite");
    if (favorite && favorite.firstElementChild?.dataset.favoriteId !== activeRec?.id) {
      const button = favoriteButton(activeRec);
      favorite.replaceChildren(...(button ? [button] : []));
    }
    if (toggleBtn) {
      toggleBtn.setAttribute("aria-pressed", String(showHairOnModel));
      toggleBtn.textContent = showHairOnModel ? tx("隐藏发型") : tx("显示发型");
    }
    const stylesBar = byId("hair-studio-styles");
    if (stylesBar) {
      stylesBar.querySelectorAll(".hair-studio-style-btn").forEach((btn, idx) => {
        btn.classList.toggle("is-active", idx === activeStyleIndex);
        btn.setAttribute("aria-pressed", String(idx === activeStyleIndex));
      });
    }
    byId("hair-styles")?.querySelectorAll("li").forEach((li, idx) => {
      li.classList.toggle("is-trying", idx === activeStyleIndex);
    });
    const noteEl = byId("hair-studio-note");
    if (noteEl && activeRec) {
      noteEl.hidden = false;
      noteEl.replaceChildren(
        node("strong", catalogModel || tx("本次试戴")),
        document.createTextNode(" · " + (styleCopy(activeRec) || activeRec.name))
      );
    }
  }

  function renderTryonStudio({keepView = false} = {}) {
    if (screen !== "studio") return;
    if (typeof Hair3D === "undefined" || !activeRecommendations.length || !activeTryonContext) {
      return;
    }
    const mv = ensureTryonViewer();
    if (!mv) {
      setInlineFeedback(byId("hair-studio-feedback"), tx("3D 预览未能载入，请关闭后重试。"), true);
      return;
    }
    const canvas = byId("hair-tryon-canvas");
    if (canvas && canvas.clientWidth && canvas.clientHeight) {
      const scale = Math.min(3, window.devicePixelRatio || 1);
      canvas.width = Math.max(1, Math.round(canvas.clientWidth * scale));
      canvas.height = Math.max(1, Math.round(canvas.clientHeight * scale));
    }
    const rec = activeRecommendations[activeStyleIndex] || activeRecommendations[0];
    const fullStyle = enrichStyle(rec);
    const scene = Hair3D.buildScene({
      faceBuffer: activeTryonContext.faceBuffer,
      points: activeTryonContext.points,
      frontDimensions: activeTryonContext.frontDimensions,
      depthFeatures: activeTryonContext.depthFeatures,
      style: fullStyle,
      showHair: showHairOnModel,
      studioPortrait: true,
    });
    lastBuiltScene = scene;
    setInlineFeedback(byId("hair-studio-feedback"), "");
    if (typeof mv.setFaceTexture === "function") {
      mv.setFaceTexture(null, null);
    }
    mv.setAppearance({skinMode, hairColor});
    mv.loadScene(scene, {keepView});
    if (!keepView) {
      mv.setViewAngle(activeYaw, activePitch);
    }
    mv.draw();
    syncStudioUI(scene.stats, rec);
    if (!reduceMotion.matches && canvas && typeof canvas.animate === "function") {
      canvas.animate([{opacity: 0.68}, {opacity: 1}], {duration: 190, easing: "ease-out"});
    }
  }

  function openTryonStudio(idx) {
    if (idx < 0 || idx >= activeRecommendations.length) return;
    triggerHaptic("medium");
    activeStyleIndex = idx;
    showHairOnModel = true;
    activeYaw = 0;
    activePitch = -0.05;
    byId("hair-studio-angles")?.querySelectorAll(".hair-chip").forEach((el, i) => {
      el.classList.toggle("is-active", i === 0);
    });
    comparing = false;
    show("studio");
  }

  byId("hair-toggle-hair")?.addEventListener("click", () => {
    triggerHaptic("selection");
    showHairOnModel = !showHairOnModel;
    renderTryonStudio({keepView: true});
  });

  byId("hair-studio-angles")?.addEventListener("click", e => {
    const btn = e.target.closest("button[data-yaw]");
    if (!btn || !tryonViewer) return;
    triggerHaptic("selection");
    activeYaw = Number(btn.dataset.yaw) || 0;
    activePitch = Number(btn.dataset.pitch) || -0.05;
    byId("hair-studio-angles").querySelectorAll(".hair-chip").forEach(el => el.classList.toggle("is-active", el === btn));
    if (!reduceMotion.matches && typeof tryonViewer.animateToAngle === "function") {
      tryonViewer.animateToAngle(activeYaw, activePitch, 620);
    } else {
      tryonViewer.setViewAngle(activeYaw, activePitch);
      tryonViewer.draw();
    }
  });

  const palette = globalThis.StudioPalette;
  const COLOR_LABELS = Object.fromEntries(palette.hair.map(s => [s.key, bi(s.zh, s.en)]));
  const compareBlack = byId("hair-compare-black");
  let comparing = false;

  function populateSwatches(id, items, kind) {
    const row = byId(id);
    row.replaceChildren(...items.map((s, index) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "hair-dot";
      b.dataset[kind] = s.key ?? String(index);
      b.id = "hair-" + kind + "-" + b.dataset[kind];
      b.style.setProperty("--swatch", "#" + s.base);
      b.title = bi(s.zh, s.en);
      b.setAttribute("aria-label", b.title);
      // Keep a native text alternative for iOS switch/toggle representations.
      const name = document.createElement("span");
      name.className = "hair-dot-name";
      name.textContent = b.title;
      b.append(name);
      b.onclick = () => {
        if (kind === "color") hairColor = s.key;
        else skinMode = index;
        triggerHaptic("selection");
        comparing = false;
        updatePalette();
      };
      return b;
    }));
  }

  function updatePalette() {
    const actual = comparing ? "black" : hairColor;
    const color = palette.hair.find(s => s.key === actual);
    const tone = palette.tones[skinMode];
    byId("hair-shades").hidden = !showHairOnModel;
    compareBlack.disabled = hairColor === "black";
    byId("hair-color-label").textContent = tx("发色") + " · " + COLOR_LABELS[actual];
    byId("hair-tone-label").textContent = tx("自选头模底色") + " · " + bi(tone.zh, tone.en);
    byId("hair-shade-effect").textContent = bi(color.effect, color.effectEn);
    for (const el of document.querySelectorAll(".hair-palette .hair-dot")) {
      const selected = el.hasAttribute("data-skin") ? Number(el.dataset.skin) === skinMode : el.dataset.color === actual;
      el.classList.toggle("is-active", selected);
      el.setAttribute("aria-pressed", String(selected));
    }
    if (tryonViewer && screen === "studio") {
      tryonViewer.setAppearance({skinMode, hairColor: actual});
      tryonViewer.draw();
    }
  }
  populateSwatches("hair-color-dots", palette.hair, "color");
  populateSwatches("hair-skin-modes", palette.tones, "skin");
  updatePalette();

  function compare(held) {
    if (comparing === held || compareBlack.disabled) return;
    comparing = held;
    updatePalette();
  }
  compareBlack.onpointerdown = event => {
    if (event.button !== 0) return;
    compareBlack.setPointerCapture(event.pointerId);
    compare(true);
  };
  for (const name of ["pointerup", "pointercancel", "lostpointercapture", "blur"]) {
    compareBlack.addEventListener(name, () => compare(false));
  }
  window.addEventListener("blur", () => compare(false));
  compareBlack.oncontextmenu = event => event.preventDefault();
  compareBlack.onkeydown = event => {
    if (event.key === " " || event.key === "Enter") {
      event.preventDefault();
      compare(true);
    }
  };
  compareBlack.onkeyup = () => compare(false);
  // VoiceOver sends a click without synthesizing a pointer sequence.
  compareBlack.onclick = event => {
    if (!event.detail && !comparing) {
      compare(true);
      setTimeout(() => compare(false), 1100);
    }
  };

  function typedArrayToBase64(arr) {
    if (!arr) return "";
    const bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
    const chunkSize = 0x8000;
    const chunks = [];
    for (let i = 0; i < bytes.length; i += chunkSize) {
      const sub = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
      chunks.push(String.fromCharCode.apply(null, sub));
    }
    return btoa(chunks.join(""));
  }

  // Bake an offline fibre atlas for the native renderer only when a user
  // actually requests AR, an image or USDZ. Share one grayscale tile across
  // every swatch so changing a tint never regenerates geometry or texture.
  let strandAtlas;
  function nativeStrands(part) {
    const attrs = part.strandAttributes;
    if (!attrs) return null;
    const size = 512;
    if (!strandAtlas) {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = size;
      const ctx = canvas.getContext("2d");
      const image = ctx.createImageData(size, size);
      const pixels = image.data;
      let seed = 217;
      const noise = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
      for (let y = 0; y < size; y++) {
        // Mirrored mapping works for both SceneKit and RealityKit UV origins.
        const v = Math.min(y, size - 1 - y) / (size / 2 - 1);
        const density = Math.min(1, v / .43);
        for (let x = 0; x < size; x++) {
          const k = 4 * (y * size + x);
          const phase = 1.37 * x + 1.8 * Math.sin(8 * v + x * .037);
          const lum = 151 + 16 * Math.sin(phase) + 12 * Math.sin(phase * .42) + 37 * noise();
          pixels[k] = pixels[k + 1] = pixels[k + 2] = lum;
          pixels[k + 3] = 255 * (noise() < density ? 1 : density * .3);
        }
      }
      ctx.putImageData(image, 0, 0);
      strandAtlas = canvas.toDataURL("image/png");
    }
    const uv = new Float32Array(part.uvs.length);
    let hasAlpha = false;
    for (let k = 0; k < uv.length; k += 2) {
      const opacity = attrs[k * 2 + 3];
      const u = part.uvs[k], v = part.uvs[k + 1];
      const scalp = attrs[k * 2 + 2] === -1;
      uv[k] = scalp ? u : .06 + .13 * (u - Math.floor(u)) + .55 * (attrs[k * 2 + 1] - .68);
      uv[k + 1] = scalp ? .218 * opacity : .235 + .255 * v;
      if (opacity < .99) hasAlpha = true;
    }
    return {uv, texB64: strandAtlas, hasAlpha};
  }

  function encodeMeshPart(part, transformFn = null, normalTransformFn = null) {
    if (!part) return null;
    let positions = part.positions;
    let normals = part.normals;
    if (typeof transformFn === "function") {
      positions = new Float32Array(part.positions.length);
      for (let i = 0; i < part.positions.length; i += 3) {
        const tp = transformFn([part.positions[i], part.positions[i + 1], part.positions[i + 2]]);
        positions[i] = tp[0];
        positions[i + 1] = tp[1];
        positions[i + 2] = tp[2];
      }
    }
    if (typeof normalTransformFn === "function") {
      normals = new Float32Array(part.normals.length);
      for (let i = 0; i < part.normals.length; i += 3) {
        const tn = normalTransformFn([part.normals[i], part.normals[i + 1], part.normals[i + 2]]);
        normals[i] = tn[0];
        normals[i + 1] = tn[1];
        normals[i + 2] = tn[2];
      }
    }
    const nativeHair = nativeStrands(part);
    const texB64 = part.texKey && typeof Hair3DAssets !== "undefined" && Hair3DAssets.textures
      ? (Hair3DAssets.textures[part.texKey] || null)
      : null;
    return {
      posB64: typedArrayToBase64(positions),
      nrmB64: typedArrayToBase64(normals),
      uvB64: typedArrayToBase64(nativeHair?.uv ?? part.uvs),
      idxB64: typedArrayToBase64(part.indices),
      texB64: nativeHair?.texB64 ?? texB64,
      hasAlpha: nativeHair?.hasAlpha ?? Boolean(part.hasAlpha),
    };
  }

  function shrinkHeadForAROcclusion(headPart, domeCenter, insetMeters = 0.003) {
    const out = new Float32Array(headPart.positions);
    const dc = domeCenter || [0, 0.02, -0.025];
    for (let i = 0; i < out.length; i += 3) {
      const dx = out[i] - dc[0];
      const dy = out[i + 1] - dc[1];
      const dz = out[i + 2] - dc[2];
      const r = Math.hypot(dx, dy, dz);
      if (r > 0.02) {
        const scale = Math.max(0.5, (r - insetMeters) / r);
        out[i] = dc[0] + dx * scale;
        out[i + 1] = dc[1] + dy * scale;
        out[i + 2] = dc[2] + dz * scale;
      }
    }
    return {
      positions: out,
      normals: headPart.normals,
      uvs: headPart.uvs,
      indices: headPart.indices,
    };
  }

  function buildScalpPart(headPart) {
    if (!headPart || !headPart.scalpCover || !headPart.positions || !headPart.indices) return null;
    const cover = headPart.scalpCover;
    const srcPos = headPart.positions;
    const srcNrm = headPart.normals;
    const srcIdx = headPart.indices;
    const keptTris = [];
    for (let f = 0; f < srcIdx.length; f += 3) {
      const i0 = srcIdx[f], i1 = srcIdx[f + 1], i2 = srcIdx[f + 2];
      const avg = (cover[i0] + cover[i1] + cover[i2]) / 3;
      if (avg >= 0.45) {
        keptTris.push(i0, i1, i2);
      }
    }
    if (!keptTris.length) return null;

    const oldToNew = new Int32Array(srcPos.length / 3).fill(-1);
    let nv = 0;
    for (let i = 0; i < keptTris.length; i++) {
      const v = keptTris[i];
      if (oldToNew[v] < 0) oldToNew[v] = nv++;
    }

    const positions = new Float32Array(nv * 3);
    const normals = new Float32Array(nv * 3);
    const uvs = new Float32Array(nv * 2);
    const indices = new Uint32Array(keptTris.length);

    for (let v = 0; v < oldToNew.length; v++) {
      const mapped = oldToNew[v];
      if (mapped < 0) continue;
      const o = v * 3;
      const no = mapped * 3;
      const nx = srcNrm[o], ny = srcNrm[o + 1], nz = srcNrm[o + 2];
      positions[no] = srcPos[o] + nx * 0.0006;
      positions[no + 1] = srcPos[o + 1] + ny * 0.0006;
      positions[no + 2] = srcPos[o + 2] + nz * 0.0006;
      normals[no] = nx;
      normals[no + 1] = ny;
      normals[no + 2] = nz;
    }
    for (let i = 0; i < keptTris.length; i++) {
      indices[i] = oldToNew[keptTris[i]];
    }
    return {positions, normals, uvs, indices};
  }

  globalThis.receiveNativePoster = (requestId, dataUrl) => {
    const frameEl = byId("hair-poster-frame");
    if (frameEl) frameEl.classList.remove("is-rendering");
    if (!requestId || requestId !== activePosterRequestId) return;
    if (typeof dataUrl === "string" && dataUrl.startsWith("data:image/")) {
      currentPosterDataUrl = dataUrl;
      const img = byId("hair-poster-img");
      if (img) img.src = dataUrl;
      setInlineFeedback(byId("hair-poster-status"), tx("已完成 RealityKit 影棚级光影渲染（1080×1440）。"));
    } else {
      setInlineFeedback(byId("hair-poster-status"), "");
    }
  };

  function renderStudioPoster(poseMode = "hero") {
    if (!tryonViewer || typeof tryonViewer.renderPoster !== "function") return null;
    const rec = activeRecommendations[activeStyleIndex] || activeRecommendations[0];
    const yaw = poseMode === "front" ? 0 : poseMode === "current" ? tryonViewer.yaw : -0.30;
    const pitch = poseMode === "current" ? tryonViewer.pitch : -0.04;
    const styleName = showHairOnModel && rec ? rec.name : tx("原头模三维档案");
    const shapeName = currentFaceShapeName || tx("Hair X 三维测算");
    const note = styleCopy(rec);
    const colorLabel = showHairOnModel ? (COLOR_LABELS[hairColor] || "") : "";
    const dataUrl = tryonViewer.renderPoster({
      width: 1080,
      height: 1440,
      yaw,
      pitch,
      styleName,
      shapeName,
      note,
      colorLabel,
      supersample: native ? 1 : 2,
    });
    currentPosterDataUrl = dataUrl;
    const img = byId("hair-poster-img");
    if (img && dataUrl) img.src = dataUrl;

    if (native && lastBuiltScene?.parts?.head) {
      const reqId = `rk_${++posterRequestSeq}`;
      activePosterRequestId = reqId;
      const frameEl = byId("hair-poster-frame");
      if (frameEl) frameEl.classList.add("is-rendering");
      setInlineFeedback(byId("hair-poster-status"), tx("正在使用 RealityKit 渲染真实光影（1080×1440）…"));
      try {
        const scalpPart = showHairOnModel ? buildScalpPart(lastBuiltScene.parts.head) : null;
        native.postMessage({
          action: "renderPoster",
          text: JSON.stringify({
            requestId: reqId,
            head: encodeMeshPart(lastBuiltScene.parts.head),
            scalp: scalpPart ? encodeMeshPart(scalpPart) : null,
            hair: showHairOnModel && lastBuiltScene.parts.hair ? encodeMeshPart(lastBuiltScene.parts.hair) : null,
            fixedCenter: Array.from(lastBuiltScene.fixedCenter || [0, 0, 0]),
            fixedSpan: Number(lastBuiltScene.fixedSpan) || 0.24,
            yaw,
            pitch,
            skinMode,
            hairColor,
            styleName,
            shapeName,
            note,
            colorLabel,
          }),
        });
      } catch {
        if (frameEl) frameEl.classList.remove("is-rendering");
        setInlineFeedback(byId("hair-poster-status"), "");
      }
    }
    return dataUrl;
  }

  function closePosterSheet() {
    activePosterRequestId = "";
    const frameEl = byId("hair-poster-frame");
    if (frameEl) frameEl.classList.remove("is-rendering");
    const sheet = byId("hair-poster-sheet");
    if (sheet) sheet.hidden = true;
    syncWorkspace();
    setInlineFeedback(byId("hair-poster-status"), "");
  }

  byId("hair-ar-tryon")?.addEventListener("click", () => {
    if (!activeTryonContext || !activeRecommendations.length || typeof Hair3D === "undefined") return;
    if (!native) {
      triggerHaptic("light");
      setInlineFeedback(byId("hair-studio-feedback"), tx("AR 实时试戴需在 iPhone TrueDepth 相机上使用。"));
      return;
    }
    triggerHaptic("medium");
    setInlineFeedback(byId("hair-studio-feedback"), "");
    try {
      const frame = Hair3D.buildHeadFrame(
        activeTryonContext.points,
        activeTryonContext.frontDimensions,
        activeTryonContext.depthFeatures
      );
      const head = Hair3D.buildCompletedHead(
        activeTryonContext.faceBuffer,
        frame,
        activeTryonContext.points
      );
      const firstScene = lastBuiltScene || Hair3D.buildHairstyleMesh(frame, enrichStyle(activeRecommendations[0]), {head, showHair: true});
      const arT = firstScene.parts?.arTransform || {
        origin: [0, -0.012, -0.015],
        uX: [1, 0, 0],
        uY: [0, 1, 0],
        uZ: [0, 0, 1],
      };
      const posToAnchor = p => [
        arT.origin[0] + p[0] * arT.uX[0] + p[1] * arT.uY[0] + p[2] * arT.uZ[0],
        arT.origin[1] + p[0] * arT.uX[1] + p[1] * arT.uY[1] + p[2] * arT.uZ[1],
        arT.origin[2] + p[0] * arT.uX[2] + p[1] * arT.uY[2] + p[2] * arT.uZ[2],
      ];
      const nrmToAnchor = n => [
        n[0] * arT.uX[0] + n[1] * arT.uY[0] + n[2] * arT.uZ[0],
        n[0] * arT.uX[1] + n[1] * arT.uY[1] + n[2] * arT.uZ[1],
        n[0] * arT.uX[2] + n[1] * arT.uY[2] + n[2] * arT.uZ[2],
      ];

      const baseHeadPart = firstScene.parts?.head || {
        positions: head.positions,
        normals: head.normals,
        uvs: head.uvs,
        indices: head.indices,
      };
      const shrunkHead = shrinkHeadForAROcclusion(baseHeadPart, firstScene.domeCenter, 0.003);
      const occlusionHead = encodeMeshPart(shrunkHead, posToAnchor, nrmToAnchor);

      const styles = activeRecommendations.map(rec => {
        const fullStyle = enrichStyle(rec);
        const built = Hair3D.buildHairstyleMesh(frame, fullStyle, {head, showHair: true});
        return {
          id: String(rec.id || rec.name || "style"),
          name: String(rec.name || tx("推荐发型")),
          reason: styleCopy(rec),
          hair: encodeMeshPart(built.parts?.hair, posToAnchor, nrmToAnchor),
        };
      }).filter(item => item.hair);

      native.postMessage({
        action: "arTryOn",
        text: JSON.stringify({
          styles,
          occlusionHead,
          activeIndex: activeStyleIndex,
          hairColor,
        }),
      });
    } catch {
      triggerHaptic("warning");
      setInlineFeedback(byId("hair-studio-feedback"), tx("无法准备 AR 试戴网格数据。"));
    }
  });

  byId("hair-poster-usdz")?.addEventListener("click", () => {
    if (!lastBuiltScene?.parts?.head) return;
    if (!native) {
      triggerHaptic("light");
      setInlineFeedback(byId("hair-poster-status"), tx("USDZ 3D 模型导出需在 iPhone App 内使用，导出后可在微信/信息中 360° AR 查看。"));
      return;
    }
    triggerHaptic("success");
    const rec = activeRecommendations[activeStyleIndex] || activeRecommendations[0];
    const styleName = showHairOnModel && rec ? rec.name : tx("原头模");
    try {
      const scalpPart = showHairOnModel ? buildScalpPart(lastBuiltScene.parts.head) : null;
      native.postMessage({
        action: "exportUSDZ",
        text: JSON.stringify({
          head: encodeMeshPart(lastBuiltScene.parts.head),
          scalp: scalpPart ? encodeMeshPart(scalpPart) : null,
          hair: showHairOnModel && lastBuiltScene.parts.hair ? encodeMeshPart(lastBuiltScene.parts.hair) : null,
          fixedCenter: Array.from(lastBuiltScene.fixedCenter || [0, 0, 0]),
          skinMode,
          hairColor,
          styleName,
        }),
      });
      setInlineFeedback(byId("hair-poster-status"), tx("已生成 .usdz 模型并打开系统分享面板（支持 AR Quick Look）。"));
    } catch {
      triggerHaptic("warning");
      setInlineFeedback(byId("hair-poster-status"), tx("导出 USDZ 模型失败。"));
    }
  });

  byId("hair-export-poster")?.addEventListener("click", () => {
    const sheet = byId("hair-poster-sheet");
    if (!sheet) return;
    setInlineFeedback(byId("hair-poster-status"), "");
    byId("hair-poster-poses")?.querySelectorAll(".hair-chip").forEach((el, i) => {
      el.classList.toggle("is-active", i === 0);
    });
    const url = renderStudioPoster("hero");
    if (!url) {
      triggerHaptic("warning");
      return;
    }
    triggerHaptic("success");
    sheet.hidden = false;
    syncWorkspace();
  });

  byId("hair-poster-poses")?.addEventListener("click", e => {
    const btn = e.target.closest("button[data-pose]");
    if (!btn) return;
    triggerHaptic("selection");
    byId("hair-poster-poses").querySelectorAll(".hair-chip").forEach(el => el.classList.toggle("is-active", el === btn));
    setInlineFeedback(byId("hair-poster-status"), "");
    renderStudioPoster(btn.dataset.pose || "hero");
  });

  byId("hair-poster-close")?.addEventListener("click", () => {
    triggerHaptic("light");
    closePosterSheet();
  });
  byId("hair-poster-backdrop")?.addEventListener("click", () => {
    triggerHaptic("light");
    closePosterSheet();
  });

  byId("hair-poster-save")?.addEventListener("click", () => {
    if (!currentPosterDataUrl) return;
    triggerHaptic("success");
    if (native) {
      try {
        native.postMessage({action: "shareImage", text: currentPosterDataUrl});
        setInlineFeedback(byId("hair-poster-status"), tx("已打开系统保存与分享面板。"));
        return;
      } catch {}
    }
    const link = document.createElement("a");
    link.href = currentPosterDataUrl;
    link.download = `HairX-3D-${bi("定妆照", "Studio")}-${new Date().toISOString().slice(0, 10)}.jpg`;
    link.click();
    setInlineFeedback(byId("hair-poster-status"), tx("已下载 1080×1440 高清 3D 影棚定妆照。"));
  });

  function hideReport() {
    report.hidden = true;
    byId("hair-report-error").hidden = true;
    byId("hair-styles").replaceChildren();
    const margin = byId("hair-style-margin");
    if (margin) { margin.hidden = true; margin.textContent = ""; }
    const tipsEl = byId("hair-tips");
    if (tipsEl) { tipsEl.hidden = true; tipsEl.replaceChildren(); }
    const savedHint = byId("hair-saved-hint");
    if (savedHint) savedHint.hidden = true;
  }

  function depthLabel(key, value) {
    if (key === "jaw_sharpness") return value >= 0.62 ? tx("折角清晰") : value <= 0.38 ? tx("线条柔和") : tx("折角适中");
    if (key === "cheek_prominence") return value >= 0.62 ? tx("立体突出") : value <= 0.38 ? tx("过渡平缓") : tx("立体适中");
    if (key === "forehead_slope") return value >= 0.58 ? tx("略微后倾") : value <= 0.35 ? tx("垂直饱满") : tx("自然过渡");
    return value >= 0.32 ? tx("轮廓立体") : value <= 0.22 ? tx("轮廓平缓") : tx("比例均衡");
  }

  const regionButton = byId("hair-scan-regions");
  regionButton.addEventListener("click", () => {
    if (!native || !nativeScan || viewingHistory || !reviewReady || regionButton.hidden) return;
    triggerHaptic("light");
    native.postMessage({action:"regions"});
  });

  function renderRegions(result) {
    const panel=byId("hair-regions"), readings=result.regionInput || {};
    const live=Boolean(native && nativeScan && !viewingHistory && regionInput);
    panel.hidden=!live && !result.regionInput;
    if (panel.hidden) return;
    byId("hair-regions-title").textContent=bi("太阳穴与额角","Temples & hairline");
    const rows=byId("hair-region-rows");
    const part=(element,label,role)=>{
      const item=node(element,label);
      item.setAttribute("role",role);
      return item;
    };
    const header=part("div","","row");
    for (const title of [bi("部位","Area"),bi("左侧","Left"),bi("右侧","Right")]) {
      header.append(part("span",title,"columnheader"));
    }
    rows.replaceChildren(header);
    let missing=0;
    for (const kind of ["temple","corner"]) {
      const temple=kind==="temple", row=part("div","","row");
      row.append(part("span",temple ? bi("太阳穴","Temple") : bi("额角","Corner"),"rowheader"));
      for (const side of ["Left","Right"]) {
        const reading=readings[kind+side];
        const cell=part("strong","","cell");
        if (Number.isFinite(reading?.mm)) {
          const relative=reading.mm*150/result.frontDimensions.cheek;
          cell.textContent=temple
            ? (relative>4 ? bi("较内收","Hollow") : relative>1 ? bi("微内收","Slight dip") : bi("平缓","Smooth"))
            : (relative>10 ? bi("较高","Higher") : relative>3 ? bi("略高","Slight rise") :
               relative< -3 ? bi("较低","Lower") : bi("接近中部","Level"));
        } else {
          missing++;
          cell.className="unseen";
          cell.textContent=bi("未测得","Unavailable");
        }
        row.append(cell);
      }
      rows.append(row);
    }
    regionButton.hidden=!live || !missing;
    regionButton.querySelector("span").textContent=bi("补扫缺失部位","Scan missing areas");
    byId("hair-region-note").textContent=!regionButton.hidden
      ? bi("只补扫未测得的部位。也可以跳过，直接生成报告。","Only missing areas need another look. You can skip this and generate your report.")
      : bi("额角与发际线中部比较。仅使用本次测得的轮廓。","Corners are compared with the center of your hairline. Only captured areas are used.");
  }

  function renderMetricsAndShape(result) {
    renderRegions(result);
    const front = result?.frontDimensions;
    currentFaceShapeName = tx(result.faceShape?.name) ?? tx("待判断");
    byId("hair-shape").textContent = currentFaceShapeName;
    const shapeNote = byId("hair-shape-note");
    if (shapeNote) {
      const auto = result.faceShape?.automatic;
      if (auto?.ambiguous && auto.runnerUpName) {
        shapeNote.textContent = tx("同时接近 ") + tx(auto.runnerUpName);
        shapeNote.hidden = false;
      } else {
        shapeNote.textContent = "";
        shapeNote.hidden = true;
      }
    }
    byId("hair-metrics").hidden = !front;
    byId("hair-ratio-values").parentElement.hidden = !result.frontRatios;
    if (front) {
      byId("hair-metrics").replaceChildren(...[
        [tx("脸长"), "length"], [tx("颧宽"), "cheek"], [tx("额宽"), "forehead"], [tx("下颌宽"), "jaw"],
      ].map(([label, key]) => {
        const card = node("div", "");
        card.className = "metric";
        card.append(node("span", label), node("strong", front[key].toFixed(1)), node("small", result.unit));
        return card;
      }));
    }
    if (result.frontRatios) {
      byId("hair-ratio-values").replaceChildren(...[
        [tx("脸长 ÷ 颧宽"), "length_to_width"], [tx("额宽 ÷ 颧宽"), "forehead_to_cheek"],
        [tx("下颌宽 ÷ 颧宽"), "jaw_to_cheek"],
      ].map(([label, key]) => {
        const card = node("div", "");
        const value = result.frontRatios[key];
        const peak = Math.max(1, ...Object.values(result.frontRatios).filter(Number.isFinite));
        const track = document.createElement("span");
        track.className = "ratio-line";
        track.setAttribute("aria-hidden", "true");
        track.style.setProperty("--ratio", (100 * value / peak).toFixed(2) + "%");
        card.append(node("small", label), track, node("strong", value.toFixed(2)));
        return card;
      }));
    }
    const depthSection = byId("hair-depth-section");
    const depthValues = byId("hair-depth-values");
    if (depthSection && depthValues) {
      const df = result.depthFeatures;
      if (df) {
        const items = [
          [tx("下颌 3D 折角"), "jaw_sharpness"],
          [tx("颧骨立体度"), "cheek_prominence"],
          [tx("面部纵深比"), "face_depth_ratio"],
          ...(df.forehead_slope != null ? [[tx("额头倾角"), "forehead_slope"]] : []),
        ];
        depthValues.replaceChildren(...items.filter(([, key]) => Number.isFinite(df[key])).map(([label, key]) => {
          const card = node("div", "");
          card.className = "hair-depth-card";
          const val = df[key];
          card.append(node("span", label), node("strong", depthLabel(key, val)), node("small", val.toFixed(2)));
          return card;
        }));
        depthSection.hidden = false;
      } else {
        depthSection.hidden = true;
        depthValues.replaceChildren();
      }
    }
  }

  function selectTryonStyle(idx) {
    if (idx < 0 || idx >= activeRecommendations.length) return;
    activeStyleIndex = idx;
    showHairOnModel = true;
    renderTryonStudio({keepView: true});
  }

  function renderRecommendations(result, {isRestored = false} = {}) {
    const localized = HairLocale.report(result);
    const options = (localized.recommendations || []).slice(0, 3);
    activeRecommendations = options;
    activeStyleIndex = 0;

    const stylesBar = byId("hair-studio-styles");
    if (stylesBar) {
      stylesBar.replaceChildren(...options.map((style, idx) => {
        const btn = node("button", style.name);
        btn.type = "button";
        btn.className = "hair-studio-style-btn" + (idx === 0 ? " is-active" : "");
        btn.addEventListener("click", () => {
          triggerHaptic("selection");
          selectTryonStyle(idx);
        });
        return btn;
      }));
    }

    const margin = byId("hair-style-margin");
    if (margin) {
      const close = options.length >= 2 && Math.abs(options[0].score - options[1].score) <= 2;
      margin.textContent = close ? tx("前两款匹配度接近。试戴后，看看更喜欢哪种刘海和长度。") : "";
      margin.hidden = !close;
    }

    const stylesList = byId("hair-styles");
    stylesList.className = "hair-stagger";
    stylesList.replaceChildren(...options.map((style, idx) => {
      const card = node("li", "");
      const head = node("div", "");
      head.className = "style-head";
      appendPortrait(head, style);
      const title = node("div", "");
      title.className = "hair-style-title";
      const length = {short: tx("短发"), medium: tx("中发"), long: tx("长发")}[style.length];
      title.append(node("small", [tx("推荐 0") + (idx + 1), length].filter(Boolean).join(" · ")),
                   node("strong", style.name));
      head.append(title);
      const heart = favoriteButton(style);
      if (heart) head.append(heart);
      const reason = node("p", styleCopy(style));
      reason.className = "style-reason";
      card.append(head, reason);
      const guide = enrichStyle(style)?.fit;
      if (guide) {
        const tip = node("p", guide);
        tip.className = "hair-fit-note";
        card.append(tip);
      }
      if (style.brief) card.append(renderBrief({considerations: [], ...style}, false));
      const tryRow = node("div", "");
      tryRow.className = "hair-style-try-row";
      const tryBtn = document.createElement("button");
      tryBtn.type = "button";
      tryBtn.className = "hair-try-inline";
      tryBtn.append(node("span", tx("查看 3D 试戴效果")), makeChevronRight("hair-ico-sm"));
      tryBtn.addEventListener("click", () => openTryonStudio(idx));
      tryRow.append(tryBtn);
      card.append(tryRow);
      return card;
    }));

    const tipsEl = byId("hair-tips");
    if (tipsEl) {
      const tips = localized.tips || [];
      tipsEl.replaceChildren(...tips.map(t => node("li", t)));
      tipsEl.hidden = !tips.length;
    }
    const savedHint = byId("hair-saved-hint");
    if (savedHint) {
      savedHint.hidden = isRestored;
    }
    report.hidden = false;
  }

  function render(result) {
    if (viewingHistory) return;
    hideReport();
    const front = result?.frontDimensions;
    reviewReady = Boolean(front && marksReady() && nativeScan);
    resultButton.hidden = !reviewReady;
    retryButton.hidden = rescanRequired();
    byId("hair-review-title").textContent = reviewReady ? tx("扫描完成") : canRescanForehead() ? tx("还差额头") : tx("需要重新扫描");
    if (rescanRequired()) {
      byId("scan-retry-message").textContent = canRescanForehead()
        ? tx("拨开刘海，让头发和额头的交界完整露出。")
        : tx("请让发际线、双颊与下巴完整进入画面。");
    }
    byId("hair-review-note").textContent = reviewReady
      ? tx("面部轮廓与额头已采集齐全。")
      : canRescanForehead() ? tx("脸模已保留，请补扫额头完成测量。")
        : tx("请重新扫描，获取完整测量结果。");
    if (!reviewReady) {
      if (screen === "results") show("review");
      return;
    }
    renderMetricsAndShape(result);
  }

  byId("hair-generate").addEventListener("click", async () => {
    if (!reviewReady && !viewingHistory) return;
    triggerHaptic("medium");
    if (viewingHistory) return;
    const result = await calculate();
    if (screen !== "results" || !reviewReady) return;
    if (!result) {
      triggerHaptic("warning");
      byId("hair-report-error").hidden = false;
      return;
    }
    byId("hair-report-error").hidden = true;
    const meshBuf = typeof latestMeshBuffer !== "undefined" ? latestMeshBuffer : null;
    const faceTexture = typeof latestFaceTexture !== "undefined" ? latestFaceTexture : null;
    const faceUVs = typeof latestFaceUVs !== "undefined" ? latestFaceUVs : null;
    const skinTone = typeof latestSkinTone !== "undefined" ? latestSkinTone : null;
    const pts = typeof points !== "undefined" ? {...points} : null;
    activeTryonContext = {
      faceBuffer: meshBuf,
      points: pts,
      frontDimensions: result.frontDimensions || null,
      depthFeatures: result.depthFeatures || null,
      faceTexture,
      faceUVs,
      skinTone,
    };
    showHairOnModel = true;
    activeYaw = 0;
    activePitch = -0.05;
    renderRecommendations(result, {isRestored: false});

    let compactMesh = null;
    if (meshBuf && typeof Hair3D !== "undefined") {
      try {
        compactMesh = Hair3D.encodeMeshCompact(meshBuf);
      } catch {}
    }
    const saved = {
      id: String(Date.now()),
      savedAt: new Date().toISOString(),
      result: trimResultForStorage(result),
      metrics: latestOpticalMetrics ?? {},
      points: pts,
      mesh: compactMesh,
      faceTexture,
      faceUVs,
      skinTone,
    };
    historyEntries.unshift(saved);
    historyEntries = historyEntries.slice(0, 20);
    saveHistoryStore();
    renderHistoryList();
    triggerHaptic("success");
    byId("hair-styles-title").focus({preventScroll: true});
    report.scrollIntoView({behavior: reduceMotion.matches ? "instant" : "smooth", block: "start"});
  });
  byId("hair-export").addEventListener("click", () => {
    triggerHaptic("light");
    if (viewingHistory && restoredEntry && native) {
      const entry = restoredEntry;
      const current = {...HairLocale.report(entry.result), points: entry.points};
      native.postMessage({action: "share", text: JSON.stringify({
        version: 3, savedAt: entry.savedAt, current, samples: [],
      }, null, 2)});
      return;
    }
    exportReport();
  });

  function preferenceChanged() {
    if (screen !== "results") return false;
    hideReport();
    return true;
  }

  for (const group of [byId("hair-studio-angles"), byId("hair-poster-poses")]) {
    if (!group) continue;
    const syncSelection = () => group.querySelectorAll("button").forEach(button => {
      button.setAttribute("aria-pressed", String(button.classList.contains("is-active")));
    });
    new MutationObserver(syncSelection).observe(group, {subtree: true, attributes: true, attributeFilter: ["class"]});
    syncSelection();
  }

  if (!native) show(currentAccount ? "home" : "welcome");
  return {render, preferenceChanged, showScan: () => show(reviewReady ? "results" : "review")};
}
