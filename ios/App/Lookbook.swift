import SwiftUI

struct Haircut: Decodable, Identifiable, Hashable {
    struct Brief: Decodable, Hashable {
        let front, top, sides, back, styling: String
    }

    let id, name, description, length, maintenance: String
    let brief: Brief
    var lengthTitle: String {
        switch length {
        case "short": return "短发"
        case "long": return "长发"
        default: return "中发"
        }
    }
    var effort: String {
        switch maintenance {
        case "low": return "易打理"
        case "high": return "精细造型"
        default: return "日常打理"
        }
    }
}

@MainActor
final class HairCatalog: ObservableObject {
    private static let savedKey = "hairx.favorites"
    @Published private(set) var favorites: Set<String>
    let cuts: [Haircut]

    init() {
        let source = Bundle.main.url(forResource: "hairstyles", withExtension: "json")
        let data = source.flatMap { try? Data(contentsOf: $0) }
        cuts = data.flatMap { try? JSONDecoder().decode([Haircut].self, from: $0) } ?? []
        let saved = UserDefaults.standard.stringArray(forKey: Self.savedKey) ?? []
        favorites = Set(saved).intersection(cuts.map(\.id))
    }

    func toggle(_ id: String) {
        guard cuts.contains(where: { $0.id == id }) else { return }
        if !favorites.insert(id).inserted { favorites.remove(id) }
        UserDefaults.standard.set(favorites.sorted(), forKey: Self.savedKey)
        HapticEngine.trigger("selection")
    }
}

// Each bundled 2x2 contact sheet has stable slots, independent of ranking and filter order.
enum HairPortrait {
    static let sheets = [
        ["side_part", "soft_french", "low_crew", "high_fade_buzz"],
        ["mid_fade_crew", "american_spiky", "textured_quiff", "caesar_crop"],
        ["micro_textured_fringe", "morgan_crop", "open_textured_short", "short_curly_taper"],
        ["coily_drop_fade", "japanese_perm_short", "korean_comma_part", "korean_bracket_fringe"],
        ["retro_curtain", "classic_slick_back", "vintage_pompadour", "side_part_pomade"],
        ["medium_natural_waves", "short_wolf_mullet", "medium_textured_quiff", "layered_wolf_cut"],
        ["retro_long_curtain", "mens_long_curls", "japanese_long_layers", "long_slick_half_up"]
    ]

    private static let memory = NSCache<NSString, UIImage>()
    static func image(for id: String) -> UIImage? {
        if let image = memory.object(forKey: id as NSString) { return image }
        guard let i = sheets.firstIndex(where: { $0.contains(id) }),
              let slot = sheets[i].firstIndex(of: id),
              let sheet = UIImage(named: "Look\(i + 1)")?.cgImage else { return nil }
        let w = CGFloat(sheet.width / 2), h = CGFloat(sheet.height / 2)
        let frame = CGRect(x: CGFloat(slot % 2) * w, y: CGFloat(slot / 2) * h, width: w, height: h)
        guard let part = sheet.cropping(to: frame.insetBy(dx: 3, dy: 3)) else { return nil }
        let image = UIImage(cgImage: part)
        memory.setObject(image, forKey: id as NSString)
        return image
    }
}

private struct LookPhoto: View {
    let cut: Haircut
    var body: some View {
        if let portrait = HairPortrait.image(for: cut.id) {
            Image(uiImage: portrait).resizable().scaledToFit().accessibilityHidden(true)
        } else {
            Image("Contour").resizable().aspectRatio(0.8, contentMode: .fit).accessibilityHidden(true)
        }
    }
}

struct Lookbook: View {
    @Binding var favoritesOnly: Bool
    let tryOn: (String) -> Void
    @EnvironmentObject private var catalog: HairCatalog
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var length = ""
    @State private var lowCare = false
    @State private var path: [Haircut] = []
    @Namespace private var zoom

    private var displayed: [Haircut] {
        catalog.cuts.filter { cut in
            (!favoritesOnly || catalog.favorites.contains(cut.id)) &&
            (length.isEmpty || length == cut.length) &&
            (!lowCare || cut.maintenance == "low")
        }
    }

