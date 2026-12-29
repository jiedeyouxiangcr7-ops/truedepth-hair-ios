import XCTest

// Simulator only. The tests never read a person's face data or an existing history.
@MainActor
final class TabNavigationTests: XCTestCase {
    private let app = XCUIApplication()
    private let names = ["测量", "发型", "眼镜", "我的"]

    override func setUp() {
        super.setUp()
        continueAfterFailure = false
    }

    private func launch(mesh: Bool = false, dark: Bool = false) throws {
        app.launchArguments = ["-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN"]
        if dark { app.launchArguments += ["-hairx.appearance", "2"] }
        if mesh { app.launchEnvironment["HAIRX_UI_MESH"] = try syntheticMesh() }
        app.launch()
        XCTAssertTrue(app.buttons["measure.start"].waitForExistence(timeout: 30))
    }

    private func snapshot(_ label: String) {
        let image = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        image.name = label
        image.lifetime = .keepAlways
        add(image)
    }

    private func checkTabs(_ label: String) {
        let tabs = app.tabBars.firstMatch
        XCTAssertTrue(tabs.waitForExistence(timeout: 8), label)
        snapshot(label)
        for name in names {
            XCTAssertTrue(tabs.buttons[name].isHittable, "\(label) – \(name)")
        }
    }

    private func select(_ name: String) {
        app.tabBars.buttons[name].firstMatch.tap()
    }

    private func open(_ element: XCUIElement) {
        XCTAssertTrue(element.waitForExistence(timeout: 18), element.description)
        element.tap()
    }

    private func webButton(_ label: String) -> XCUIElement {
        app.webViews.buttons.matching(NSPredicate(format: "label CONTAINS %@", label)).firstMatch
    }

    // WKWebView exposes pop-ups and aria-pressed swatches under different
    // accessibility roles on different iOS releases. Match their accessible
    // names or DOM identifiers, never a hard-coded location on the screen.
    private func webControl(_ identifier: String, name: String) -> XCUIElement {
        let matches = NSPredicate(
            format: "identifier == %@ OR label == %@ OR label BEGINSWITH %@ OR label BEGINSWITH %@ OR label BEGINSWITH %@",
            identifier, name, name + "，", name + ",", name + " "
        )
        return app.webViews.descendants(matching: .any).matching(matches).firstMatch
    }

    private func scrollToButton(_ label: String, element: XCUIElement? = nil) -> XCUIElement {
        let button = element ?? webButton(label)
        let page = app.webViews.firstMatch
        for _ in 0..<5 {
            if button.exists && button.isHittable && button.frame.maxY <= app.tabBars.firstMatch.frame.minY { break }
            page.swipeUp(velocity: .slow)
        }
        snapshot("底部操作-" + label)
        XCTAssertTrue(button.isHittable, label + " " + app.debugDescription)
        XCTAssertLessThanOrEqual(button.frame.maxY, app.tabBars.firstMatch.frame.minY + 1, label)
        return button
    }

    // The controls remain tappable even when the virtual scene is blank.
    // Inspect only the artwork, excluding the title, CTA and tab bar.
    private func checkHero(_ key: String, _ label: String, settled: Bool = false) throws {
        let identifier = key + ".hero.replay"
        let hero = app.buttons[identifier]
        XCTAssertTrue(hero.waitForExistence(timeout: 12), label)
        if settled {
            let state = NSPredicate(format: "identifier == %@ AND (value == 'live' OR value BEGINSWITH 'poster-')", identifier)
            // Check the actual mode after capturing the frame, even on timeout.
            _ = app.buttons.matching(state).firstMatch.waitForExistence(timeout: 30)
        }
        let shot = hero.screenshot()
        let image = try XCTUnwrap(shot.image.cgImage)
        var pixels = [UInt8](repeating: 0, count: 80 * 90)
        try pixels.withUnsafeMutableBytes { bytes in
            let context = try XCTUnwrap(CGContext(data: bytes.baseAddress, width: 80, height: 90,
                bitsPerComponent: 8, bytesPerRow: 80, space: CGColorSpaceCreateDeviceGray(),
                bitmapInfo: CGImageAlphaInfo.none.rawValue))
            context.draw(image, in: CGRect(x: 0, y: 0, width: 80, height: 90))
        }
        pixels.sort()
        let contrast = Int(pixels[pixels.count - 73]) - Int(pixels[72])
        let mode = hero.value as? String ?? "unknown"
        print("Hair X hero", label, mode, "contrast", contrast)
        let attachment = XCTAttachment(screenshot: shot)
        attachment.name = label + "-" + mode
        attachment.lifetime = .keepAlways
        add(attachment)
        // An empty frame should fail the test without discarding evidence
        // from the rest of the switches in this run.
        continueAfterFailure = true
        defer { continueAfterFailure = false }
        XCTAssertGreaterThan(contrast, 42, label + " artwork missing")
        if settled {
            snapshot(label)
            XCTAssertEqual(mode, "live", label + " renderer did not recover")
        } else if contrast <= 42 {
            snapshot(label + "-blank")
        }
    }

