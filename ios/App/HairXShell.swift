import SwiftUI

enum WorkspaceRoute: Identifiable, Hashable {
    case scan, optics, history, tools, account, style(String)

    var usesCurrentScan: Bool {
        switch self {
        case .scan, .optics, .style: return true
        default: return false
        }
    }

    var id: String {
        switch self {
        case .scan: return "scan"
        case .optics: return "optics"
        case .history: return "history"
        case .tools: return "tools"
        case .account: return "auth"
        case .style(let id): return "style/" + id
        }
    }
}

enum HairTab: Hashable, CaseIterable { case measure, looks, optical, profile }

// Camera requests are short-lived. The navigation path compares identities, never face meshes.
enum CaptureKind: String { case scan, forehead, regions }

struct HairCamera: Hashable {
    enum Mode {
        case scan(reference: FaceScan?, regionsOnly: Bool = false, complete: (FaceScan) -> Void)
        case tryOn(ARTryOnRequest)
    }

    private let id = UUID()
    let mode: Mode

    init(_ mode: Mode) { self.mode = mode }
    static func == (lhs: Self, rhs: Self) -> Bool { lhs.id == rhs.id }
    func hash(into hasher: inout Hasher) { hasher.combine(id) }
}

enum HairPage: Hashable {
    case guide
    case look(Haircut)
    case workspace(WorkspaceRoute)
    case camera(HairCamera)
}

enum HairTheme {
    static let accent = Color(uiColor: UIColor { traits in
        traits.userInterfaceStyle == .dark
            ? UIColor(red: 0.44, green: 0.69, blue: 1, alpha: 1)
            : UIColor(red: 0.04, green: 0.32, blue: 0.89, alpha: 1)
    })
    static let action = Color(red: 0.045, green: 0.335, blue: 0.925)
    static let paper = Color("LaunchBackground")
}

extension View {
    @ViewBuilder func campaignLayout(size: CGSize, largeText: Bool) -> some View {
        if largeText {
            ScrollView {
                self.frame(width: size.width).frame(minHeight: size.height)
            }
        } else {
            self.frame(width: size.width, height: size.height)
        }
    }

    @ViewBuilder func persistentTabs() -> some View {
        if #available(iOS 26.0, *) {
            self.tabBarMinimizeBehavior(.never)
        } else {
            self
        }
    }

    @ViewBuilder func primaryAction() -> some View {
        if #available(iOS 26.0, *) {
            self.buttonStyle(.glassProminent).tint(HairTheme.action).controlSize(.large)
        } else {
            self.buttonStyle(.borderedProminent).tint(HairTheme.action).controlSize(.large)
                .buttonBorderShape(.capsule)
        }
    }

    @ViewBuilder func roundAction() -> some View {
        if #available(iOS 26.0, *) {
            self.glassEffect(.regular.interactive(), in: .circle)
        } else {
            self.background(.regularMaterial, in: Circle())
        }
    }

    @ViewBuilder func controlShelf() -> some View {
        if #available(iOS 26.0, *) {
            self.glassEffect(.regular, in: .rect(cornerRadius: 32))
        } else {
            self.background(.regularMaterial, in: RoundedRectangle(cornerRadius: 28))
        }
    }

    @ViewBuilder func glassGroupID(_ key: String, in namespace: Namespace.ID) -> some View {
        if #available(iOS 26.0, *) {
            self.glassEffectID(key, in: namespace)
        } else {
            self
        }
    }
}

struct HairXShell: View {
    @State private var tab: HairTab = .measure
    @State private var paths: [HairTab: [HairPage]] = [:]
    @Namespace private var lookZoom
    @State private var scan: FaceScan?
    @State private var favoritesOnly = false
    @State private var profile = LocalProfile()
    @State private var profileRevision = 0
    @StateObject private var catalog = HairCatalog()
    @AppStorage(HairLanguage.preference) private var language = "system"
    @AppStorage("hairx.appearance") private var appearance = 0
    private var pendingForehead: Bool {
        guard let scan else { return false }
        return scan.supportsForeheadRescan && scan.hairlineCenter == nil
    }

