import SwiftUI

struct Haircut: Decodable, Identifiable, Hashable {
    struct Brief: Decodable, Hashable {
        let front, top, sides, back, styling: String
    }

    struct Translation: Decodable, Hashable {
        let name, description: String
        let brief: Brief
        let fit: String?
    }

    private enum CodingKeys: String, CodingKey {
        case id, length, maintenance, collection, category, textures, profiles, en
        case faceShapes = "face_shapes"
        case zhName = "name", zhDescription = "description", zhBrief = "brief", zhFit = "fit"
    }

    let id, length, maintenance, collection, category: String
    var isNew: Bool { collection == "studio" }
    let faceShapes, textures, profiles: [String]
    private let zhName, zhDescription: String
    private let zhBrief: Brief
    private let zhFit: String?
    private let en: Translation
    var name: String { hx(zhName, en.name) }
    var description: String { hx(zhDescription, en.description) }
    var brief: Brief { HairLanguage.english ? en.brief : zhBrief }
    var fit: String? { HairLanguage.english ? en.fit : zhFit }

    static func title(_ key: String) -> String {
        switch key {
        case "round": return hx("圆脸", "Round")
        case "oval": return hx("鹅蛋脸", "Oval")
        case "square": return hx("方脸", "Square")
        case "oblong": return hx("长脸", "Oblong")
        case "heart": return hx("心形脸", "Heart")
        case "diamond": return hx("菱形脸", "Diamond")
        case "straight": return hx("直发", "Straight")
        case "wavy": return hx("微卷", "Wavy")
        case "curly": return hx("卷发", "Curly")
        case "coily": return hx("紧密卷", "Coily")
        case "flat_back": return hx("后脑偏平", "Flatter back")
        case "wide_sides": return hx("头侧偏宽", "Wider sides")
        case "high_crown": return hx("头顶偏高", "High crown")
        case "new": return hx("新款", "New")
        case "shortcuts": return hx("利落短剪", "Short cuts")
        case "tailored": return hx("复古绅士", "Tailored")
        case "layers": return hx("自然层次", "Layers")
        case "curls": return hx("蓬松卷发", "Curls")
        case "tied": return hx("编发与束发", "Braids & ties")
        default: return hx("全部", "All")
        }
    }