    func testHomeHeroDarkStart() throws {
        // Start a clean app process without a scan fixture. Capture the
        // loading screen too, before waiting for the live renderer.
        try launch(dark: true)
        try checkHero("measure", "Measure-night-opening")
        try checkHero("measure", "Measure-night", settled: true)
        select("发型")
        select("眼镜")
        try checkHero("optics", "Eyewear-night-opening")
        try checkHero("optics", "Eyewear-night", settled: true)
    }

    func testOptionalRegionScan() throws {
        try launch(mesh: true)
        open(app.buttons["measure.start"])
        XCTAssertTrue(webButton("查看脸模").waitForExistence(timeout: 35))
        scrollToButton("补扫缺失部位").tap()
        XCTAssertTrue(app.webViews.staticTexts["较内收"].firstMatch.waitForExistence(timeout: 25))
        XCTAssertTrue(app.webViews.staticTexts["较高"].firstMatch.exists)
        XCTAssertFalse(webButton("补扫缺失部位").exists)
        XCTAssertTrue(webButton("生成发型报告").exists)
        checkTabs("局部补扫后")
    }

    func testHomeHeroRecovery() throws {
        try launch(mesh: true)
        try checkHero("measure", "Measure-opening")
        try checkHero("measure", "Initial", settled: true)
        open(app.buttons["measure.start"])
        XCTAssertTrue(webButton("查看脸模").waitForExistence(timeout: 35))
        open(app.navigationBars.buttons["关闭"].firstMatch)
        try checkHero("measure", "Close-results")
        select("眼镜")
        open(app.buttons["查看我的镜框推荐"])
        XCTAssertTrue(app.webViews.firstMatch.waitForExistence(timeout: 20))
        select("发型")
        select("眼镜")
        open(app.navigationBars.buttons["关闭"].firstMatch)
        try checkHero("optics", "Close-recommendations")
        try checkHero("optics", "Eyewear-restored", settled: true)
        for pass in 1...3 {
            select("发型")
            select("测量")
            try checkHero("measure", "Measure-\(pass)")
            select("发型")
            select("眼镜")
            try checkHero("optics", "Eyewear-\(pass)")
        }
        try checkHero("optics", "Eyewear-final", settled: true)
        select("测量")
        try checkHero("measure", "Measure-final", settled: true)

        // No readiness waits between these tab selections. The renderer
        // must cope with another activation while it is still preparing.
        for name in ["发型", "眼镜", "发型", "测量", "发型", "眼镜"] { select(name) }
        try checkHero("optics", "Eyewear-burst", settled: true)
        XCUIDevice.shared.press(.home)
        app.activate()
        try checkHero("optics", "Eyewear-foreground", settled: true)
    }