    var body: some View {
        TabView(selection: $tab) {
            stack(.measure) {
                MeasureHome(
                    active: tab == .measure && paths[.measure, default: []].isEmpty,
                    hasScan: scan != nil, pendingForehead: pendingForehead,
                    start: { startScan(in: .measure) },
                    resume: { push(.workspace(.scan), in: .measure) },
                    history: { push(.workspace(.history), in: .measure) },
                    guide: { push(.guide, in: .measure) }
                )
                .toolbar(.hidden, for: .navigationBar)
            }
            .tabItem { Label(hx("测量", "Scan"), systemImage: "faceid") }.tag(HairTab.measure)

            stack(.looks) {
                Lookbook(favoritesOnly: $favoritesOnly, zoom: lookZoom)
            }
            .tabItem { Label(hx("发型", "Styles"), systemImage: "square.grid.2x2") }.tag(HairTab.looks)

            stack(.optical) {
                OpticalHome(active: tab == .optical && paths[.optical, default: []].isEmpty,
                            hasScan: scan != nil, hasHistory: profile.count > 0,
                            open: { push(.workspace(.optics), in: .optical) },
                            capture: { startScan(in: .optical) })
                    .toolbar(.hidden, for: .navigationBar)
            }
            .tabItem { Label(hx("眼镜", "Frames"), systemImage: "eyeglasses") }.tag(HairTab.optical)

            stack(.profile) {
                MyHair(profile: profile, appearance: $appearance, language: $language,
                       open: { push(.workspace($0), in: .profile) },
                       favorites: { paths[.looks] = []; favoritesOnly = true; tab = .looks },
                       guide: { push(.guide, in: .profile) })
            }
            .tabItem { Label(hx("我的", "Profile"), systemImage: "person.crop.circle") }.tag(HairTab.profile)
        }
        .id(language)
        .environment(\.locale, Locale(identifier: HairLanguage.resolve(language)))
        .persistentTabs()
        .tint(HairTheme.accent)
        .environmentObject(catalog)
        .preferredColorScheme(appearance == 1 ? .light : appearance == 2 ? .dark : nil)
        .onChange(of: tab) { previous, _ in
            // Keep completed pages and their scroll positions. Never leave a live camera in a hidden stack.
            if case .camera = paths[previous]?.last { paths[previous]?.removeLast() }
        }
        // Only a workspace can edit account/history. Switching between
        // the home tabs shouldn't keep decoding the whole scan history.
        .task(id: profileRevision) {
            let summary = await Task.detached(priority: .utility) { LocalProfile.load() }.value
            guard !Task.isCancelled else { return }
            profile = summary
        }
    }

    private func stack<Root: View>(_ owner: HairTab, @ViewBuilder root: () -> Root) -> some View {
        let path = Binding<[HairPage]>(
            get: { paths[owner, default: []] },
            set: { paths[owner] = $0 }
        )
        return NavigationStack(path: path) {
            root()
                .navigationDestination(for: HairPage.self) { page in
                    destination(page, in: owner)
                        .toolbar(.visible, for: .navigationBar, .tabBar)
                }
        }
    }

    @ViewBuilder
    private func destination(_ page: HairPage, in owner: HairTab) -> some View {
        switch page {
        case .guide:
            ScanGuide()
                .navigationBarBackButtonHidden(true)
        case .look(let cut):
            LookDetail(cut: cut, zoom: lookZoom) { push(.workspace(.style($0)), in: owner) }
        case .workspace(let route):
            OfflineAppView(
                route: route, initialScan: route.usesCurrentScan ? scan : nil,
                onScan: { accept($0, in: owner) },
                openCamera: { push(.camera($0), in: owner) }
            )
            .navigationBarBackButtonHidden(true)
            .onDisappear { profileRevision += 1 }
        case .camera(let request):
            if tab == owner {
                Group {
                    switch request.mode {
                    case .scan(let reference, let regionsOnly, let complete):
                        FaceCaptureView(reference: reference, regionsOnly: regionsOnly) { value in
                            guard tab == owner, paths[owner]?.last == page else { return }
                            paths[owner]?.removeLast()
                            complete(value)
                        }
                    case .tryOn(let request):
                        ARHairTryOnView(request: request)
                    }
                }
                .navigationBarBackButtonHidden(true)
            }
        }
    }

    private func push(_ page: HairPage, in owner: HairTab) {
        guard owner == tab else { return }
        paths[owner, default: []].append(page)
    }

    private func startScan(in owner: HairTab) {
        let reference = owner == .measure && pendingForehead ? scan : nil
        let request = HairCamera(.scan(reference: reference) { value in
            accept(value, in: owner)
            push(.workspace(owner == .optical ? .optics : .scan), in: owner)
        })
        push(.camera(request), in: owner)
    }

