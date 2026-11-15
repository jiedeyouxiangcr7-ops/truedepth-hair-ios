# Hair X iPhone 工程

## 在 Mac 上构建和运行

1. 使用与 iPhone 系统版本兼容的 Xcode 打开 [TrueDepthHair.xcodeproj](TrueDepthHair.xcodeproj)。
2. 在 Xcode 的 **Settings → Accounts** 登录 Apple 账号。选择 **TrueDepthHair → Signing & Capabilities**，启用 **Automatically manage signing** 并选择自己的 **Team**。如果默认的 Bundle Identifier 被占用，改成自己的标识符。
3. 用数据线连接并解锁 iPhone，按提示信任电脑并启用开发者模式。在 Xcode 中选择该 iPhone 作为运行目标，点击 **Run**。
4. 在手机打开 Hair X，点击「开始测量」并允许相机访问。直接扫脸需要配备前置 TrueDepth 摄像头的 iPhone，最低系统版本为 iOS 17。

[Apple 真机运行文档](https://developer.apple.com/documentation/xcode/building-and-running-an-app) · [Apple 开发者模式文档](https://developer.apple.com/documentation/xcode/enabling-developer-mode-on-a-device)

使用 Windows 时，可以走 [GitHub Actions 构建和 Windows 安装流程](WINDOWS_INSTALL.md)。

## 构建资源

Xcode 工程会打包 [App/Offline.html](App/Offline.html)。修改共用界面或 [发型库](../hairstyles.json) 后，在项目根目录运行 `python ios/build_offline.py`，再重新构建 App。GitHub Actions 会在构建时重新生成此文件。

安装 [Python 依赖](../requirements.txt) 并准备 Node.js 后，可在项目根目录运行 `python ios/check_offline.py`，检查离线版与 Python 实现的坐标、比例、推荐和 PLY 解析结果。

第三方代码来源及许可证见 [TrimSync 说明](../trim_sync/UPSTREAM.md)。
