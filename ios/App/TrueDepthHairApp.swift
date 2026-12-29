import SwiftUI
import UIKit
import WebKit

private let offlineBackground = UIColor.systemGroupedBackground

@main
struct TrueDepthHairApp: App {
    var body: some Scene {
        WindowGroup { HairXShell() }
    }
}

struct OfflineAppView: View {
    let route: WorkspaceRoute
    let onScan: (FaceScan) -> Void
    let openCamera: (HairCamera) -> Void
    @EnvironmentObject private var catalog: HairCatalog
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var title = ""
    @State private var canGoBack = false
    @State private var backStep = 0
    @State private var ready = false
    @State private var failed = false
    @State private var reload = UUID()

    init(route: WorkspaceRoute, initialScan: FaceScan?, onScan: @escaping (FaceScan) -> Void,
         openCamera: @escaping (HairCamera) -> Void) {
        self.openCamera = openCamera
        self.route = route
        self.onScan = onScan
        _latestScan = State(initialValue: initialScan)
    }

    @State private var export: ExportFile?
    @State private var exportError = false
    @State private var appearanceCount = 0
    @State private var latestScan: FaceScan?
    @State private var scanError = false

    var body: some View {
        if let page = Bundle.main.url(forResource: "Offline", withExtension: "html") {
            ZStack {
                Color(uiColor: offlineBackground).ignoresSafeArea()
                // Keep the scrolling canvas under the floating bar. Only the end of the
                // document and fixed controls need to clear the bar and the home indicator.
                GeometryReader { safe in
                    GeometryReader { canvas in
                        // Depending on the container, the same exclusion can be reported
                        // in the proposed frame and the safe-area insets. Count it once.
                        let extensionHeight = canvas.frame(in: .global).maxY - safe.frame(in: .global).maxY
                        let overlap = max(safe.safeAreaInsets.bottom, extensionHeight, 0)
                        OfflineWebView(
                            page: page, route: route.id, backStep: backStep, scan: latestScan, catalog: catalog,
                            bottomInset: overlap.rounded(.up), appearanceCount: appearanceCount,
                            onExport: exportReport,
                            onExportImage: exportImage,
                            onRenderPoster: handleRenderPoster,
                            onStartARTryOn: handleStartARTryOn,
                            onExportUSDZ: handleExportUSDZ,
                            onCapture: startCapture,
                            onScreen: { newTitle, back in
                                title = newTitle
                                canGoBack = back
                                ready = true
                            },
                            onDismiss: { dismiss() },
                            onLoadError: { failed = true },
                            onScanError: { scanError = true }
                        )
                    }
                    .ignoresSafeArea(.container, edges: .bottom)
                }
                .id(reload)
                .opacity(ready && !failed ? 1 : 0)
                .accessibilityHidden(!ready || failed)
                if failed {
                    ContentUnavailableView {
                        Label(hx("未能打开内容", "Couldn’t open this page"), systemImage: "arrow.clockwise.circle")
                    } actions: {
                        Button(hx("重新载入", "Reload")) {
                            ready = false
                            failed = false
                            backStep = 0
                            reload = UUID()
                        }
                    }
                } else if !ready {
                    ProgressView(hx("正在载入…", "Loading…"))
                }
            }
            .animation(reduceMotion ? nil : .easeOut(duration: 0.22), value: ready)
            .navigationTitle(title)
            .animation(reduceMotion ? nil : .easeOut(duration: 0.18), value: title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if canGoBack {
                    ToolbarItem(placement: .topBarLeading) {
                        Button { backStep += 1 } label: {
                            Label(hx("返回", "Back"), systemImage: "chevron.left")
                        }
                    }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button { dismiss() } label: { Label(hx("关闭", "Close"), systemImage: "xmark") }
                }
            }
            .onAppear { appearanceCount += 1 }
            .sheet(item: $export) { report in
                ShareReport(url: report.url)
                    .presentationDetents([.medium, .large])
            }
            .alert(hx("无法保存报告", "Couldn’t save the report"), isPresented: $exportError) {
                Button(hx("好", "OK"), role: .cancel) {}
            }
            .alert(hx("无法载入这次扫描", "Couldn’t load this scan"), isPresented: $scanError) {
                Button(hx("好", "OK"), role: .cancel) { if !ready { dismiss() } }
            } message: {
                Text(hx("请重新扫脸，或在「我的」中导入已有的 PLY。", "Scan again or import a PLY file from Profile."))
            }
        } else {
            ContentUnavailableView(hx("离线页面未打包", "Offline content is missing"), systemImage: "exclamationmark.triangle")
                .toolbar { Button(hx("关闭", "Close")) { dismiss() } }
        }
    }

