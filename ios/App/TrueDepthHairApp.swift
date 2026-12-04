import SwiftUI
import UIKit
import WebKit

private let offlineBackground = UIColor(red: 244/255, green: 242/255, blue: 238/255, alpha: 1)

@main
struct TrueDepthHairApp: App {
    var body: some Scene {
        WindowGroup {
            OfflineAppView()
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(Color(uiColor: offlineBackground).ignoresSafeArea())
                .preferredColorScheme(.light)
        }
    }
}

struct OfflineAppView: View {
    @State private var export: ExportFile?
    @State private var exportError = false
    @State private var captureRequest: CaptureRequest?
    @State private var arRequest: ARTryOnRequest?
    @State private var latestScan: FaceScan?
    @State private var scanError = false

    var body: some View {
        if let page = Bundle.main.url(forResource: "Offline", withExtension: "html") {
            OfflineWebView(
                page: page,
                scan: latestScan,
                onExport: exportReport,
                onExportImage: exportImage,
                onRenderPoster: handleRenderPoster,
                onStartARTryOn: handleStartARTryOn,
                onExportUSDZ: handleExportUSDZ,
                onCapture: startCapture,
                onScanError: { scanError = true }
            )
                .fullScreenCover(item: $captureRequest) { request in
                    FaceCaptureView(reference: request.reference) { latestScan = $0 }
                }
                .fullScreenCover(item: $arRequest) { request in
                    ARHairTryOnView(request: request)
                }
                .sheet(item: $export) { report in
                    ShareReport(url: report.url)
                        .presentationDetents([.medium, .large])
                }
                .alert("无法保存报告", isPresented: $exportError) {
                    Button("好", role: .cancel) {}
                }
                .alert("无法载入这次扫描", isPresented: $scanError) {
                    Button("好", role: .cancel) {}
                } message: {
                    Text("请重新扫脸，或导入现有的 PLY。")
                }
        } else {
            ContentUnavailableView("离线页面未打包", systemImage: "exclamationmark.triangle")
        }
    }

    private func startCapture(foreheadOnly: Bool) {
        let reference = foreheadOnly && latestScan?.supportsForeheadRescan == true ? latestScan : nil
        captureRequest = CaptureRequest(reference: reference)
    }

    private func exportReport(_ text: String) {
        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
        let url = directory.appendingPathComponent("发型测量报告.json")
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
        let url = directory.appendingPathComponent("HairX-3D-影棚定妆照.\(ext)")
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
        arRequest = req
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

private struct CaptureRequest: Identifiable {
    let id = UUID()
    let reference: FaceScan?
}

private struct ExportFile: Identifiable {
    let url: URL
    var id: URL { url }
}

private struct HistoryStore {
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

private struct AccountStore {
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

private enum HapticEngine {
    @MainActor
    static func trigger(_ style: String) {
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

struct OfflineWebView: UIViewRepresentable {
    let page: URL
    let scan: FaceScan?
    let onExport: (String) -> Void
    let onExportImage: (String) -> Void
    let onRenderPoster: (String, WKWebView?) -> Void
    let onStartARTryOn: (String) -> Void
    let onExportUSDZ: (String) -> Void
    let onCapture: (Bool) -> Void
    let onScanError: () -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(parent: self)
    }

    func makeUIView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.userContentController.add(context.coordinator, name: "documentActions")
        let view = WKWebView(frame: .zero, configuration: configuration)
        view.navigationDelegate = context.coordinator
        view.isOpaque = false
        view.backgroundColor = offlineBackground
        view.scrollView.backgroundColor = offlineBackground
        view.scrollView.contentInsetAdjustmentBehavior = .never
        view.loadFileURL(page, allowingReadAccessTo: page)
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {
        context.coordinator.parent = self
        context.coordinator.deliverScan(to: view)
    }

    static func dismantleUIView(_ view: WKWebView, coordinator: Coordinator) {
        view.configuration.userContentController.removeScriptMessageHandler(forName: "documentActions")
        view.navigationDelegate = nil
    }

    final class Coordinator: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
        var parent: OfflineWebView
        private var pageLoaded = false
        private var deliveredScan: UUID?

        init(parent: OfflineWebView) { self.parent = parent }

        func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
            pageLoaded = false
            deliveredScan = nil
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            pageLoaded = true
            deliverScan(to: webView)
            deliverHistory(to: webView)
            deliverAccount(to: webView)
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
            if value["action"] == "scan" || value["action"] == "forehead" {
                parent.onCapture(value["action"] == "forehead")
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
