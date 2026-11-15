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
  legacy.prepend(reviewHeading);
  legacy.querySelector(".workspace").after(reviewActions);
  legacy.before(nav);
  body.classList.add("hair-x");

  let screen;
  let returnFromTools = "home";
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
    byId("hair-back-title").textContent = screen === "results" || (screen === "tools" && returnFromTools === "results")
      ? (screen === "results" ? "扫描" : "测量结果") : "返回";
    window.scrollTo(0, 0);
  }

  function openTools() {
    returnFromTools = screen;
    show("tools");
  }

  byId("hair-start").addEventListener("click", startScan);
  retryButton.addEventListener("click", startScan);
  byId("hair-open-tools").addEventListener("click", openTools);
  byId("hair-result-tools").addEventListener("click", openTools);
  byId("hair-back").addEventListener("click", () => {
    show(screen === "results" ? "review" :
      screen === "tools" && (returnFromTools !== "results" || reviewReady) ? returnFromTools : "home");
  });
  resultButton.addEventListener("click", () => {
    if (reviewReady) show("results");
  });

  function render(result) {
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
    byId("hair-ratio").textContent = result.frontRatios.length_to_width.toFixed(2);
    byId("hair-metrics").replaceChildren(...[
      ["脸长", "length"], ["颧宽", "cheek"], ["额宽", "forehead"], ["下颌宽", "jaw"],
    ].map(([label, key]) => {
      const card = node("div", "");
      card.className = "metric";
      card.append(node("span", label), node("strong", front[key].toFixed(1)), node("small", result.unit));
      return card;
    }));
    byId("hair-styles").replaceChildren(...result.recommendations.slice(0, 3).map(style => {
      const card = node("li", "");
      const reason = node("p", style.reason);
      reason.className = "style-reason";
      card.append(node("strong", style.name), reason);
      if (style.brief) card.append(renderBrief(style, false));
      return card;
    }));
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
  return {render, showReview: () => show("review")};
}
