function createHairFlow(startScan) {
  const body = document.body;
  const legacy = document.querySelector("main.container");
  const home = byId("hair-home");
  const nav = byId("hair-nav");
  const reviewHeading = byId("hair-review-heading");
  const reviewActions = byId("hair-review-actions");
  const results = byId("hair-results");
  const resultButton = byId("hair-show-results");
  const retryButton = byId("hair-scan-again");
  const preferencesPanel = legacy.querySelector(".preferences");
  const originalPreferencesContainer = preferencesPanel.parentElement;
  const report = byId("hair-report");
  legacy.prepend(reviewHeading);
  legacy.querySelector(".workspace").after(reviewActions);
  legacy.before(nav);
  body.classList.add("hair-x");

  let screen;
  let reviewReady = false;
  let viewingHistory = false;
  let historyEntries = [];

  function saveHistoryStore() {
    if (!native) return;
    try {
      native.postMessage({action: "saveHistory", text: JSON.stringify(historyEntries.slice(0, 20))});
    } catch {}
  }

  function renderHistoryList() {
    const section = byId("hair-history-section");
    const list = byId("hair-history-list");
    if (!section || !list) return;
    section.hidden = !historyEntries.length;
    list.replaceChildren(...historyEntries.map((entry, idx) => {
      const li = node("li", "");
      const openBtn = node("button", "");
      openBtn.type = "button";
      openBtn.className = "hair-history-open";
      const dateStr = entry.savedAt ? entry.savedAt.slice(0, 16).replace("T", " ") : "";
      const topName = entry.result?.recommendations?.[0]?.name || "发型报告";
      const shapeName = entry.result?.faceShape?.name || "面部测量";
      openBtn.append(node("strong", shapeName + " · " + topName), node("small", dateStr));
      openBtn.addEventListener("click", () => openHistoryEntry(entry));
      const delBtn = node("button", "删除");
      delBtn.type = "button";
      delBtn.className = "hair-history-del";
      delBtn.addEventListener("click", () => {
        historyEntries.splice(idx, 1);
        saveHistoryStore();
        renderHistoryList();
      });
      li.append(openBtn, delBtn);
      return li;
    }));
  }

  function openHistoryEntry(entry) {
    if (!entry?.result) return;
    viewingHistory = true;
    renderMetricsAndShape(entry.result);
    renderRecommendations(entry.result);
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

  byId("hair-clear-history")?.addEventListener("click", () => {
    historyEntries = [];
    saveHistoryStore();
    renderHistoryList();
  });

  function show(next) {
    screen = next;
    body.dataset.hairScreen = screen;
    home.hidden = screen !== "home";
    nav.hidden = screen === "home";
    legacy.hidden = screen !== "review" && screen !== "tools";
    reviewHeading.hidden = screen !== "review";
    reviewActions.hidden = screen !== "review";
    results.hidden = screen !== "results";
    if (screen === "results") byId("hair-preferences").append(preferencesPanel);
    else originalPreferencesContainer.prepend(preferencesPanel);
    byId("hair-back-title").textContent = screen === "results" ? (viewingHistory ? "首页" : "扫描") : "返回";
    window.scrollTo(0, 0);
  }

  byId("hair-start").addEventListener("click", () => { viewingHistory = false; startScan(); });
  retryButton.addEventListener("click", () => { viewingHistory = false; startScan(); });
  byId("hair-open-tools").addEventListener("click", () => { viewingHistory = false; show("tools"); });
  byId("hair-back").addEventListener("click", () => {
    if (screen === "results") {
      if (viewingHistory) { viewingHistory = false; show("home"); }
      else show("review");
    } else {
      show("home");
    }
  });
  resultButton.addEventListener("click", () => {
    if (reviewReady) { viewingHistory = false; show("results"); }
  });

  function hideReport() {
    report.hidden = true;
    byId("hair-report-error").hidden = true;
    byId("hair-styles").replaceChildren();
    const margin = byId("hair-style-margin");
    if (margin) { margin.hidden = true; margin.textContent = ""; }
    const tipsEl = byId("hair-tips");
    if (tipsEl) { tipsEl.hidden = true; tipsEl.replaceChildren(); }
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

  function renderRecommendations(result) {
    const options = result.recommendations.slice(0, 3);
    const margin = byId("hair-style-margin");
    if (margin) {
      const close = options.length >= 2 && options[0].score - options[1].score <= 2;
      margin.textContent = close ? "前两款匹配分接近，可以按你平时想留的长度或刘海方向选。" : "";
      margin.hidden = !close;
    }
    byId("hair-styles").replaceChildren(...options.map(style => {
      const card = node("li", "");
      const head = node("div", "");
      head.className = "style-head";
      if (typeof renderSketch === "function") head.append(renderSketch(style.sketch || style.family));
      head.append(node("strong", style.name));
      const reason = node("p", style.reason);
      reason.className = "style-reason";
      card.append(head, reason);
      if (style.brief) card.append(renderBrief(style, false));
      return card;
    }));
    const tipsEl = byId("hair-tips");
    if (tipsEl) {
      const tips = result.tips || [];
      tipsEl.replaceChildren(...tips.map(t => node("li", t)));
      tipsEl.hidden = !tips.length;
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
    renderRecommendations(result);
    const saved = {id: String(Date.now()), savedAt: new Date().toISOString(), result};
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
    preview.load(offline.demoMesh());
    preview.rotate(1, -0.27);
    preview.rotate(0, -0.08);
    new ResizeObserver(() => {
      if (!canvas.clientWidth || !canvas.clientHeight) return;
      const scale = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(canvas.clientWidth * scale);
      canvas.height = Math.round(canvas.clientHeight * scale);
      preview.draw();
    }).observe(canvas);
  } catch {
    canvas.parentElement.hidden = true;
  }
  return {render, preferenceChanged, showScan: () => show(reviewReady ? "results" : "review")};
}