    var body: some View {
        NavigationStack(path: $path) {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    Picker("发型长度", selection: $length) {
                        Text("全部").tag("")
                        Text("短发").tag("short")
                        Text("中发").tag("medium")
                        Text("长发").tag("long")
                    }
                    .pickerStyle(.segmented)
                    HStack {
                        Text("\(displayed.count) 款\(favoritesOnly ? "收藏" : "发型")")
                            .font(.subheadline.weight(.medium)).foregroundStyle(.secondary)
                            .contentTransition(.numericText())
                        Spacer()
                        Button { lowCare.toggle() } label: {
                            Label("易打理", systemImage: lowCare ? "checkmark.circle.fill" : "circle")
                                .font(.subheadline.weight(.medium))
                        }
                        .tint(lowCare ? HairTheme.accent : Color.secondary)
                        .accessibilityValue(lowCare ? "已选中" : "未选中")
                    }
                    .frame(minHeight: 36)
                    .padding(.vertical, -8)
                    if displayed.isEmpty {
                        ContentUnavailableView {
                            Label(favoritesOnly && catalog.favorites.isEmpty ? "还没有收藏" : "没有符合条件的发型",
                                  systemImage: favoritesOnly ? "heart" : "scissors")
                        } description: {
                            Text("打开喜欢的发型，轻点爱心即可收藏。")
                        } actions: {
                            Button("浏览全部发型") {
                                favoritesOnly = false
                                length = ""
                                lowCare = false
                            }.buttonStyle(.bordered)
                        }
                        .padding(.top, 64)
                    } else {
                        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 14, alignment: .top),
                                                 count: typeSize.isAccessibilitySize ? 1 : 2), spacing: 23) {
                            ForEach(displayed) { cut in
                                NavigationLink(value: cut) {
                                    tile(cut)
                                }
                                .buttonStyle(.plain)
                                .accessibilityIdentifier("look." + cut.id)
                                .transition(reduceMotion ? .identity : .opacity.combined(with: .scale(scale: 0.96)))
                            }
                        }
                    }
                    Text("发型图片为 AI 生成的示意图。").font(.caption).foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity).padding(.vertical)
                }
                .padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 16)
                .animation(reduceMotion ? nil : .smooth(duration: 0.32), value: displayed.map(\.id))
            }
            .navigationTitle(favoritesOnly ? "我的收藏" : "发型图鉴")
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { favoritesOnly.toggle() } label: {
                        Image(systemName: favoritesOnly ? "heart.fill" : "heart")
                            .foregroundStyle(favoritesOnly ? Color.pink : Color.primary)
                            .contentTransition(.symbolEffect(.replace))
                    }
                    .accessibilityLabel(favoritesOnly ? "查看全部发型" : "只看收藏")
                }
            }
            .navigationDestination(for: Haircut.self) { cut in
                if #available(iOS 18, *), !reduceMotion {
                    LookDetail(cut: cut, tryOn: tryOn)
                        .navigationTransition(.zoom(sourceID: cut.id, in: zoom))
                } else {
                    LookDetail(cut: cut, tryOn: tryOn)
                }
            }
        }
        .onChange(of: favoritesOnly) { _, showSaved in
            if showSaved { length = ""; lowCare = false; path = [] }
        }
    }

    private func tile(_ cut: Haircut) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Group {
                if #available(iOS 18, *), !reduceMotion {
                    LookPhoto(cut: cut).matchedTransitionSource(id: cut.id, in: zoom)
                } else {
                    LookPhoto(cut: cut)
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
            .overlay(alignment: .bottomTrailing) {
                if catalog.favorites.contains(cut.id) {
                    Image(systemName: "heart.fill").foregroundStyle(.white)
                        .shadow(color: .black.opacity(0.45), radius: 5)
                        .padding(13)
                }
            }
            .padding(.bottom, 5)
            Text(cut.name).font(.subheadline.bold()).lineLimit(2)
            Text("\(cut.lengthTitle) · \(cut.effort)").font(.caption).foregroundStyle(.secondary)
        }
        .contentShape(Rectangle())
    }
}

private struct LookDetail: View {
    let cut: Haircut
    let tryOn: (String) -> Void
    @EnvironmentObject private var catalog: HairCatalog
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    private var favorite: Bool { catalog.favorites.contains(cut.id) }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                LookPhoto(cut: cut)
                    .frame(maxWidth: 440)
                    .clipShape(RoundedRectangle(cornerRadius: 30, style: .continuous))
                    .overlay(alignment: .bottomLeading) {
                        Text("AI 发型参考").font(.caption.weight(.medium))
                            .foregroundStyle(.white).padding(18)
                    }
                VStack(alignment: .leading, spacing: 8) {
                    Text("\(cut.lengthTitle) · \(cut.effort)").font(.subheadline).foregroundStyle(.secondary)
                    Text(cut.name).font(.title.bold())
                    Text(cut.description).lineSpacing(3).foregroundStyle(.secondary)
                }
                Divider()
                Text("给理发师看").font(.title2.bold())
                detail("刘海", cut.brief.front)
                detail("头顶", cut.brief.top)
                detail("两侧", cut.brief.sides)
                detail("后区", cut.brief.back)
                detail("打理", cut.brief.styling)
            }
            .padding(.horizontal, 20)
            .padding(.bottom, 24)
        }
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.hidden, for: .tabBar)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button { catalog.toggle(cut.id) } label: {
                    Image(systemName: favorite ? "heart.fill" : "heart")
                        .foregroundStyle(favorite ? Color.pink : Color.primary)
                        .symbolEffect(.bounce, value: reduceMotion ? false : favorite)
                }
                .accessibilityIdentifier("look.favorite")
                .accessibilityLabel(favorite ? "取消收藏" : "收藏发型")
            }
        }
        .safeAreaInset(edge: .bottom) {
            Button { tryOn(cut.id) } label: {
                Label("3D 试戴", systemImage: "cube.transparent")
                    .font(.headline).frame(maxWidth: .infinity, minHeight: 28)
            }
            .primaryAction()
            .padding(.horizontal, 28).padding(.vertical, 9)
            .accessibilityIdentifier("look.tryOn")
        }
    }

    private func detail(_ title: String, _ value: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 16) {
            Text(title).font(.subheadline.bold()).foregroundStyle(.secondary).fixedSize()
            Text(value).font(.body).lineSpacing(3)
        }
    }
}
