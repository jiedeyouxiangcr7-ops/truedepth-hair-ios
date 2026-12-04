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
  const preferencesPanel = legacy.querySelector(".preferences");
  const originalPreferencesContainer = preferencesPanel.parentElement;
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

  const HISTORY_KEY = "hairx_history_v2";
  const ACCOUNT_KEY = "hairx_account_v1";
  let screen = "welcome";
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
  let welcomeAmbientCtrl = null;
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
      faceShape: result.faceShape ?? null,
      recommendations: (result.recommendations || []).slice(0, 3),
      tips: result.tips || [],
      preferences: result.preferences || null,
    };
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
      summaryEl.textContent = `本机已保存 ${count} 条测量记录`;
    }
  }

  function resetClearConfirm() {
    if (clearConfirmTimer) {
      clearTimeout(clearConfirmTimer);
      clearConfirmTimer = null;
    }
    if (clearHistoryBtn) {
      clearHistoryBtn.classList.remove("confirming");
      clearHistoryBtn.textContent = "清空全部";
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
      const shapeName = entry.result?.faceShape?.name || "面部测量";
      const shapeTag = node("span", shapeName);
      shapeTag.className = "hair-tag";
      badges.append(shapeTag);
      if (entry.mesh) {
        const meshTag = node("span", "3D 头模");
        meshTag.className = "hair-tag is-3d";
        badges.append(meshTag);
      }
      const dateStr = entry.savedAt ? entry.savedAt.slice(0, 16).replace("T", " ") : "";
      const dateEl = node("span", dateStr);
      dateEl.className = "hair-history-date";
      top.append(badges, dateEl);

      const front = entry.result?.frontDimensions;
      const unit = entry.result?.unit || "mm";
      const dimsText = front
        ? `脸长 ${front.length.toFixed(0)} · 颧宽 ${front.cheek.toFixed(0)} · 额宽 ${front.forehead.toFixed(0)} · 下颌 ${front.jaw.toFixed(0)} ${unit}`
        : `颧宽 ${(entry.result?.dimensions?.cheek ?? 0).toFixed(0)} ${unit}`;
      const dimsEl = node("div", dimsText);
      dimsEl.className = "hair-history-dims";

      const stylesRow = node("div", "");
      stylesRow.className = "hair-history-styles";
      for (const rec of (entry.result?.recommendations || []).slice(0, 3)) {
        const chip = node("span", rec.name);
        chip.className = "hair-history-style-chip";
        stylesRow.append(chip);
      }

      const footer = node("div", "");
      footer.className = "hair-history-footer";
      const openBtn = document.createElement("button");
      openBtn.type = "button";
      openBtn.className = "hair-history-open";
      openBtn.append(
        node("span", entry.mesh ? "查看报告与 3D 试戴" : "查看报告与头模试戴"),
        makeChevronRight("hair-ico-sm")
      );
      openBtn.addEventListener("click", () => {
        triggerHaptic("light");
        openHistoryEntry(entry);
      });

      const delBtn = node("button", "删除");
      delBtn.type = "button";
      delBtn.className = "hair-history-del";
      delBtn.addEventListener("click", () => {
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
    let decodedBuffer = null;
    if (entry.mesh && typeof Hair3D !== "undefined") {
      try {
        decodedBuffer = Hair3D.decodeMeshCompact(entry.mesh);
      } catch {}
    }
    activeTryonContext = {
      faceBuffer: decodedBuffer,
      points: entry.points || null,
      frontDimensions: entry.result.frontDimensions || null,
      depthFeatures: entry.result.depthFeatures || null,
      faceTexture: entry.faceTexture || null,
      faceUVs: entry.faceUVs || null,
      skinTone: entry.skinTone || null,
    };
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
      clearHistoryBtn.textContent = "确认清空？";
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
    const rawName = typeof raw.displayName === "string" ? raw.displayName.trim().slice(0, 20) : "";
    const shortId = Math.floor(1000 + Math.random() * 9000);
    return {
      id: typeof raw.id === "string" && raw.id ? raw.id.slice(0, 32) : `guest_${shortId}`,
      provider: "guest",
      displayName: rawName || `游客 ${shortId}`,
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
      logoutBtn.textContent = "退出游客身份";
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
      item.label.textContent = signedIn ? currentAccount.displayName : "游客登录";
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
      avatar.textContent = currentAccount.displayName.slice(0, 1).toUpperCase() || "游";
    }
    const nameEl = byId("hair-auth-name");
    if (nameEl) nameEl.textContent = currentAccount.displayName;
    const metaEl = byId("hair-auth-meta");
    if (metaEl) {
      const timeStr = currentAccount.loginAt ? currentAccount.loginAt.slice(0, 16).replace("T", " ") : "";
      metaEl.textContent = `ID ${currentAccount.id}${timeStr ? " · 登录于 " + timeStr : ""}`;
    }
    const nickInput = byId("hair-auth-nickname");
    if (nickInput && document.activeElement !== nickInput) {
      nickInput.value = currentAccount.displayName;
    }
    const summaryEl = byId("hair-auth-history-summary");
    if (summaryEl) {
      summaryEl.textContent = `本机已保存 ${historyEntries.length} 条测量记录`;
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
      displayName: `游客 ${shortId}`,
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
    show("home");
  });

  byId("hair-auth-save-name")?.addEventListener("click", () => {
    if (!currentAccount) return;
    const nickInput = byId("hair-auth-nickname");
    const profileMsg = byId("hair-auth-profile-msg");
    const nextName = (nickInput?.value || "").trim().slice(0, 20);
    if (!nextName) {
      triggerHaptic("warning");
      setInlineFeedback(profileMsg, "昵称不能为空", true);
      nickInput?.focus();
      return;
    }
    currentAccount.displayName = nextName;
    saveAccountStore();
    triggerHaptic("success");
    setInlineFeedback(profileMsg, "昵称已更新并保存在本机。");
  });

  logoutBtn?.addEventListener("click", () => {
    if (!currentAccount) return;
    if (!logoutBtn.classList.contains("confirming")) {
      triggerHaptic("warning");
      logoutBtn.classList.add("confirming");
      logoutBtn.textContent = "确认退出？";
      logoutConfirmTimer = setTimeout(resetLogoutConfirm, 3000);
      return;
    }
    triggerHaptic("medium");
    resetLogoutConfirm();
    currentAccount = null;
    saveAccountStore();
    show("welcome");
  });

  const NAV_TITLES = {
    studio: "3D 试戴预览",
  };

  function show(next, {restoreScroll = false} = {}) {
    if (screen === "results" && next === "studio") {
      resultsScrollY = window.scrollY;
    }
    if (next !== "history" && next !== "auth" && next !== "studio" && screen !== next) {
      previousScreen = screen;
    }
    if (screen === "auth" && next !== "auth") {
      resetLogoutConfirm();
    }
    screen = next;
    body.dataset.hairScreen = screen;
    if (welcome) welcome.hidden = screen !== "welcome";
    home.hidden = screen !== "home";
    nav.hidden = screen === "welcome" || screen === "home";
    if (historyView) historyView.hidden = screen !== "history";
    if (authView) authView.hidden = screen !== "auth";
    if (studioView) studioView.hidden = screen !== "studio";
    legacy.hidden = screen !== "review" && screen !== "tools";
    reviewHeading.hidden = screen !== "review";
    reviewActions.hidden = screen !== "review";
    results.hidden = screen !== "results";
    if (navHistoryBtn) navHistoryBtn.hidden = screen === "history";
    if (navAuthBtn) navAuthBtn.hidden = screen === "auth";

    if (screen === "results") byId("hair-preferences").append(preferencesPanel);
    else originalPreferencesContainer.prepend(preferencesPanel);

    const navTitleEl = byId("hair-nav-title");
    if (navTitleEl) navTitleEl.textContent = NAV_TITLES[screen] || "";

    byId("hair-back-title").textContent = screen === "studio"
      ? "报告"
      : screen === "results"
        ? (viewingHistory ? "历史记录" : "扫描")
        : "返回";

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

    welcomeAmbientCtrl?.setActive(screen === "welcome");
    if (screen === "studio") {
      requestAnimationFrame(() => renderTryonStudio({keepView: true}));
    }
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
      tryonViewer = new MeshView(canvas);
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
    const badge = byId("hair-studio-badge");
    if (badge) {
      const facesW = sceneStats ? `${(sceneStats.faces / 10000).toFixed(1)}万面` : "";
      badge.textContent = showHairOnModel && activeRec
        ? `${activeRec.name}${facesW ? " · " + facesW : ""}`
        : `原头模预览${facesW ? " · " + facesW : ""}`;
    }
    const toggleBtn = byId("hair-toggle-hair");
    if (toggleBtn) {
      toggleBtn.setAttribute("aria-pressed", String(showHairOnModel));
      toggleBtn.textContent = showHairOnModel ? "仅看原头模" : "佩戴匹配发型";
    }
    const stylesBar = byId("hair-studio-styles");
    if (stylesBar) {
      stylesBar.querySelectorAll(".hair-studio-style-btn").forEach((btn, idx) => {
        btn.classList.toggle("is-active", idx === activeStyleIndex);
      });
    }
    byId("hair-styles")?.querySelectorAll("li").forEach((li, idx) => {
      li.classList.toggle("is-trying", idx === activeStyleIndex);
    });
    const noteEl = byId("hair-studio-note");
    if (noteEl && activeRec) {
      noteEl.hidden = false;
      noteEl.replaceChildren(
        document.createTextNode("当前试戴："),
        node("strong", activeRec.name),
        document.createTextNode(activeRec.reason ? ` — ${activeRec.reason}` : "")
      );
    }
  }

  function renderTryonStudio({keepView = false} = {}) {
    if (screen !== "studio") return;
    if (typeof Hair3D === "undefined" || !activeRecommendations.length || !activeTryonContext) {
      return;
    }
    const mv = ensureTryonViewer();
    if (!mv) return;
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
    const skinWrap = byId("hair-skin-modes");
    if (skinWrap) {
      skinWrap.dataset.index = String(skinMode);
      skinWrap.querySelectorAll(".hair-seg").forEach(el => {
        el.classList.toggle("is-active", Number(el.dataset.skin) === skinMode);
      });
    }
    show("studio");
    requestAnimationFrame(() => renderTryonStudio({keepView: false}));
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
    if (typeof tryonViewer.animateToAngle === "function") {
      tryonViewer.animateToAngle(activeYaw, activePitch, 620);
    } else {
      tryonViewer.setViewAngle(activeYaw, activePitch);
      tryonViewer.draw();
    }
  });

  byId("hair-skin-modes")?.addEventListener("click", e => {
    const btn = e.target.closest("button[data-skin]");
    if (!btn) return;
    triggerHaptic("selection");
    skinMode = Number(btn.dataset.skin) === 1 ? 1 : 0;
    const skinWrap = byId("hair-skin-modes");
    if (skinWrap) skinWrap.dataset.index = String(skinMode);
    skinWrap?.querySelectorAll(".hair-seg").forEach(el => el.classList.toggle("is-active", el === btn));
    if (tryonViewer) {
      tryonViewer.setAppearance({skinMode, hairColor});
      tryonViewer.draw();
    }
  });

  byId("hair-color-dots")?.addEventListener("click", e => {
    const btn = e.target.closest("button[data-color]");
    if (!btn) return;
    triggerHaptic("selection");
    hairColor = btn.dataset.color || "black";
    byId("hair-color-dots").querySelectorAll(".hair-dot").forEach(el => el.classList.toggle("is-active", el === btn));
    if (tryonViewer) {
      tryonViewer.setAppearance({skinMode, hairColor});
      tryonViewer.draw();
    }
  });

  const COLOR_LABELS = {black: "自然乌黑", espresso: "深咖棕", ash: "冷灰棕"};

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
    const texB64 = part.texKey && typeof Hair3DAssets !== "undefined" && Hair3DAssets.textures
      ? (Hair3DAssets.textures[part.texKey] || null)
      : null;
    return {
      posB64: typedArrayToBase64(positions),
      nrmB64: typedArrayToBase64(normals),
      uvB64: typedArrayToBase64(part.uvs),
      idxB64: typedArrayToBase64(part.indices),
      texB64,
      hasAlpha: Boolean(part.hasAlpha),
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
      setInlineFeedback(byId("hair-poster-status"), "已完成 RealityKit 影棚级光影渲染（1080×1440）。");
    } else {
      setInlineFeedback(byId("hair-poster-status"), "");
    }
  };

  function renderStudioPoster(poseMode = "hero") {
    if (!tryonViewer || typeof tryonViewer.renderPoster !== "function") return null;
    const rec = activeRecommendations[activeStyleIndex] || activeRecommendations[0];
    const yaw = poseMode === "front" ? 0 : poseMode === "current" ? tryonViewer.yaw : -0.30;
    const pitch = poseMode === "current" ? tryonViewer.pitch : -0.04;
    const styleName = showHairOnModel && rec ? rec.name : "原头模三维档案";
    const shapeName = currentFaceShapeName || "Hair X 三维测算";
    const note = rec?.reason || "";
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
      setInlineFeedback(byId("hair-poster-status"), "正在使用 RealityKit 渲染真实光影（1080×1440）…");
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
    setInlineFeedback(byId("hair-poster-status"), "");
  }

  byId("hair-ar-tryon")?.addEventListener("click", () => {
    if (!activeTryonContext || !activeRecommendations.length || typeof Hair3D === "undefined") return;
    if (!native) {
      triggerHaptic("light");
      setInlineFeedback(byId("hair-studio-feedback"), "AR 实时试戴需在 iPhone TrueDepth 相机上使用。");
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
          name: String(rec.name || "推荐发型"),
          reason: String(rec.reason || ""),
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
      setInlineFeedback(byId("hair-studio-feedback"), "无法准备 AR 试戴网格数据。");
    }
  });

  byId("hair-poster-usdz")?.addEventListener("click", () => {
    if (!lastBuiltScene?.parts?.head) return;
    if (!native) {
      triggerHaptic("light");
      setInlineFeedback(byId("hair-poster-status"), "USDZ 3D 模型导出需在 iPhone App 内使用，导出后可在微信/信息中 360° AR 查看。");
      return;
    }
    triggerHaptic("success");
    const rec = activeRecommendations[activeStyleIndex] || activeRecommendations[0];
    const styleName = showHairOnModel && rec ? rec.name : "原头模";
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
      setInlineFeedback(byId("hair-poster-status"), "已生成 .usdz 模型并打开系统分享面板（支持 AR Quick Look）。");
    } catch {
      triggerHaptic("warning");
      setInlineFeedback(byId("hair-poster-status"), "导出 USDZ 模型失败。");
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
        setInlineFeedback(byId("hair-poster-status"), "已打开系统保存与分享面板。");
        return;
      } catch {}
    }
    const link = document.createElement("a");
    link.href = currentPosterDataUrl;
    link.download = `HairX-3D-定妆照-${new Date().toISOString().slice(0, 10)}.jpg`;
    link.click();
    setInlineFeedback(byId("hair-poster-status"), "已下载 1080×1440 高清 3D 影棚定妆照。");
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
    if (key === "jaw_sharpness") return value >= 0.62 ? "折角清晰" : value <= 0.38 ? "线条柔和" : "折角适中";
    if (key === "cheek_prominence") return value >= 0.62 ? "立体突出" : value <= 0.38 ? "过渡平缓" : "立体适中";
    if (key === "forehead_slope") return value >= 0.58 ? "略微后倾" : value <= 0.35 ? "垂直饱满" : "自然过渡";
    return value >= 0.32 ? "轮廓立体" : value <= 0.22 ? "轮廓平缓" : "比例均衡";
  }

  function renderMetricsAndShape(result) {
    const front = result?.frontDimensions;
    currentFaceShapeName = result.faceShape?.name ?? "待判断";
    byId("hair-shape").textContent = currentFaceShapeName;
    const shapeNote = byId("hair-shape-note");
    if (shapeNote) {
      const auto = result.faceShape?.automatic;
      if (auto?.ambiguous && auto.runnerUpName) {
        shapeNote.textContent = "同时接近 " + auto.runnerUpName;
        shapeNote.hidden = false;
      } else {
        shapeNote.textContent = "";
        shapeNote.hidden = true;
      }
    }
    if (front) {
      byId("hair-metrics").replaceChildren(...[
        ["脸长", "length"], ["颧宽", "cheek"], ["额宽", "forehead"], ["下颌宽", "jaw"],
      ].map(([label, key]) => {
        const card = node("div", "");
        card.className = "metric";
        card.append(node("span", label), node("strong", front[key].toFixed(1)), node("small", result.unit));
        return card;
      }));
    }
    if (result.frontRatios) {
      byId("hair-ratio-values").replaceChildren(...[
        ["脸长 ÷ 颧宽", "length_to_width"], ["额宽 ÷ 颧宽", "forehead_to_cheek"],
        ["下颌宽 ÷ 颧宽", "jaw_to_cheek"],
      ].map(([label, key]) => {
        const card = node("div", "");
        card.append(node("strong", result.frontRatios[key].toFixed(2)), node("small", label));
        return card;
      }));
    }
    const depthSection = byId("hair-depth-section");
    const depthValues = byId("hair-depth-values");
    if (depthSection && depthValues) {
      const df = result.depthFeatures;
      if (df) {
        const items = [
          ["下颌 3D 折角", "jaw_sharpness"],
          ["颧骨立体度", "cheek_prominence"],
          ["面部纵深比", "face_depth_ratio"],
          ...(df.forehead_slope != null ? [["额头倾角", "forehead_slope"]] : []),
        ];
        depthValues.replaceChildren(...items.map(([label, key]) => {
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
    const options = result.recommendations.slice(0, 3);
    activeRecommendations = options;
    activeStyleIndex = 0;

    const stylesBar = byId("hair-studio-styles");
    if (stylesBar) {
      stylesBar.replaceChildren(...options.map((style, idx) => {
        const btn = node("button", `${idx + 1}. ${style.name}`);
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
      const close = options.length >= 2 && options[0].score - options[1].score <= 2;
      margin.textContent = close ? "前两款匹配分接近，可以按你平时想留的长度或刘海方向选。" : "";
      margin.hidden = !close;
    }

    const stylesList = byId("hair-styles");
    stylesList.className = "hair-stagger";
    stylesList.replaceChildren(...options.map((style, idx) => {
      const card = node("li", "");
      const head = node("div", "");
      head.className = "style-head";
      if (typeof renderSketch === "function") head.append(renderSketch(style.sketch || style.family));
      head.append(node("strong", `${idx + 1}. ${style.name}`));
      const reason = node("p", style.reason);
      reason.className = "style-reason";
      card.append(head, reason);
      if (style.brief) card.append(renderBrief(style, false));
      const tryRow = node("div", "");
      tryRow.className = "hair-style-try-row";
      const tryBtn = document.createElement("button");
      tryBtn.type = "button";
      tryBtn.className = "hair-try-inline";
      tryBtn.append(node("span", "查看 3D 试戴效果"), makeChevronRight("hair-ico-sm"));
      tryBtn.addEventListener("click", () => openTryonStudio(idx));
      tryRow.append(tryBtn);
      card.append(tryRow);
      return card;
    }));

    const tipsEl = byId("hair-tips");
    if (tipsEl) {
      const tips = result.tips || [];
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
    byId("hair-review-note").textContent = reviewReady
      ? "面部轮廓与额头已采集齐全。"
      : canRescanForehead() ? "脸模已保留，请补扫额头完成测量。"
        : "请重新扫描，获取完整测量结果。";
    if (!reviewReady) {
      if (screen === "results") show("review");
      return;
    }
    renderMetricsAndShape(result);
  }

  byId("hair-generate").addEventListener("click", async () => {
    if (!reviewReady && !viewingHistory) return;
    triggerHaptic("medium");
    if (viewingHistory) {
      viewingHistory = false;
      if (!reviewReady) return;
    }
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
    report.scrollIntoView({behavior: "smooth", block: "start"});
  });
  byId("hair-export").addEventListener("click", () => {
    triggerHaptic("light");
    exportReport();
  });

  function preferenceChanged() {
    if (screen !== "results") return false;
    hideReport();
    return true;
  }

  function initStagePreview(canvasId, {baseYaw = -0.34, basePitch = -0.07, ambient = false} = {}) {
    const canvas = byId(canvasId);
    if (!canvas) return null;
    try {
      const preview = new MeshView(canvas);
      if (typeof Hair3D !== "undefined") {
        const heroStyle = (typeof bundledStyles !== "undefined" && Array.isArray(bundledStyles) &&
          (bundledStyles.find(s => s.id === "soft_french") || bundledStyles[0])) || {
          id: "soft_french", family: "crop", sketch: "crop", length: "short", fringe: "covered", sides: "short",
          traits: {top: 0.28, forehead: 0.78, jaw: 0.22},
        };
        const heroScene = Hair3D.buildScene({
          faceBuffer: null,
          points: null,
          frontDimensions: {length: 204, cheek: 144, forehead: 128, jaw: 115},
          depthFeatures: {jaw_sharpness: 0.56, cheek_prominence: 0.52, forehead_slope: 0.38, face_depth_ratio: 0.28},
          style: heroStyle,
          showHair: true,
        });
        preview.setAppearance({skinMode: 1, hairColor: "black"});
        preview.loadScene(heroScene);
        preview.setViewAngle(baseYaw, basePitch);
      } else {
        preview.load(offline.demoMesh());
        preview.rotate(1, -0.27);
        preview.rotate(0, -0.08);
      }
      let userTouched = false;
      preview.attachControls(canvas, {
        turntable: true,
        onChange: () => { userTouched = true; },
      });
      new ResizeObserver(() => {
        if (!canvas.clientWidth || !canvas.clientHeight) return;
        const scale = Math.min(3, window.devicePixelRatio || 1);
        canvas.width = Math.max(1, Math.round(canvas.clientWidth * scale));
        canvas.height = Math.max(1, Math.round(canvas.clientHeight * scale));
        preview.draw();
      }).observe(canvas);

      if (!ambient) return {setActive() {}};

      let raf = null;
      let active = false;
      const startTime = performance.now();
      const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
      const tick = now => {
        if (!active || userTouched || reduced) {
          raf = null;
          return;
        }
        const elapsed = (now - startTime) * 0.001;
        preview.setViewAngle(baseYaw + Math.sin(elapsed * 0.45) * 0.32, basePitch);
        preview.draw();
        raf = requestAnimationFrame(tick);
      };
      return {
        setActive(nextActive) {
          active = Boolean(nextActive);
          if (active && !userTouched && !reduced && raf == null && typeof Hair3D !== "undefined") {
            raf = requestAnimationFrame(tick);
          } else if (!active && raf != null) {
            cancelAnimationFrame(raf);
            raf = null;
          }
        },
      };
    } catch {
      if (canvas.parentElement) canvas.parentElement.hidden = true;
      return null;
    }
  }

  welcomeAmbientCtrl = initStagePreview("hair-welcome-hero", {baseYaw: -0.24, basePitch: -0.06, ambient: true});
  initStagePreview("hair-hero", {baseYaw: -0.34, basePitch: -0.07, ambient: false});

  show(currentAccount ? "home" : "welcome");
  return {render, preferenceChanged, showScan: () => show(reviewReady ? "results" : "review")};
}
