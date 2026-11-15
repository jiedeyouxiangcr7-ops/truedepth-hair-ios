import SwiftUI
import UIKit
import WebKit

@main
struct TrueDepthHairApp: App {
    var body: some Scene {
        WindowGroup {
            OfflineAppView()
        }
    }
}

struct OfflineAppView: View {
    @State private var export: ExportFile?
    @State private var exportError = false

    var body: some View {
        if let page = Bundle.main.url(forResource: "Offline", withExtension: "html") {
            OfflineWebView(page: page, onExport: exportReport)
                .sheet(item: $export) { report in
                    ShareReport(url: report.url)
                        .presentationDetents([.medium, .large])
                }
                .alert("无法保存报告", isPresented: $exportError) {
                    Button("好", role: .cancel) {}
                }
        } else {
            ContentUnavailableView("离线页面未打包", systemImage: "exclamationmark.triangle")
        }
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
}

private struct ExportFile: Identifiable {
    let url: URL
    var id: URL { url }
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
    let onExport: (String) -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(page: page, onExport: onExport)
    }

    func makeUIView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.userContentController.add(context.coordinator, name: "documentActions")
        let view = WKWebView(frame: .zero, configuration: configuration)
        view.navigationDelegate = context.coordinator
        view.scrollView.contentInsetAdjustmentBehavior = .never
        view.loadFileURL(page, allowingReadAccessTo: page)
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {
        context.coordinator.onExport = onExport
    }

    static func dismantleUIView(_ view: WKWebView, coordinator: Coordinator) {
        view.configuration.userContentController.removeScriptMessageHandler(forName: "documentActions")
        view.navigationDelegate = nil
    }

    final class Coordinator: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
        let page: URL
        var onExport: (String) -> Void

        init(page: URL, onExport: @escaping (String) -> Void) {
            self.page = page
            self.onExport = onExport
        }

        func webView(
            _ webView: WKWebView,
            decidePolicyFor navigationAction: WKNavigationAction,
            decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
        ) {
            let destination = navigationAction.request.url
            let localPage = destination?.isFileURL == true && destination?.standardizedFileURL == page.standardizedFileURL
            decisionHandler(localPage ? .allow : .cancel)
        }

        func userContentController(
            _ controller: WKUserContentController,
            didReceive message: WKScriptMessage
        ) {
            guard message.frameInfo.isMainFrame,
                  message.name == "documentActions",
                  let value = message.body as? [String: String],
                  let text = value["text"],
                  text.utf8.count <= 8 * 1024 * 1024
            else { return }

            switch value["action"] {
            case "copy":
                UIPasteboard.general.string = text
            case "share":
                onExport(text)
            default:
                break
            }
        }
    }
}