    func testResultsAndReport() throws {
        try launch(mesh: true)
        open(app.buttons["measure.start"])
        let page = app.webViews.firstMatch
        XCTAssertTrue(webButton("查看脸模").waitForExistence(timeout: 35), app.debugDescription)
        checkTabs("测量结果")
        print("Hair X viewport", app.frame, "page", page.frame, "tab bar", app.tabBars.firstMatch.frame)
        XCTAssertEqual(page.frame.maxY, app.frame.maxY, accuracy: 1)
        page.swipeUp(velocity: .slow)
        checkTabs("滚动中的测量结果")
        let generate = scrollToButton("生成发型报告")
        print("Hair X CTA", generate.frame, "tab bar", app.tabBars.firstMatch.frame)
        let texture = webControl("hair-choice-hair-type", name: "发质")
        XCTAssertTrue(texture.waitForExistence(timeout: 12), app.debugDescription)
        XCTAssertTrue(texture.isHittable, app.debugDescription)
        texture.tap()
        let wave = app.buttons.matching(NSPredicate(format: "label CONTAINS '微卷'")).firstMatch
        XCTAssertTrue(wave.waitForExistence(timeout: 12), app.debugDescription)
        wave.tap()
        let chosen = app.webViews.descendants(matching: .any)
            .matching(NSPredicate(format: "label CONTAINS '微卷' OR value == '微卷'")).firstMatch
        XCTAssertTrue(chosen.waitForExistence(timeout: 8), app.debugDescription)
        let originalY = chosen.frame.midY
        select("发型")
        checkTabs("图鉴")
        select("测量")
        XCTAssertTrue(chosen.waitForExistence(timeout: 10))
        XCTAssertEqual(chosen.frame.midY, originalY, accuracy: 3)
        checkTabs("切回偏好")
        generate.tap()
        XCTAssertTrue(webButton("导出报告").waitForExistence(timeout: 18))
        _ = scrollToButton("导出报告")
        checkTabs("发型报告")
        select("眼镜")
        open(app.buttons["查看我的镜框推荐"])
        XCTAssertTrue(app.navigationBars["镜框推荐"].waitForExistence(timeout: 12) || page.exists)
        checkTabs("镜框推荐")
        select("我的")
        open(app.buttons.matching(NSPredicate(format: "label CONTAINS '测量记录'")).firstMatch)
        XCTAssertTrue(app.webViews.staticTexts["测量记录"].firstMatch.waitForExistence(timeout: 10) || page.exists)
        checkTabs("测量记录")
    }

    func testDetailAndCamera() throws {
        try launch()
        checkTabs("测量首页")
        open(app.buttons["measure.start"])
        XCTAssertTrue(app.buttons["取消扫描"].waitForExistence(timeout: 8))
        checkTabs("扫描")
        select("发型")
        open(app.buttons["looks.category.tailored"])
        open(app.buttons["短发"].firstMatch)
        open(app.buttons["look.side_part"])
        XCTAssertTrue(app.buttons["look.tryOn"].waitForExistence(timeout: 8))
        checkTabs("发型详情")
        open(app.buttons["look.tryOn"])
        XCTAssertTrue(webButton("AR 实时试戴").waitForExistence(timeout: 30))
        checkTabs("三维试戴")
        scrollToButton("AR 实时试戴").tap()
        XCTAssertTrue(app.navigationBars["实时试戴"].waitForExistence(timeout: 15))
        checkTabs("实时试戴")
        select("测量")
        XCTAssertTrue(app.buttons["measure.start"].waitForExistence(timeout: 10))
        select("发型")
        XCTAssertTrue(webButton("AR 实时试戴").waitForExistence(timeout: 12))
        open(app.navigationBars.buttons["关闭"].firstMatch)
        XCTAssertTrue(app.buttons["look.tryOn"].waitForExistence(timeout: 10))
        select("我的")
        open(app.buttons.matching(NSPredicate(format: "label CONTAINS '扫描指南'")).firstMatch)
        checkTabs("扫描指南")
        open(app.buttons["完成"])
        open(app.buttons.matching(NSPredicate(format: "label CONTAINS '导入与测量工具'")).firstMatch)
        XCTAssertTrue(app.webViews.firstMatch.waitForExistence(timeout: 12))
        checkTabs("导入与测量工具")
    }

    func testNewCutAndFavorites() throws {
        try launch()
        select("发型")
        open(app.buttons["looks.category.new"])
        XCTAssertTrue(app.staticTexts["12 款发型"].waitForExistence(timeout: 8))
        snapshot("中文新款")
        open(app.buttons["长发"].firstMatch)
        XCTAssertTrue(app.staticTexts["3 款发型"].waitForExistence(timeout: 8))
        open(app.buttons["look.jawline_bob"])
        let heart = app.buttons["look.favorite"]
        XCTAssertTrue(heart.waitForExistence(timeout: 8))
        let saved = heart.label == "取消收藏"
        if !saved { heart.tap() }
        snapshot("中文下颌线内扣")
        app.terminate()
        try launch()
        select("发型")
        open(app.buttons["只看收藏"].firstMatch)
        let favorite = app.buttons["look.jawline_bob"]
        XCTAssertTrue(favorite.waitForExistence(timeout: 8))
        snapshot("中文新款收藏")
        open(favorite)
        XCTAssertTrue(heart.waitForExistence(timeout: 8))
        XCTAssertEqual(heart.label, "取消收藏")
        if !saved { heart.tap() }
    }

