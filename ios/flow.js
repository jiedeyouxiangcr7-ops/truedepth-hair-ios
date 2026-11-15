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
    byId("hair-back-title").textContent = screen === "results" ? "扫描" : "返回";
    window.scrollTo(0, 0);
  }

  byId("hair-start").addEventListener("click", startScan);
  retryButton.addEventListener("click", startScan);
  byId("hair-open-tools").addEventListener("click", () => show("tools"));
  byId("hair-back").addEventListener("click", () => {
    show(screen === "results" ? "review" : "home");
  });
  resultButton.addEventListener("click", () => {
    if (reviewReady) show("results");
  });

  function hideReport() {
    report.hidden = true;
    byId("hair-report-error").hidden = true;
    byId("hair-styles").replaceChildren();
  }

  function render(result) {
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
    byId("hair-shape").textContent = result.faceShape?.name ?? "待判断";
    byId("hair-metrics").replaceChildren(...[
      ["脸长", "length"], ["颧宽", "cheek"], ["额宽", "forehead"], ["下颌宽", "jaw"],
    ].map(([label, key]) => {
      const card = node("div", "");
      card.className = "metric";
      card.append(node("span", label), node("strong", front[key].toFixed(1)), node("small", result.unit));
      return card;
    }));
    byId("hair-ratio-values").replaceChildren(...[
      ["脸长 ÷ 颧宽", "length_to_width"], ["额宽 ÷ 颧宽", "forehead_to_cheek"],
      ["下颌宽 ÷ 颧宽", "jaw_to_cheek"],
    ].map(([label, key]) => {
      const card = node("div", "");
      card.append(node("strong", result.frontRatios[key].toFixed(2)), node("small", label));
      return card;
    }));
  }

  byId("hair-generate").addEventListener("click", async () => {
    if (!reviewReady) return;
    const result = await calculate();
    if (screen !== "results" || !reviewReady) return;
    if (!result) {
      byId("hair-report-error").hidden = false;
      return;
    }
    byId("hair-report-error").hidden = true;
    byId("hair-styles").replaceChildren(...result.recommendations.slice(0, 3).map(style => {
      const card = node("li", "");
      const reason = node("p", style.reason);
      reason.className = "style-reason";
      card.append(node("strong", style.name), reason);
      if (style.brief) card.append(renderBrief(style, false));
      return card;
    }));
    report.hidden = false;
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