    private func accept(_ value: FaceScan, in owner: HairTab) {
        scan = value
        // A fresh scan invalidates other tabs' fittings, but not a gallery detail or a history page.
        for other in HairTab.allCases where other != owner {
            if case .workspace(let route) = paths[other]?.last, route.usesCurrentScan {
                paths[other]?.removeLast()
            }
        }
    }
}

private struct MeasureHome: View {
    let active: Bool
    let hasScan: Bool
    let pendingForehead: Bool
    let start: () -> Void
    let resume: () -> Void
    let history: () -> Void
    let guide: () -> Void
    @State private var expanded = false
    @Namespace private var quickTools
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        GeometryReader { proxy in
            let compact = proxy.size.height < 670
            VStack(spacing: 0) {
                HStack {
                    Text("Hair X")
                        .font(.system(size: compact ? 31 : 36, weight: .bold))
                        .tracking(-1.5)
                        .accessibilityAddTraits(.isHeader)
                    Spacer(minLength: 6)
                    if #available(iOS 26.0, *) {
                        GlassEffectContainer(spacing: 14) { shortcuts }
                    } else {
                        shortcuts
                    }
                }
                .padding(.horizontal, 22).padding(.top, 8)
                HomeHero(active: active)
                    .frame(height: typeSize.isAccessibilitySize ? min(320, proxy.size.width * 0.85) : nil)
                    .padding(.top, 4)
                    .layoutPriority(-1)
                VStack(spacing: compact ? 11 : 16) {
                    VStack(spacing: 7) {
                        Text(hx("面部测量", "Face Scan"))
                            .font(compact ? .title.bold() : .largeTitle.bold())
                            .tracking(-0.7)
                            .accessibilityAddTraits(.isHeader)
                        Text(pendingForehead ? hx("脸模已保留，只需补扫发际线。", "Your scan is saved. Capture just the hairline.") : hx("扫描面部轮廓，找到适合你的发型。", "Scan your face to find styles that fit."))
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                            .multilineTextAlignment(.center)
                    }
                    .padding(.bottom, 4)
                    Button(action: start) {
                        Label(pendingForehead ? hx("继续补扫额头", "Finish Forehead Scan") : hasScan ? hx("重新测量", "Scan Again") : hx("开始测量", "Start Scan"), systemImage: "faceid")
                            .font(.headline)
                            .frame(maxWidth: .infinity, minHeight: 28)
                    }
                    .primaryAction()
                    .accessibilityIdentifier("measure.start")
                    if hasScan {
                        Button(pendingForehead ? hx("查看已扫描的脸模", "View Face Model") : hx("查看本次测量", "View Current Scan"), action: resume).font(.subheadline.weight(.medium))
                            .frame(minHeight: 38)
                    } else {
                        Label(hx("仅在本机处理", "Processed on this device"), systemImage: "lock.fill")
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                    }
                }
                .padding(.horizontal, compact ? 26 : 36)
                .padding(.bottom, compact ? 12 : 26)
                .padding(.top, compact ? 6 : 12)
            }
            .campaignLayout(size: proxy.size, largeText: typeSize.isAccessibilitySize)
            .background(HairTheme.paper.ignoresSafeArea())
        }
        .onDisappear { expanded = false }
    }

    private var shortcuts: some View {
        HStack(spacing: 10) {
            if expanded {
                tool("questionmark", title: hx("扫描指南", "Scan Guide"), action: guide)
                tool("clock.arrow.circlepath", title: hx("测量记录", "Scan History"), action: history)
            }
            tool(expanded ? "xmark" : "ellipsis", title: expanded ? hx("收起", "Collapse") : hx("更多操作", "More actions"), key: "more",
                 action: toggleTools)
        }
    }

    private func tool(_ symbol: String, title: String, key: String? = nil,
                      action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: 18, weight: .semibold))
                .contentTransition(.symbolEffect(.replace))
                .frame(width: 44, height: 44)
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .roundAction()
        .glassGroupID(key ?? symbol, in: quickTools)
        .accessibilityLabel(title)
    }

    private func toggleTools() {
        withAnimation(reduceMotion ? nil : .spring(duration: 0.42, bounce: 0.13)) { expanded.toggle() }
    }
}