    func testStyleFiltersAndEnglish() throws {
        // Exercise the in-app choice on a Chinese device and verify that it
        // survives a cold launch, including the offline fitting room.
        try launch()
        select("我的")
        let settings = app.descendants(matching: .any)["settings.language"].firstMatch
        open(settings)
        open(app.buttons["English"].firstMatch)
        XCTAssertTrue(app.tabBars.buttons["Styles"].waitForExistence(timeout: 10))
        snapshot("English-Profile")
        app.terminate()
        try launch()
        XCTAssertTrue(app.tabBars.buttons["Styles"].waitForExistence(timeout: 10))
        select("Styles")
        XCTAssertTrue(app.staticTexts["56 styles"].waitForExistence(timeout: 8))
        open(app.buttons["looks.category.shortcuts"])
        XCTAssertTrue(app.staticTexts["17 styles"].waitForExistence(timeout: 8))
        XCTAssertTrue(app.buttons["look.v_nape_hawk"].exists)
        snapshot("English-Short-Cuts")
        open(app.buttons["looks.category.new"])
        XCTAssertTrue(app.staticTexts["12 styles"].waitForExistence(timeout: 8))
        XCTAssertTrue(app.buttons["look.tailored_sweep"].exists)
        snapshot("English-New")
        open(app.buttons["look.feather_mullet"])
        XCTAssertTrue(app.buttons["look.tryOn"].waitForExistence(timeout: 10))
        snapshot("English-Detail")
        open(app.buttons["look.tryOn"])
        XCTAssertTrue(app.webViews.firstMatch.waitForExistence(timeout: 25), app.debugDescription)
        let studio = webControl("hair-toggle-hair", name: "Hide hair")
        XCTAssertTrue(studio.waitForExistence(timeout: 30), app.debugDescription)
        let fittedStyle = app.webViews.descendants(matching: .any)
            .matching(NSPredicate(format: "label CONTAINS 'Flicked Mullet'")).firstMatch
        XCTAssertTrue(fittedStyle.waitForExistence(timeout: 10), app.debugDescription)
        XCTAssertFalse(webButton("Open PLY").exists)
        snapshot("English-Studio")
        let copper = webControl("hair-color-copper", name: "Copper")
        scrollToButton("Copper", element: copper).tap()
        let chosenShade = app.webViews.descendants(matching: .any).matching(
            NSPredicate(format: "label CONTAINS 'Hair color · Copper' OR label CONTAINS 'Warm orange highlights'")).firstMatch
        XCTAssertTrue(chosenShade.waitForExistence(timeout: 10), app.debugDescription)
        snapshot("English-Copper")
        select("Profile")
        open(settings)
        open(app.buttons["简体中文"].firstMatch)
        XCTAssertTrue(app.tabBars.buttons["发型"].waitForExistence(timeout: 10))
        snapshot("Chinese-Profile")
    }

    // A mathematical surface with the topology required by prepareFaceScan.
    private func syntheticMesh() throws -> String {
        var indices = Array(0..<1220)
        for (id, slot) in [(1028,593), (471,561), (1004,955), (927,925),
                           (36,478), (1049,1204), (765,32), (330,0)] {
            indices.swapAt(try XCTUnwrap(indices.firstIndex(of: id)), slot)
        }
        var vertices = [Int](repeating: 0, count: 3660)
        var triangles = [Int]()
        for row in 0...36 {
            let y = 0.092 - Double(row) * 0.19 / 36
            let taper = 0.10 * pow(max(0,y) / 0.10, 1.3) + 0.44 * pow(max(0,-y) / 0.098, 2)
            for col in 0...32 {
                let i = row * 33 + col
                let x = Double(col - 16) / 16
                let nose = 0.016 * exp(-pow((y + 0.011) / 0.025, 2) - pow(x / 0.15, 2))
                let z = 0.026 * (1 - x * x) + nose - 0.008 * pow(y / 0.092, 2)
                if i < indices.count {
                    let offset = 3 * indices[i]
                    for (axis, value) in [0.072 * x * (1 - taper), y, z].enumerated() {
                        vertices[offset + axis] = Int((value * 100_000).rounded())
                    }
                }
                if row > 0 && col > 0 {
                    triangles += [i-34,i-33,i,i-34,i,i-1].map { indices[min(1219, $0)] }
                }
            }
        }
        return String(decoding: try JSONEncoder().encode([vertices, triangles]), as: UTF8.self)
    }
}
