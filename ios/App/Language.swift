import SwiftUI

enum HairLanguage {
    static let preference = "hairx.language"

    static func resolve(_ choice: String) -> String {
        if choice == "en" || choice == "zh-Hans" { return choice }
        let languages = Locale.preferredLanguages
        return languages.first(where: { $0.hasPrefix("zh") || $0.hasPrefix("en") })?.hasPrefix("zh") == true
            ? "zh-Hans" : "en"
    }

    static var current: String {
        resolve(UserDefaults.standard.string(forKey: preference) ?? "system")
    }

    static var english: Bool { current == "en" }
}

// Native capture guidance, SwiftUI and the offline view use the same choice.
// The same string can have a different translation depending on its context.
func hx(_ chinese: String, _ english: String) -> String {
    HairLanguage.english ? english : chinese
}

struct StudioPalette: Decodable {
    struct Swatch: Decodable {
        let key: String?
        let zh, en, base: String
        var name: String { hx(zh, en) }
        var tint: UIColor {
            let rgb = UInt32(base, radix: 16) ?? 0x272933
            return UIColor(red: CGFloat(rgb >> 16) / 255,
                           green: CGFloat((rgb >> 8) & 255) / 255,
                           blue: CGFloat(rgb & 255) / 255, alpha: 1)
        }
    }
    let hair: [Swatch]
    let tones: [Swatch]

    static let shared: StudioPalette = {
        if let path = Bundle.main.url(forResource: "StudioPalette", withExtension: "json"),
           let data = try? Data(contentsOf: path),
           let palette = try? JSONDecoder().decode(StudioPalette.self, from: data),
           !palette.hair.isEmpty, !palette.tones.isEmpty { return palette }
        let neutral = Swatch(key: "black", zh: "自然乌黑", en: "Soft black", base: "272933")
        return StudioPalette(hair: [neutral], tones: [])
    }()
}