private struct OpticalHome: View {
    var active = true
    var hasScan = false
    var hasHistory = false
    var open: () -> Void = {}
    var capture: () -> Void = {}
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        GeometryReader { proxy in
            let compact = proxy.size.height < 670
            VStack(spacing: 0) {
                HStack {
                    Text(hx("眼镜搭配", "Eyewear"))
                        .font(.system(size: compact ? 31 : 34, weight: .bold))
                        .tracking(-0.9)
                        .accessibilityAddTraits(.isHeader)
                    Spacer(minLength: 8)
                    Text(hasScan ? hx("已有扫描", "Scan ready") : "TrueDepth")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(HairTheme.accent)
                        .padding(.horizontal, 11).padding(.vertical, 7)
                        .background(HairTheme.accent.opacity(0.10), in: Capsule())
                }
                .padding(.horizontal, 22).padding(.top, 8)
                HomeHero(active: active, presentation: .eyewear)
                    .frame(height: typeSize.isAccessibilitySize ? min(320, proxy.size.width * 0.85) : nil)
                    .padding(.top, compact ? 18 : 20)
                    .layoutPriority(-1)
                VStack(spacing: compact ? 10 : 16) {
                    VStack(spacing: 7) {
                        Text(hx("找到适合你的镜框", "Find Your Frames"))
                            .font(compact ? .title2.bold() : .title.bold())
                            .tracking(-0.7)
                            .accessibilityAddTraits(.isHeader)
                        Text(hx("根据面部比例，从 48 款镜框中为你推荐 3 款。", "Get 3 picks from 48 frames based on your proportions."))
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .multilineTextAlignment(.center)
                    .padding(.bottom, compact ? 0 : 4)
                    Button(action: hasScan ? open : capture) {
                        Label(hasScan ? hx("查看我的镜框推荐", "See My Frames") : hx("扫描面部选镜框", "Scan for Frames"), systemImage: "eyeglasses")
                            .font(.headline)
                            .frame(maxWidth: .infinity, minHeight: 28)
                    }
                    .primaryAction()
                    if hasScan || hasHistory {
                        Button(hasScan ? hx("重新测量", "Scan Again") : hx("使用最近的测量记录", "Use Last Scan"), action: hasScan ? capture : open)
                            .font(.subheadline.weight(.medium))
                            .frame(minHeight: 38).frame(maxWidth: .infinity)
                    }
                }
                .padding(.horizontal, compact ? 24 : 34)
                .padding(.bottom, compact ? 24 : 36)
                .padding(.top, compact ? 16 : 22)
            }
            .campaignLayout(size: proxy.size, largeText: typeSize.isAccessibilitySize)
            .background(HairTheme.paper.ignoresSafeArea())
        }
    }
}

private struct ScanGuide: View {
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 32) {
                Image(systemName: "faceid")
                    .font(.system(size: 60, weight: .light))
                    .foregroundStyle(HairTheme.accent)
                    .accessibilityHidden(true)
                Text(hx("开始之前", "Before You Scan")).font(.largeTitle.bold())
                step("sun.max", hx("面向柔和的光线", "Face soft light"), hx("将 iPhone 竖直举到眼睛高度，保持自然表情。", "Hold your iPhone upright at eye level. Relax your face."))
                step("person.crop.square", hx("露出完整发际线", "Show your hairline"), hx("摘下眼镜，拨开刘海，让头发与额头的交界完整露出。", "Remove your glasses and sweep your hair back so the full hairline is visible."))
                step("arrow.triangle.2.circlepath", hx("跟随提示缓慢转头", "Turn slowly as directed"), hx("每个角度稳定片刻。额头采集不完整时，只需补扫额头。", "Pause briefly at each angle. If the forehead is missing, you can rescan just that area."))
            }
            .padding(26)
        }
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button(hx("完成", "Done")) { dismiss() }
            }
        }
        .navigationBarTitleDisplayMode(.inline)
    }

    private func step(_ icon: String, _ title: String, _ text: String) -> some View {
        HStack(alignment: .top, spacing: 16) {
            Image(systemName: icon).font(.title2).foregroundStyle(HairTheme.accent).frame(width: 30)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 7) {
                Text(title).font(.headline)
                Text(text).font(.body).foregroundStyle(.secondary).lineSpacing(3)
            }
        }
    }
}

private struct LocalProfile: Sendable {
    var name: String?
    var guestNumber: String?
    var displayName: String {
        if let guestNumber { return hx("游客 ", "Guest ") + guestNumber }
        return name ?? hx("本地用户", "Local user")
    }
    var count = 0