    private func startCapture(_ kind: CaptureKind) {
        let reference = kind != .scan && latestScan?.supportsForeheadRescan == true ? latestScan : nil
        if kind == .regions {
            guard let reference, reference.hairlineCenter != nil,
                  RegionStep.next(reference.regions) != nil else { return }
        }
        let result = $latestScan
        openCamera(HairCamera(.scan(reference: reference, regionsOnly: kind == .regions) { [onScan] value in
            guard value.id != reference?.id else { return }
            result.wrappedValue = value
            onScan(value)
        }))
    }

    private func exportReport(_ text: String) {
        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
        let url = directory.appendingPathComponent(hx("发型测量报告.json", "HairX-Report.json"))
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            try Data(text.utf8).write(to: url, options: .atomic)
            export = ExportFile(url: url)
        } catch {
            exportError = true
        }
    }

    private func exportImage(_ dataURL: String) {
        let trimmed = dataURL.trimmingCharacters(in: .whitespacesAndNewlines)
        let base64Body: String
        let ext: String
        if let range = trimmed.range(of: "data:image/jpeg;base64,") {
            base64Body = String(trimmed[range.upperBound...])
            ext = "jpg"
        } else if let range = trimmed.range(of: "data:image/png;base64,") {
            base64Body = String(trimmed[range.upperBound...])
            ext = "png"
        } else {
            exportError = true
            return
        }
        guard let data = Data(base64Encoded: base64Body, options: .ignoreUnknownCharacters) else {
            exportError = true
            return
        }
        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
        let url = directory.appendingPathComponent(hx("HairX-3D-影棚定妆照.\(ext)", "HairX-Studio.\(ext)"))
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            try data.write(to: url, options: .atomic)
            export = ExportFile(url: url)
        } catch {
            exportError = true
        }
    }

    @MainActor
    private func handleRenderPoster(_ text: String, webView: WKWebView?) {
        guard let jsonData = text.data(using: .utf8),
              let req = try? JSONDecoder().decode(StudioRenderRequest.self, from: jsonData)
        else { return }
        RealityKitPosterRenderer.render(request: req) { dataUrl in
            guard let webView else { return }
            webView.callAsyncJavaScript(
                "globalThis.receiveNativePoster?.(requestId, dataUrl)",
                arguments: ["requestId": req.requestId, "dataUrl": dataUrl ?? ""],
                in: nil,
                in: .page
            ) { _ in }
        }
    }

    private func handleStartARTryOn(_ text: String) {
        guard let jsonData = text.data(using: .utf8),
              let req = try? JSONDecoder().decode(ARTryOnRequest.self, from: jsonData)
        else { return }
        openCamera(HairCamera(.tryOn(req)))
    }

    private func handleExportUSDZ(_ text: String) {
        guard let jsonData = text.data(using: .utf8),
              let req = try? JSONDecoder().decode(USDZExportRequest.self, from: jsonData),
              let url = USDZExporter.export(request: req)
        else {
            exportError = true
            return
        }
        export = ExportFile(url: url)
    }
}

private struct ExportFile: Identifiable {
    let url: URL
    var id: URL { url }
}

struct HistoryStore {
    static let maxBytes = 8 * 1024 * 1024

