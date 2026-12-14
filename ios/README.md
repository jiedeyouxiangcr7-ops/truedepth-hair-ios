# Hair X iPhone 工程

## 在 Mac 上构建和运行

1. 使用 Xcode 26 或更新版本打开 [TrueDepthHair.xcodeproj](TrueDepthHair.xcodeproj)。
2. 在 Xcode 的 **Settings → Accounts** 登录 Apple 账号。选择 **TrueDepthHair → Signing & Capabilities**，启用 **Automatically manage signing** 并选择自己的 **Team**。如果默认的 Bundle Identifier 被占用，改成自己的标识符。
3. 用数据线连接并解锁 iPhone，按提示信任电脑并启用开发者模式。在 Xcode 中选择该 iPhone 作为运行目标，点击 **Run**。
4. 在手机打开 Hair X，点击「开始测量」并允许相机访问。直接扫脸需要配备前置 TrueDepth 摄像头的 iPhone，最低系统版本为 iOS 17。

[Apple 真机运行文档](https://developer.apple.com/documentation/xcode/building-and-running-an-app) · [Apple 开发者模式文档](https://developer.apple.com/documentation/xcode/enabling-developer-mode-on-a-device)

使用 Windows 时，可以走 [GitHub Actions 构建和 Windows 安装流程](WINDOWS_INSTALL.md)。

## 界面和动效

底部的「测量」「发型」「眼镜」「我的」由 SwiftUI 的系统标签栏呈现。iOS 26 使用系统 Liquid Glass，iOS 17 和 18 使用对应系统的标准控件。自定义快捷按钮通过 [GlassEffectContainer](https://developer.apple.com/documentation/swiftui/glasseffectcontainer) 组合。可在 iPhone 的「设置 → 辅助功能 → 动态效果」中启用「减弱动态效果」。

[原生界面](App/HairXShell.swift) 和 [发型图鉴](App/Lookbook.swift) 由 Xcode 直接编译。测量结果、历史报告与试戴工作区的源文件在 [impeccable](impeccable) 下。图鉴和推荐共用同一份发型库，按款式 ID 对应到资源目录的参考图。点按发型报告、3D 试戴或图鉴中的爱心即可收藏。收藏只在本机保存款式 ID，可在「我的」中查看。

## 构建资源

Xcode 工程会打包 [App/Offline.html](App/Offline.html)。修改共用界面或 [发型库](../hairstyles.json) 后，在项目根目录运行 `python ios/build_offline.py`，再重新构建 App。GitHub Actions 会在构建时重新生成此文件。

安装 [Python 依赖](../requirements.txt) 并准备 Node.js 后，可在项目根目录运行 `python ios/check_offline.py`，检查离线版与 Python 实现的坐标、比例、推荐和 PLY 解析结果。

运行 `node ios/check_studio.cjs` 可以核对图鉴资源、全部款式和试戴场景，并验证试戴页的肩部展示不会改变导出模型。

第三方代码来源及许可证见 [TrimSync 说明](../trim_sync/UPSTREAM.md)。