    static func load() -> LocalProfile {
        var profile = LocalProfile()
        if let json = AccountStore.load(),
           let object = try? JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any],
           let name = object["displayName"] as? String, !name.isEmpty {
            profile.name = String(name.prefix(20))
            if let id = object["id"] as? String, id.hasPrefix("guest_") {
                let number = String(id.dropFirst(6))
                if number.count == 4, number.allSatisfy(\.isNumber),
                   name == "游客 " + number || name == "Guest " + number {
                    profile.guestNumber = number
                }
            }
        }
        if let json = HistoryStore.load(),
           let entries = try? JSONSerialization.jsonObject(with: Data(json.utf8)) as? [[String: Any]] {
            profile.count = entries.filter { $0["result"] != nil }.prefix(20).count
        }
        return profile
    }
}

private struct MyHair: View {
    let profile: LocalProfile
    @Binding var appearance: Int
    @Binding var language: String
    let open: (WorkspaceRoute) -> Void
    let favorites: () -> Void
    let guide: () -> Void
    @EnvironmentObject private var catalog: HairCatalog
    @AppStorage("hairx.disableFeedback") private var disableFeedback = false

    var body: some View {
        List {
            Section {
                Button { open(.account) } label: {
                    HStack(spacing: 16) {
                        Image("Contour").resizable().scaledToFill()
                            .frame(width: 65, height: 65).clipShape(Circle()).accessibilityHidden(true)
                        VStack(alignment: .leading, spacing: 4) {
                            Text(profile.displayName).font(.title3.bold()).lineLimit(1)
                            Text(hx("本机个人资料", "On-device profile")).foregroundStyle(.secondary).font(.subheadline)
                        }
                        Spacer()
                        chevron
                    }
                    .padding(.vertical, 5).contentShape(Rectangle())
                }.buttonStyle(.plain)
            }
            Section {
                item(hx("测量记录", "Scan History"), icon: "clock.arrow.circlepath", value: "\(profile.count)") { open(.history) }
                item(hx("收藏的发型", "Saved Styles"), icon: "heart", value: "\(catalog.favorites.count)", action: favorites)
                item(hx("导入与测量工具", "Import & Measure"), icon: "square.and.arrow.down") { open(.tools) }
            }
            Section {
                Picker(selection: $language) {
                    Text(hx("跟随系统", "System")).tag("system")
                    Text(verbatim: "简体中文").tag("zh-Hans")
                    Text(verbatim: "English").tag("en")
                } label: {
                    Label(hx("语言", "Language"), systemImage: "globe")
                }
                .accessibilityIdentifier("settings.language")
                Picker(selection: $appearance) {
                    Text(hx("跟随系统", "System")).tag(0)
                    Text(hx("浅色", "Light")).tag(1)
                    Text(hx("深色", "Dark")).tag(2)
                } label: {
                    Label(hx("外观", "Appearance"), systemImage: "circle.lefthalf.filled")
                }
                Toggle(isOn: Binding(get: { !disableFeedback }, set: { disableFeedback = !$0 })) {
                    Label(hx("触感反馈", "Haptics"), systemImage: "waveform")
                }
                item(hx("扫描指南", "Scan Guide"), icon: "questionmark.circle", action: guide)
            } footer: {
                VStack(spacing: 8) {
                    Label(hx("扫描和发型分析均在 iPhone 上完成", "Scans and style matching run on this iPhone."), systemImage: "lock.shield")
                    Text("Hair X  " + (Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? ""))
                        .font(.caption2)
                }
                .frame(maxWidth: .infinity)
                .multilineTextAlignment(.center)
                .padding(.top, 14)
            }
        }
        .navigationTitle(hx("我的", "Profile"))
    }

    private var chevron: some View {
        Image(systemName: "chevron.right").font(.footnote.bold()).foregroundStyle(.tertiary)
    }

    private func item(_ text: String, icon: String, value: String? = nil,
                      action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack {
                Label(text, systemImage: icon)
                Spacer()
                if let value { Text(value).foregroundStyle(.secondary).monospacedDigit() }
                chevron
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .frame(minHeight: 32)
    }
}

#if targetEnvironment(simulator)
#Preview("Hair X") { HairXShell() }
#Preview("眼镜搭配") { OpticalHome() }
#Preview("图鉴试戴") {
    NavigationStack {
        OfflineAppView(route: .style("korean_comma_part"), initialScan: nil, onScan: { _ in }, openCamera: { _ in })
            .environmentObject(HairCatalog())
    }
}
#endif