    private static var fileURL: URL? {
        guard let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first else {
            return nil
        }
        return support
            .appendingPathComponent("HairX", isDirectory: true)
            .appendingPathComponent("history.json", isDirectory: false)
    }

    static func load() -> String? {
        guard let url = fileURL,
              let data = try? Data(contentsOf: url),
              data.count <= maxBytes,
              (try? JSONSerialization.jsonObject(with: data)) != nil,
              let text = String(data: data, encoding: .utf8)
        else { return nil }
        return text
    }

    @discardableResult
    static func save(_ text: String) -> Bool {
        let data = Data(text.utf8)
        guard data.count <= maxBytes,
              (try? JSONSerialization.jsonObject(with: data)) != nil,
              let url = fileURL
        else { return false }
        do {
            try FileManager.default.createDirectory(
                at: url.deletingLastPathComponent(),
                withIntermediateDirectories: true
            )
            try data.write(to: url, options: .atomic)
            return true
        } catch {
            return false
        }
    }
}

struct AccountStore {
    static let maxBytes = 64 * 1024

    private static var fileURL: URL? {
        guard let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first else {
            return nil
        }
        return support
            .appendingPathComponent("HairX", isDirectory: true)
            .appendingPathComponent("account.json", isDirectory: false)
    }

    static func load() -> String? {
        guard let url = fileURL,
              let data = try? Data(contentsOf: url),
              data.count <= maxBytes,
              (try? JSONSerialization.jsonObject(with: data)) is [String: Any],
              let text = String(data: data, encoding: .utf8)
        else { return nil }
        return text
    }

    @discardableResult
    static func save(_ text: String) -> Bool {
        let data = Data(text.utf8)
        guard data.count <= maxBytes,
              (try? JSONSerialization.jsonObject(with: data)) is [String: Any],
              let url = fileURL
        else { return false }
        do {
            try FileManager.default.createDirectory(
                at: url.deletingLastPathComponent(),
                withIntermediateDirectories: true
            )
            try data.write(to: url, options: .atomic)
            return true
        } catch {
            return false
        }
    }

    static func clear() {
        guard let url = fileURL else { return }
        try? FileManager.default.removeItem(at: url)
    }
}

enum HapticEngine {
    @MainActor
    static func trigger(_ style: String) {
        guard !UserDefaults.standard.bool(forKey: "hairx.disableFeedback") else { return }
        switch style {
        case "light":
            let gen = UIImpactFeedbackGenerator(style: .light)
            gen.prepare()
            gen.impactOccurred()
        case "medium":
            let gen = UIImpactFeedbackGenerator(style: .medium)
            gen.prepare()
            gen.impactOccurred()
        case "selection":
            let gen = UISelectionFeedbackGenerator()
            gen.prepare()
            gen.selectionChanged()
        case "success":
            let gen = UINotificationFeedbackGenerator()
            gen.prepare()
            gen.notificationOccurred(.success)
        case "warning":
            let gen = UINotificationFeedbackGenerator()
            gen.prepare()
            gen.notificationOccurred(.warning)
        default:
            break
        }
    }
}

private struct ShareReport: UIViewControllerRepresentable {
    let url: URL

    func makeUIViewController(context: Context) -> UIActivityViewController {
        let controller = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        controller.completionWithItemsHandler = { _, _, _, _ in
            try? FileManager.default.removeItem(at: url.deletingLastPathComponent())
        }
        return controller
    }

    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}

