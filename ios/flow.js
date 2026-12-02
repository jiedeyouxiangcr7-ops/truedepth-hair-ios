function createHairFlow(startScan) {
  const body = document.body;
  const legacy = document.querySelector("main.container");
  const home = byId("hair-home");
  const nav = byId("hair-nav");
  const historyView = byId("hair-history-view");
  const reviewHeading = byId("hair-review-heading");
  const reviewActions = byId("hair-review-actions");
  const results = byId("hair-results");
  const resultButton = byId("hair-show-results");
  const retryButton = byId("hair-scan-again");
  const preferencesPanel = legacy.querySelector(".preferences");
  const originalPreferencesContainer = preferencesPanel.parentElement;
  const report = byId("hair-report");
  const navHistoryBtn = byId("hair-nav-history");
  const clearHistoryBtn = byId("hair-clear-history");
  legacy.prepend(reviewHeading);
  legacy.querySelector(".workspace").after(reviewActions);
  legacy.before(nav);
  nav.after(historyView);
  body.classList.add("hair-x");

  const HISTORY_KEY = "hairx_history_v2";
  let screen = "home";
  let previousScreen = "home";
  let reviewReady = false;
  let viewingHistory = false;
  let historyEntries = [];
  let clearConfirmTimer = null;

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
      const openBtn = node("button", entry.mesh ? "查看报告与 3D 试戴 ›" : "查看报告与头模试戴 ›");
      openBtn.type = "button";
      openBtn.className = "hair-history-open";
      openBtn.addEventListener("click", () => openHistoryEntry(entry));

      const delBtn = node("button", "删除");
      delBtn.type = "button";
      delBtn.className = "hair-history-del";
      delBtn.addEventListener("click", () => {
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
      clearHistoryBtn.classList.add("confirming");
      clearHistoryBtn.textContent = "确认清空？";
      clearConfirmTimer = setTimeout(resetClearConfirm, 3000);
      return;
    }
    historyEntries = [];
    saveHistoryStore();
    renderHistoryList();
  });

  function show(next) {
    if (next !== "history" && screen !== next) {
      previousScreen = screen;
    }
    screen = next;
    body.dataset.hairScreen = screen;
    home.hidden = screen !== "home";
    nav.hidden = screen === "home";
    if (historyView) historyView.hidden = screen !== "history";
    legacy.hidden = screen !== "review" && screen !== "tools";
    reviewHeading.hidden = screen !== "review";
    reviewActions.hidden = screen !== "review";
    results.hidden = screen !== "results";
    if (navHistoryBtn) navHistoryBtn.hidden = screen === "history";
    if (screen === "results") byId("hair-preferences").append(preferencesPanel);
    else originalPreferencesContainer.prepend(preferencesPanel);
    byId("hair-back-title").textContent = screen === "results"
      ? (viewingHistory ? "历史记录" : "扫描")
      : "返回";
    window.scrollTo(0, 0);
    if (screen === "results" && !report.hidden) {
      requestAnimationFrame(() => renderTryonStudio({keepView: true}));
    }
  }

  byId("hair-start").addEventListener("click", () => { viewingHistory = false; startScan(); });
  byId("hair-history-start")?.addEventListener("click", () => { viewingHistory = false; startScan(); });
  retryButton.addEventListener("click", () => { viewingHistory = false; startScan(); });
  byId("hair-open-tools").addEventListener("click", () => { viewingHistory = false; show("tools"); });
  byId("hair-open-history")?.addEventListener("click", () => { renderHistoryList(); show("history"); });
  navHistoryBtn?.addEventListener("click", () => { renderHistoryList(); show("history"); });
  byId("hair-back").addEventListener("click", () => {
    if (screen === "results") {
      if (viewingHistory) {
        viewingHistory = false;
        show("history");
      } else {
        show("review");
      }
    } else if (screen === "history") {
      show(previousScreen && previousScreen !== "history" ? previousScreen : "home");
    } else {
      show("home");
    }
  });
  resultButton.addEventListener("click", () => {
    if (reviewReady) { viewingHistory = false; show("results"); }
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
  }

  function renderTryonStudio({keepView = false} = {}) {
    const studio = byId("hair-3d-studio");
    if (!studio) return;
    if (typeof Hair3D === "undefined" || !activeRecommendations.length || !activeTryonContext) {
      studio.hidden = true;
      return;
    }
    const mv = ensureTryonViewer();
    if (!mv) {
      studio.hidden = true;
      return;
    }
    studio.hidden = false;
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
    mv.setAppearance({skinMode, hairColor});
    mv.loadScene(scene, {keepView});
    if (!keepView) {
      mv.setViewAngle(activeYaw, activePitch);
    }
    mv.draw();
    syncStudioUI(scene.stats, rec);
  }

  byId("hair-toggle-hair")?.addEventListener("click", () => {
    showHairOnModel = !showHairOnModel;
    renderTryonStudio({keepView: true});
  });

  byId("hair-studio-angles")?.addEventListener("click", e => {
    const btn = e.target.closest("button[data-yaw]");
    if (!btn || !tryonViewer) return;
    activeYaw = Number(btn.dataset.yaw) || 0;
    activePitch = Number(btn.dataset.pitch) || -0.05;
    byId("hair-studio-angles").querySelectorAll(".hair-chip").forEach(el => el.classList.toggle("is-active", el === btn));
    tryonViewer.setViewAngle(activeYaw, activePitch);
    tryonViewer.draw();
  });

  byId("hair-skin-modes")?.addEventListener("click", e => {
    const btn = e.target.closest("button[data-skin]");
    if (!btn) return;
    skinMode = Number(btn.dataset.skin) === 1 ? 1 : 0;
    byId("hair-skin-modes").querySelectorAll(".hair-seg").forEach(el => el.classList.toggle("is-active", el === btn));
    if (tryonViewer) {
      tryonViewer.setAppearance({skinMode, hairColor});
      tryonViewer.draw();
    }
  });

  byId("hair-color-dots")?.addEventListener("click", e => {
    const btn = e.target.closest("button[data-color]");
    if (!btn) return;
    hairColor = btn.dataset.color || "black";
    byId("hair-color-dots").querySelectorAll(".hair-dot").forEach(el => el.classList.toggle("is-active", el === btn));
    if (tryonViewer) {
      tryonViewer.setAppearance({skinMode, hairColor});
      tryonViewer.draw();
    }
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
    const studio = byId("hair-3d-studio");
    if (studio) studio.hidden = true;
  }

  function depthLabel(key, value) {
    if (key === "jaw_sharpness") return value >= 0.62 ? "折角清晰" : value <= 0.38 ? "线条柔和" : "折角适中";
    if (key === "cheek_prominence") return value >= 0.62 ? "立体突出" : value <= 0.38 ? "过渡平缓" : "立体适中";
    if (key === "forehead_slope") return value >= 0.58 ? "略微后倾" : value <= 0.35 ? "垂直饱满" : "自然过渡";
    return value >= 0.32 ? "轮廓立体" : value <= 0.22 ? "轮廓平缓" : "比例均衡";
  }

  function renderMetricsAndShape(result) {
    const front = result?.frontDimensions;
    byId("hair-shape").textContent = result.faceShape?.name ?? "待判断";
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

  function selectTryonStyle(idx, scrollToStudio = false) {
    if (idx < 0 || idx >= activeRecommendations.length) return;
    activeStyleIndex = idx;
    showHairOnModel = true;
    renderTryonStudio({keepView: true});
    if (scrollToStudio) {
      byId("hair-3d-studio")?.scrollIntoView({behavior: "smooth", block: "nearest"});
    }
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
        btn.addEventListener("click", () => selectTryonStyle(idx));
        return btn;
      }));
    }

    const margin = byId("hair-style-margin");
    if (margin) {
      const close = options.length >= 2 && options[0].score - options[1].score <= 2;
      margin.textContent = close ? "前两款匹配分接近，可以按你平时想留的长度或刘海方向选。" : "";
      margin.hidden = !close;
    }

    byId("hair-styles").replaceChildren(...options.map((style, idx) => {
      const card = node("li", "");
      if (idx === 0) card.classList.add("is-trying");
      const head = node("div", "");
      head.className = "style-head";
      if (typeof renderSketch === "function") head.append(renderSketch(style.sketch || style.family));
      head.append(node("strong", style.name));
      const reason = node("p", style.reason);
      reason.className = "style-reason";
      const tryRow = node("div", "");
      tryRow.className = "hair-style-try-row";
      const tryBtn = node("button", "在 3D 头模试戴");
      tryBtn.type = "button";
      tryBtn.className = "hair-try-inline";
      tryBtn.addEventListener("click", () => selectTryonStyle(idx, true));
      tryRow.append(tryBtn);
      card.append(head, reason, tryRow);
      if (style.brief) card.append(renderBrief(style, false));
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
    renderTryonStudio({keepView: false});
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
    if (viewingHistory) {
      viewingHistory = false;
      if (!reviewReady) return;
    }
    const result = await calculate();
    if (screen !== "results" || !reviewReady) return;
    if (!result) {
      byId("hair-report-error").hidden = false;
      return;
    }
    byId("hair-report-error").hidden = true;
    const meshBuf = typeof latestMeshBuffer !== "undefined" ? latestMeshBuffer : null;
    const pts = typeof points !== "undefined" ? {...points} : null;
    activeTryonContext = {
      faceBuffer: meshBuf,
      points: pts,
      frontDimensions: result.frontDimensions || null,
      depthFeatures: result.depthFeatures || null,
    };
    showHairOnModel = true;
    activeYaw = 0;
    activePitch = -0.05;
    byId("hair-studio-angles")?.querySelectorAll(".hair-chip").forEach((el, i) => {
      el.classList.toggle("is-active", i === 0);
    });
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
    };
    historyEntries.unshift(saved);
    historyEntries = historyEntries.slice(0, 20);
    saveHistoryStore();
    renderHistoryList();
    byId("hair-styles-title").focus({preventScroll: true});
    report.scrollIntoView({block: "start"});
  });
  byId("hair-export").addEventListener("click", exportReport);

  function preferenceChanged() {
    if (screen !== "results") return false;
    hideReport();
    return true;
  }

  show("home");
  const canvas = byId("hair-hero");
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
      preview.setViewAngle(-0.34, -0.07);
    } else {
      preview.load(offline.demoMesh());
      preview.rotate(1, -0.27);
      preview.rotate(0, -0.08);
    }
    preview.attachControls(canvas, {turntable: true});
    new ResizeObserver(() => {
      if (!canvas.clientWidth || !canvas.clientHeight) return;
      const scale = Math.min(3, window.devicePixelRatio || 1);
      canvas.width = Math.round(canvas.clientWidth * scale);
      canvas.height = Math.round(canvas.clientHeight * scale);
      preview.draw();
    }).observe(canvas);
  } catch {
    canvas.parentElement.hidden = true;
  }
  return {render, preferenceChanged, showScan: () => show(reviewReady ? "results" : "review")};
}
