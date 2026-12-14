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
struct HairCamera: Hashable {
    enum Mode {
        case scan(reference: FaceScan?, complete: (FaceScan) -> Void)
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
    @StateObject private var catalog = HairCatalog()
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
            .tabItem { Label("测量", systemImage: "faceid") }.tag(HairTab.measure)

            stack(.looks) {
                Lookbook(favoritesOnly: $favoritesOnly, zoom: lookZoom)
            }
            .tabItem { Label("发型", systemImage: "square.grid.2x2") }.tag(HairTab.looks)

            stack(.optical) {
                OpticalHome(hasScan: scan != nil, hasHistory: profile.count > 0,
                            open: { push(.workspace(.optics), in: .optical) },
                            capture: { startScan(in: .optical) })
                    .toolbar(.hidden, for: .navigationBar)
            }
            .tabItem { Label("眼镜", systemImage: "eyeglasses") }.tag(HairTab.optical)

            stack(.profile) {
                MyHair(profile: profile, appearance: $appearance,
                       open: { push(.workspace($0), in: .profile) },
                       favorites: { paths[.looks] = []; favoritesOnly = true; tab = .looks },
                       guide: { push(.guide, in: .profile) })
            }
            .tabItem { Label("我的", systemImage: "person.crop.circle") }.tag(HairTab.profile)
        }
        .persistentTabs()
        .tint(HairTheme.accent)
        .environmentObject(catalog)
        .preferredColorScheme(appearance == 1 ? .light : appearance == 2 ? .dark : nil)
        .onChange(of: tab) { previous, _ in
            // Keep completed pages and their scroll positions. Never leave a live camera in a hidden stack.
            if case .camera = paths[previous]?.last { paths[previous]?.removeLast() }
            reloadProfile()
        }
        .onAppear(perform: reloadProfile)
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
            .onDisappear(perform: reloadProfile)
        case .camera(let request):
            if tab == owner {
                Group {
                    switch request.mode {
                    case .scan(let reference, let complete):
                        FaceCaptureView(reference: reference) { value in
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

    private func reloadProfile() {
        Task {
            let summary = await Task.detached(priority: .utility) { LocalProfile.load() }.value
            profile = summary
        }
    }
}

// A single sheet of artwork reaches under the native tab bar. Only iOS renders the glass.
private struct CampaignArt: View {
    let asset: String
    let isActive: Bool
    var zoom: CGFloat = 1
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        GeometryReader { proxy in
            let wide = proxy.size.width / max(1, proxy.size.height) > 0.5
            let photographHeight = min(proxy.size.width * 1.5, proxy.size.height * (wide ? 0.74 : 0.76))
            let horizontal = min(proxy.size.width, photographHeight / 1.5)
            ZStack(alignment: .top) {
                HairTheme.paper
                Image(asset)
                    .resizable()
                    .scaledToFit()
                    .frame(width: horizontal)
                    .opacity(isActive || reduceMotion ? 1 : 0)
                    .mask {
                        LinearGradient(stops: [
                            .init(color: .clear, location: 0),
                            .init(color: .black, location: 0.12),
                            .init(color: .black, location: 0.68),
                            .init(color: .clear, location: asset == "Contour" ? 0.96 : 0.90)
                        ], startPoint: .top, endPoint: .bottom)
                        .mask {
                            let fade: CGFloat = asset == "Optics" ? 0.04 : 0.095
                            LinearGradient(stops: [
                                .init(color: .clear, location: 0),
                                .init(color: .black, location: fade),
                                .init(color: .black, location: 1 - fade),
                                .init(color: .clear, location: 1)
                            ], startPoint: .leading, endPoint: .trailing)
                        }
                    }
                    .scaleEffect((isActive || reduceMotion ? 1 : 0.95) * zoom)
                    .offset(y: proxy.size.height * (asset == "Contour" ? 0.067 : 0.044))
                    .animation(reduceMotion ? nil : .smooth(duration: 0.68), value: isActive)
                    .animation(reduceMotion ? nil : .spring(duration: 0.55, bounce: 0.09), value: zoom)
                LinearGradient(colors: [HairTheme.paper.opacity(0.9), HairTheme.paper.opacity(0)],
                               startPoint: .top, endPoint: .bottom)
                    .frame(height: proxy.size.height * 0.20)
            }
            .frame(width: proxy.size.width, height: proxy.size.height)
            .clipped()
        }
        .ignoresSafeArea()
        .accessibilityHidden(true)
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
    @State private var visible = false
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
                HomeHero(active: active && visible)
                    .frame(height: typeSize.isAccessibilitySize ? min(320, proxy.size.width * 0.85) : nil)
                    .padding(.top, 4)
                    .layoutPriority(-1)
                VStack(spacing: compact ? 11 : 16) {
                    VStack(spacing: 7) {
                        Text("面部测量")
                            .font(compact ? .title.bold() : .largeTitle.bold())
                            .tracking(-0.7)
                            .accessibilityAddTraits(.isHeader)
                        Text(pendingForehead ? "脸模已保留，只需补扫发际线。" : "扫描面部轮廓，找到适合你的发型。")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                            .multilineTextAlignment(.center)
                    }
                    .padding(.bottom, 4)
                    Button(action: start) {
                        Label(pendingForehead ? "继续补扫额头" : hasScan ? "重新测量" : "开始测量", systemImage: "faceid")
                            .font(.headline)
                            .frame(maxWidth: .infinity, minHeight: 28)
                    }
                    .primaryAction()
                    .accessibilityIdentifier("measure.start")
                    if hasScan {
                        Button(pendingForehead ? "查看已扫描的脸模" : "查看本次测量", action: resume).font(.subheadline.weight(.medium))
                            .frame(minHeight: 38)
                    } else {
                        Label("仅在本机处理", systemImage: "lock.fill")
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
        .onAppear { visible = true }
        .onDisappear { visible = false; expanded = false }
    }

    private var shortcuts: some View {
        HStack(spacing: 10) {
            if expanded {
                tool("questionmark", title: "扫描指南", action: guide)
                tool("clock.arrow.circlepath", title: "测量记录", action: history)
            }
            tool(expanded ? "xmark" : "ellipsis", title: expanded ? "收起" : "更多操作", key: "more",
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
    var hasScan = false
    var hasHistory = false
    var open: () -> Void = {}
    var capture: () -> Void = {}
    @State private var visible = false
    @State private var scale = 1
    @Environment(\.dynamicTypeSize) private var typeSize
    var body: some View {
        GeometryReader { proxy in
            let compact = proxy.size.height < 670
            VStack(alignment: .leading, spacing: 0) {
                HStack {
                    Text("眼镜搭配").font(.largeTitle.bold()).tracking(-0.9)
                        .accessibilityAddTraits(.isHeader)
                    Spacer()
                    Text(hasScan ? "已有扫描" : "TrueDepth").font(.caption.weight(.semibold))
                        .foregroundStyle(HairTheme.accent)
                        .padding(.horizontal, 11).padding(.vertical, 7)
                        .background(HairTheme.accent.opacity(0.10), in: Capsule())
                }
                .padding(.top, 10)
                Spacer(minLength: 10)
                VStack(alignment: .leading, spacing: compact ? 12 : 18) {
                    Text("找到适合你的镜框")
                        .font(.title2.bold())
                    Picker("镜框大小示意", selection: $scale) {
                        Text("小框").tag(0)
                        Text("中框").tag(1)
                        Text("大框").tag(2)
                    }
                    .pickerStyle(.segmented)
                    .accessibilityIdentifier("optics.scale")
                    Text("上图仅示意大小。根据面部轮廓和比例，比较三款镜框与试戴尺寸。")
                        .font(.subheadline).foregroundStyle(.secondary)
                        .lineSpacing(3).fixedSize(horizontal: false, vertical: true)
                }
                Button(action: hasScan ? open : capture) {
                    Text(hasScan ? "查看我的镜框推荐" : "扫描面部选镜框").frame(maxWidth: .infinity)
                }
                .primaryAction()
                if hasScan || hasHistory {
                    Button(hasScan ? "重新测量" : "使用最近的测量记录", action: hasScan ? capture : open)
                        .frame(minHeight: 44).frame(maxWidth: .infinity)
                }
                Spacer().frame(height: compact ? 6 : 16)
            }
            .padding(.horizontal, 24)
            .campaignLayout(size: proxy.size, largeText: typeSize.isAccessibilitySize)
            .background(CampaignArt(asset: "Optics", isActive: visible, zoom: [0.73, 0.85, 1][scale]))
        }
        .onAppear { visible = true }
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
                Text("开始之前").font(.largeTitle.bold())
                step("sun.max", "面向柔和的光线", "将 iPhone 竖直举到眼睛高度，保持自然表情。")
                step("person.crop.square", "露出完整发际线", "摘下眼镜，拨开刘海，让头发与额头的交界完整露出。")
                step("arrow.triangle.2.circlepath", "跟随提示缓慢转头", "每个角度稳定片刻。额头采集不完整时，只需补扫额头。")
            }
            .padding(26)
        }
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button("完成") { dismiss() }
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
    var name = "本地用户"
    var count = 0

    static func load() -> LocalProfile {
        var profile = LocalProfile()
        if let json = AccountStore.load(),
           let object = try? JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any],
           let name = object["displayName"] as? String, !name.isEmpty {
            profile.name = String(name.prefix(20))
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
                            Text(profile.name).font(.title3.bold()).lineLimit(1)
                            Text("本机个人资料").foregroundStyle(.secondary).font(.subheadline)
                        }
                        Spacer()
                        chevron
                    }
                    .padding(.vertical, 5).contentShape(Rectangle())
                }.buttonStyle(.plain)
            }
            Section {
                item("测量记录", icon: "clock.arrow.circlepath", value: "\(profile.count)") { open(.history) }
                item("收藏的发型", icon: "heart", value: "\(catalog.favorites.count)", action: favorites)
                item("导入与测量工具", icon: "square.and.arrow.down") { open(.tools) }
            }
            Section {
                Picker(selection: $appearance) {
                    Text("跟随系统").tag(0)
                    Text("浅色").tag(1)
                    Text("深色").tag(2)
                } label: {
                    Label("外观", systemImage: "circle.lefthalf.filled")
                }
                Toggle(isOn: Binding(get: { !disableFeedback }, set: { disableFeedback = !$0 })) {
                    Label("触感反馈", systemImage: "waveform")
                }
                item("扫描指南", icon: "questionmark.circle", action: guide)
            } footer: {
                VStack(spacing: 8) {
                    Label("扫描和发型分析均在 iPhone 上完成", systemImage: "lock.shield")
                    Text("Hair X  " + (Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? ""))
                        .font(.caption2)
                }
                .frame(maxWidth: .infinity)
                .multilineTextAlignment(.center)
                .padding(.top, 14)
            }
        }
        .navigationTitle("我的")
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