// Only choices and a viewport-relative source rectangle cross this bridge.
// Anchoring a standard action sheet lets iOS provide its own glass and motion.
@MainActor
private final class HairPreferencePresenter: NSObject, WKScriptMessageHandlerWithReply,
                                             UIPopoverPresentationControllerDelegate {
    private var pending: (@MainActor @Sendable (Any?, String?) -> Void)?

    private func finish(_ index: Int) {
        let reply = pending
        pending = nil
        reply?(index, nil)
    }

    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        finish(-1)
    }

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage,
        replyHandler: @escaping @MainActor @Sendable (Any?, String?) -> Void
    ) {
        guard pending == nil, message.frameInfo.isMainFrame,
              let webView = message.webView, webView.window != nil, webView.url?.isFileURL == true,
              let data = message.body as? [String: Any],
              let title = data["title"] as? String, title.count <= 40,
              let labels = data["labels"] as? [String], (2...8).contains(labels.count),
              labels.allSatisfy({ !$0.isEmpty && $0.count <= 24 }),
              let selected = data["selected"] as? Int, labels.indices.contains(selected),
              let rect = data["anchor"] as? [Double], rect.count == 4, rect.allSatisfy({ $0.isFinite })
        else {
            replyHandler(nil, "Unavailable preference menu")
            return
        }
        var responder: UIResponder? = webView
        while let current = responder, !(current is UIViewController) { responder = current.next }
        guard let presenter = responder as? UIViewController, presenter.presentedViewController == nil,
              !presenter.isBeingDismissed else {
            replyHandler(nil, "Unavailable presenter")
            return
        }
        let bounds = webView.bounds
        let source = CGRect(x: bounds.minX + CGFloat(rect[0]) * bounds.width,
                            y: bounds.minY + CGFloat(rect[1]) * bounds.height,
                            width: CGFloat(rect[2]) * bounds.width,
                            height: CGFloat(rect[3]) * bounds.height).intersection(bounds)
        guard !source.isEmpty else {
            replyHandler(-1, nil)
            return
        }
        let sheet = UIAlertController(title: title, message: nil, preferredStyle: .actionSheet)
        for (index, label) in labels.enumerated() {
            let text = index == selected ? "✓  " + label : label
            sheet.addAction(UIAlertAction(title: text, style: .default) { [weak self] _ in
                self?.finish(index)
            })
        }
        sheet.addAction(UIAlertAction(title: hx("取消", "Cancel"), style: .cancel) { [weak self] _ in
            self?.finish(-1)
        })
        let popover = sheet.popoverPresentationController
        popover?.sourceView = webView
        popover?.sourceRect = source
        popover?.delegate = self
        sheet.presentationController?.delegate = self
        pending = replyHandler
        presenter.present(sheet, animated: true)
    }
}