    static func titles(_ keys: [String]) -> String {
        keys.map { title($0) }.joined(separator: " · ")
    }
    var lengthTitle: String {
        switch length {
        case "short": return hx("短发", "Short")
        case "long": return hx("长发", "Long")
        default: return hx("中发", "Medium")
        }
    }
    var effort: String {
        switch maintenance {
        case "low": return hx("易打理", "Easy care")
        case "high": return hx("精细造型", "High effort")
        default: return hx("日常打理", "Daily styling")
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
        let all = data.flatMap { try? JSONDecoder().decode([Haircut].self, from: $0) } ?? []
        // Display order never affects portrait slots, saved IDs, or recommendation scores.
        cuts = all.filter(\.isNew) + all.filter { !$0.isNew }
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
        ["retro_long_curtain", "mens_long_curls", "japanese_long_layers", "long_slick_half_up"],
        ["blowout_taper", "burst_frohawk", "edgar_crop", "hockey_flow"],
        ["waves_360", "high_top_fade", "two_strand_twists", "rounded_afro"],
        ["straight_cornrows", "shoulder_locs", "curly_broccoli", "hard_part_fade"],
        ["seoul_two_block", "london_mod", "rio_jaca", "tokyo_topknot"],
        ["tailored_sweep", "ringlet_crop", "fluid_waves", "jawline_bob"],
        ["v_nape_hawk", "feather_mullet", "temple_coils", "surf_layers"],
        ["offset_crop", "teddy_quiff", "wing_curtains", "indie_shag"]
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
    let zoom: Namespace.ID
    @EnvironmentObject private var catalog: HairCatalog
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var length = ""
    @State private var lowCare = false
    @State private var collection = ""
    @State private var texture = ""

    private func resetFilters() {
        length = ""
        lowCare = false
        collection = ""
        texture = ""
    }

    private func categoryButton(_ key: String) -> some View {
        let selected = collection == key
        return Button { collection = key } label: {
            Text(Haircut.title(key))
                .font(.subheadline.weight(.medium))
                .fixedSize()
                .padding(.horizontal, 14).padding(.vertical, 8)
                .foregroundStyle(selected ? Color.white : Color.primary)
                .background(selected ? HairTheme.action : Color.secondary.opacity(0.10), in: Capsule())
                .frame(minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityIdentifier("looks.category." + (key.isEmpty ? "all" : key))
    }

    private var filters: some View {
        VStack(spacing: 10) {
            ScrollViewReader { proxy in
                ScrollView(.horizontal) {
                    HStack(spacing: 8) {
                        ForEach(["", "new", "shortcuts", "tailored", "layers", "curls", "tied"], id: \.self) { key in
                            categoryButton(key).id(key)
                        }
                    }
                }
                .scrollIndicators(.hidden)
                .accessibilityIdentifier("looks.collection")
                .onChange(of: collection) { _, key in
                    withAnimation(reduceMotion ? nil : .snappy) {
                        proxy.scrollTo(key, anchor: .center)
                    }
                }
            }
            HStack {
                Menu {
                    Picker(hx("发质", "Texture"), selection: $texture) {
                        ForEach(["", "straight", "wavy", "curly", "coily"], id: \.self) { key in
                            Text(Haircut.title(key)).tag(key)
                        }
                    }
                } label: {
                    Label(texture.isEmpty ? hx("所有发质", "All textures") : Haircut.title(texture),
                          systemImage: "line.3.horizontal.decrease")
                        .font(.subheadline.weight(.medium))
                }
                .accessibilityIdentifier("looks.texture")
                Spacer()
                Button { lowCare.toggle() } label: {
                    Label(hx("易打理", "Easy care"), systemImage: lowCare ? "checkmark.circle.fill" : "circle")
                        .font(.subheadline.weight(.medium))
                }
                .tint(lowCare ? HairTheme.accent : Color.secondary)
                .accessibilityValue(lowCare ? hx("已选中", "Selected") : hx("未选中", "Not selected"))
            }
            .frame(minHeight: 34)
        }
    }

    private var displayed: [Haircut] {
        catalog.cuts.filter { cut in
            (!favoritesOnly || catalog.favorites.contains(cut.id)) &&
            (collection.isEmpty || (collection == "new" ? cut.isNew : collection == cut.category)) &&
            (texture.isEmpty || cut.textures.contains(texture) || cut.textures.contains("all")) &&
            (length.isEmpty || length == cut.length) &&
            (!lowCare || cut.maintenance == "low")
        }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                Picker(hx("发型长度", "Hair length"), selection: $length) {
                    Text(hx("全部", "All")).tag("")
                    Text(hx("短发", "Short")).tag("short")
                    Text(hx("中发", "Medium")).tag("medium")
                    Text(hx("长发", "Long")).tag("long")
                }
                .pickerStyle(.segmented)
                filters
                    .padding(.vertical, -6)
                Text(hx("\(displayed.count) 款\(favoritesOnly ? "收藏" : "发型")",
                        "\(displayed.count) " + (favoritesOnly ? "saved" : (displayed.count == 1 ? "style" : "styles"))))
                    .font(.subheadline.weight(.medium)).foregroundStyle(.secondary)
                    .contentTransition(.numericText())
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.vertical, -6)
                if displayed.isEmpty {
                    ContentUnavailableView {
                        Label(favoritesOnly && catalog.favorites.isEmpty ? hx("还没有收藏", "No saved styles") : hx("没有符合条件的发型", "No matching styles"),
                              systemImage: favoritesOnly ? "heart" : "scissors")
                    } description: {
                        Text(favoritesOnly && catalog.favorites.isEmpty
                             ? hx("打开喜欢的发型，轻点爱心即可收藏。", "Open a style and tap the heart to save it.")
                             : hx("试试其他发长、风格或发质。", "Try a different length, style or texture."))
                    } actions: {
                        Button(hx("浏览全部发型", "Show all styles")) {
                            favoritesOnly = false
                            resetFilters()
                        }.buttonStyle(.bordered)
                    }
                    .padding(.top, 64)
                } else {
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 14, alignment: .top),
                                             count: typeSize.isAccessibilitySize ? 1 : 2), spacing: 23) {
                        ForEach(displayed) { cut in
                            NavigationLink(value: HairPage.look(cut)) {
                                tile(cut)
                            }
                            .buttonStyle(.plain)
                            .accessibilityIdentifier("look." + cut.id)
                            .transition(reduceMotion ? .identity : .opacity.combined(with: .scale(scale: 0.96)))
                        }
                    }
                }
                Text(hx("发型图片为 AI 生成的示意图。", "AI-generated images for style reference.")).font(.caption).foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity).padding(.vertical)
            }
            .padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 16)
            .animation(reduceMotion ? nil : .smooth(duration: 0.32), value: displayed.map(\.id))
        }
        .navigationTitle(favoritesOnly ? hx("我的收藏", "Saved") : hx("发型图鉴", "Hairstyles"))
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button { favoritesOnly.toggle() } label: {
                    Image(systemName: favoritesOnly ? "heart.fill" : "heart")
                        .foregroundStyle(favoritesOnly ? Color.pink : Color.primary)
                        .contentTransition(.symbolEffect(.replace))
                }
                .accessibilityLabel(favoritesOnly ? hx("查看全部发型", "Show all hairstyles") : hx("只看收藏", "Show saved styles"))
            }
        }
        .onChange(of: favoritesOnly) { _, showSaved in
            if showSaved { resetFilters() }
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

struct LookDetail: View {
    let cut: Haircut
    let zoom: Namespace.ID
    let tryOn: (String) -> Void
    @EnvironmentObject private var catalog: HairCatalog
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    private var favorite: Bool { catalog.favorites.contains(cut.id) }

    var body: some View {
        if #available(iOS 18, *), !reduceMotion {
            detailPage.navigationTransition(.zoom(sourceID: cut.id, in: zoom))
        } else {
            detailPage
        }
    }

    private var detailPage: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                LookPhoto(cut: cut)
                    .frame(maxWidth: 440)
                    .clipShape(RoundedRectangle(cornerRadius: 30, style: .continuous))
                    .overlay(alignment: .bottomLeading) {
                        Text(hx("AI 发型参考", "AI style reference")).font(.caption.weight(.medium))
                            .foregroundStyle(.white).padding(18)
                    }
                VStack(alignment: .leading, spacing: 8) {
                    Text("\(cut.lengthTitle) · \(cut.effort)").font(.subheadline).foregroundStyle(.secondary)
                    Text(cut.name).font(.title.bold())
                    Text(cut.description).lineSpacing(3).foregroundStyle(.secondary)
                }
                Divider()
                Text(hx("适配参考", "Fit guide")).font(.title2.bold())
                detail(hx("脸型", "Face"), Haircut.titles(cut.faceShapes))
                detail(hx("发质", "Texture"), Haircut.titles(cut.textures))
                detail(hx("头型", "Profile"), Haircut.titles(cut.profiles))
                if let fit = cut.fit { Text(fit).font(.subheadline).lineSpacing(3).foregroundStyle(.secondary) }
                Divider()
                Text(hx("给理发师看", "Show your barber")).font(.title2.bold())
                detail(hx("刘海", "Fringe"), cut.brief.front)
                detail(hx("头顶", "Top"), cut.brief.top)
                detail(hx("两侧", "Sides"), cut.brief.sides)
                detail(hx("后区", "Back"), cut.brief.back)
                detail(hx("打理", "Styling"), cut.brief.styling)
            }
            .padding(.horizontal, 20)
            .padding(.bottom, 24)
        }
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button { catalog.toggle(cut.id) } label: {
                    Image(systemName: favorite ? "heart.fill" : "heart")
                        .foregroundStyle(favorite ? Color.pink : Color.primary)
                        .symbolEffect(.bounce, value: reduceMotion ? false : favorite)
                }
                .accessibilityIdentifier("look.favorite")
                .accessibilityLabel(favorite ? hx("取消收藏", "Remove from saved") : hx("收藏发型", "Save style"))
            }
        }
        .safeAreaInset(edge: .bottom) {
            Button { tryOn(cut.id) } label: {
                Label(hx("3D 试戴", "Try in 3D"), systemImage: "cube.transparent")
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