struct OfflineWebView: UIViewRepresentable {
    let page: URL
    let route: String
    let backStep: Int
    let scan: FaceScan?
    let catalog: HairCatalog
    let bottomInset: CGFloat
    let appearanceCount: Int
    let onExport: (String) -> Void
    let onExportImage: (String) -> Void
    let onRenderPoster: (String, WKWebView?) -> Void
    let onStartARTryOn: (String) -> Void
    let onExportUSDZ: (String) -> Void
    let onCapture: (CaptureKind) -> Void
    let onScreen: (String, Bool) -> Void
    let onDismiss: () -> Void
    let onLoadError: () -> Void
    let onScanError: () -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(parent: self)
    }

    func makeUIView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        let localeScript = "globalThis.HairLocale = {language:'\(HairLanguage.current)'};"
        configuration.userContentController.addUserScript(
            WKUserScript(source: localeScript, injectionTime: .atDocumentStart, forMainFrameOnly: true)
        )
        configuration.userContentController.add(context.coordinator, name: "documentActions")
        configuration.userContentController.addScriptMessageHandler(
            HairPreferencePresenter(), contentWorld: .page, name: "hairPreference"
        )
        let view = WKWebView(frame: .zero, configuration: configuration)
        view.navigationDelegate = context.coordinator
        view.isOpaque = false
        view.backgroundColor = offlineBackground
        view.scrollView.backgroundColor = offlineBackground
        view.scrollView.contentInsetAdjustmentBehavior = .never
        view.scrollView.automaticallyAdjustsScrollIndicatorInsets = false
        view.loadFileURL(page, allowingReadAccessTo: page)
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {
        context.coordinator.parent = self
        context.coordinator.updateViewport(in: view)
        context.coordinator.refreshIfNeeded(in: view)
        context.coordinator.deliverScan(to: view)
        context.coordinator.goBackIfRequested(in: view)
    }

    static func dismantleUIView(_ view: WKWebView, coordinator: Coordinator) {
        view.configuration.userContentController.removeScriptMessageHandler(forName: "documentActions")
        view.configuration.userContentController.removeScriptMessageHandler(forName: "hairPreference", contentWorld: .page)
        view.navigationDelegate = nil
    }

    final class Coordinator: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
        var parent: OfflineWebView
        private var pageLoaded = false
        private var deliveredScan: UUID?
        private var handledBackStep = 0
        private var appliedInset: CGFloat?
        private var lastAppearance = 0

        func updateViewport(in view: WKWebView) {
            let scroll = view.scrollView
            let inset = max(0, parent.bottomInset - scroll.adjustedContentInset.bottom)
            if scroll.verticalScrollIndicatorInsets.bottom != parent.bottomInset {
                scroll.verticalScrollIndicatorInsets.bottom = parent.bottomInset
            }
            guard pageLoaded, appliedInset != inset else { return }
            appliedInset = inset
            view.callAsyncJavaScript(
                "document.documentElement.style.setProperty('--hair-tab-inset', bottom + 'px')",
                arguments: ["bottom": Double(inset)], in: nil, in: .page
            ) { _ in }
        }

        // Other tabs can change saved reports and favorites. Refresh those snapshots
        // without reloading the page, losing a form selection, or re-submitting a scan.
        func refreshIfNeeded(in view: WKWebView) {
            guard pageLoaded, lastAppearance != parent.appearanceCount else { return }
            lastAppearance = parent.appearanceCount
            if !parent.route.hasPrefix("style/") && parent.route != "optics" {
                deliverHistory(to: view)
            }
            view.callAsyncJavaScript(
                "globalThis.receiveHairFavorites?.(favoriteIDs)",
                arguments: ["favoriteIDs": parent.catalog.favorites.sorted()], in: nil, in: .page
            ) { _ in }
        }

        func goBackIfRequested(in webView: WKWebView) {
            guard pageLoaded, handledBackStep != parent.backStep else { return }
            handledBackStep = parent.backStep
            webView.evaluateJavaScript("globalThis.hairWorkspaceBack?.()")
        }

        init(parent: OfflineWebView) { self.parent = parent }

        func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
            pageLoaded = false
            appliedInset = nil
            deliveredScan = nil
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            var input: [String: Any] = [
                "route": parent.route,
                "historyJSON": HistoryStore.load() ?? "[]",
                "accountJSON": AccountStore.load() ?? "null",
                "favoriteIDs": parent.catalog.favorites.sorted(),
                "fittingScan": NSNull()
            ]
            if parent.route == "optics", parent.scan != nil {
                // The current scan arrives through deliverScan after the page loads.
                input["historyJSON"] = "[]"
            }
            if parent.route.hasPrefix("style/"), let scan = parent.scan {
                // A fitting needs geometry only. Opening a style never saves a report.
                input["fittingScan"] = scan.payload.filter { key, _ in
                    ["vertices", "triangles", "baseVertexCount", "baseTriangleCount", "hairlineCenter"].contains(key)
                }
                deliveredScan = scan.id
            }
            webView.callAsyncJavaScript(
                "return globalThis.openHairWorkspace(route, historyJSON, accountJSON, fittingScan, favoriteIDs)",
                arguments: input,
                in: nil, in: .page
            ) { [weak self, weak webView] result in
                guard let self, let webView else { return }
                guard case .success(let value) = result, value as? Bool == true else {
                    self.parent.onLoadError()
                    return
                }
                self.pageLoaded = true
                self.lastAppearance = self.parent.appearanceCount
                self.updateViewport(in: webView)
                self.deliverScan(to: webView)
            }
        }

        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            parent.onLoadError()
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            parent.onLoadError()
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
                     withError error: Error) {
            parent.onLoadError()
        }

        func deliverHistory(to webView: WKWebView) {
            guard pageLoaded, let historyJson = HistoryStore.load() else { return }
            webView.callAsyncJavaScript(
                "globalThis.receiveNativeHistory?.(historyJson)",
                arguments: ["historyJson": historyJson],
                in: nil,
                in: .page
            ) { _ in }
        }

        func deliverAccount(to webView: WKWebView) {
            guard pageLoaded, let accountJson = AccountStore.load() else { return }
            webView.callAsyncJavaScript(
                "globalThis.receiveNativeAccount?.(accountJson)",
                arguments: ["accountJson": accountJson],
                in: nil,
                in: .page
            ) { _ in }
        }

        func deliverScan(to webView: WKWebView) {
            guard pageLoaded, let scan = parent.scan, scan.id != deliveredScan else { return }
            deliveredScan = scan.id
            webView.callAsyncJavaScript(
                "return await globalThis.receiveNativeScan(scan)",
                arguments: ["scan": scan.payload],
                in: nil,
                in: .page
            ) { [weak self] result in
                guard let self, self.deliveredScan == scan.id else { return }
                if case .success(let accepted) = result, (accepted as? Bool) == true { return }
                self.parent.onScanError()
            }
        }

        func webView(
            _ webView: WKWebView,
            decidePolicyFor navigationAction: WKNavigationAction,
            decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
        ) {
            let destination = navigationAction.request.url
            let localPage = destination?.isFileURL == true && destination?.standardizedFileURL == parent.page.standardizedFileURL
            decisionHandler(localPage ? .allow : .cancel)
        }

        func userContentController(
            _ controller: WKUserContentController,
            didReceive message: WKScriptMessage
        ) {
            guard message.frameInfo.isMainFrame,
                  message.name == "documentActions",
                  let value = message.body as? [String: String]
            else { return }
            if value["action"] == "workspace" {
                parent.onScreen(value["title"] ?? "", value["back"] == "yes")
                return
            }
            if value["action"] == "closeWorkspace" {
                parent.onDismiss()
                return
            }
            if value["action"] == "favorite", let id = value["id"] {
                parent.catalog.toggle(id)
                message.webView?.callAsyncJavaScript(
                    "globalThis.receiveHairFavorites?.(favoriteIDs)",
                    arguments: ["favoriteIDs": parent.catalog.favorites.sorted()],
                    in: nil, in: .page
                ) { _ in }
                return
            }
            if value["action"] == "portrait", let id = value["id"],
               let image = HairPortrait.image(for: id), let bytes = image.jpegData(compressionQuality: 0.84) {
                message.webView?.callAsyncJavaScript(
                    "globalThis.showHairPortrait?.(id, data)", arguments: ["id": id, "data": bytes.base64EncodedString()],
                    in: nil, in: .page
                ) { _ in }
                return
            }
            if let action = value["action"], let kind = CaptureKind(rawValue: action) {
                parent.onCapture(kind)
                return
            }
            if value["action"] == "loadHistory" {
                if let webView = message.webView {
                    deliverHistory(to: webView)
                }
                return
            }
            if value["action"] == "loadAccount" {
                if let webView = message.webView {
                    deliverAccount(to: webView)
                }
                return
            }
            if value["action"] == "clearAccount" {
                AccountStore.clear()
                return
            }
            if value["action"] == "haptic", let style = value["style"] {
                Task { @MainActor in
                    HapticEngine.trigger(style)
                }
                return
            }
            guard let text = value["text"], text.utf8.count <= 24 * 1024 * 1024 else { return }
            switch value["action"] {
            case "copy":
                UIPasteboard.general.string = text
            case "share":
                parent.onExport(text)
            case "shareImage":
                parent.onExportImage(text)
            case "renderPoster":
                let webView = message.webView
                Task { @MainActor in
                    parent.onRenderPoster(text, webView)
                }
            case "arTryOn":
                parent.onStartARTryOn(text)
            case "exportUSDZ":
                parent.onExportUSDZ(text)
            case "saveHistory":
                HistoryStore.save(text)
            case "saveAccount":
                AccountStore.save(text)
            default:
                break
            }
        }
    }
}
