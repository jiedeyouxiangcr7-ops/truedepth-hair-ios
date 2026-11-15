# 用 Windows 和 GitHub Actions 装到 iPhone

GitHub 的 macOS runner 编译现有 Xcode 工程。Windows 上的 AltStore Classic 负责用你自己的 Apple 账号签名安装。App 安装后可离线运行。

## 生成 IPA

1. 打开 GitHub 仓库的 Actions，选 **Build iPhone IPA**，点 **Run workflow**。
2. 等任务成功后，在运行详情底部下载 **TrueDepthHair-iPhone**。
3. 解压下载文件，取出 **TrueDepthHair-unsigned.ipa**。这是 iPhone 真机用的 arm64 应用包，需要在安装时签名。

工作流只需要工程源码。扫描 PLY、标点报告和 Apple 凭证都由用户在装机时从各自设备提供，构建任务无需这些内容。

## 用 Windows 安装

1. 按 AltStore Classic 的 Windows 指南安装 AltServer，以及指南要求的 Apple 组件。
2. 解锁 iPhone 并通过 USB 连接 Windows，信任电脑。在 AltServer 图标菜单选择 Install AltStore，选你的 iPhone，用自己的 Apple 账号按提示完成。
3. 按 AltStore 指南确认开发者信任和「开发者模式」。把 IPA 保存到 iPhone 的「文件」。打开 AltStore 的 **My Apps**，点左上角 ＋，选择 IPA，等待签名安装。
4. 普通 Apple 账号安装的测试版通常要在 7 天内刷新签名。在手机和电脑能连接时，打开 AltStore 的 **My Apps → Refresh All**。

[AltStore 官方 Windows 安装指南](https://faq.altstore.io/altstore-classic/how-to-install-altstore-windows) · [AltStore 刷新签名说明](https://faq.altstore.io/altstore-classic/your-altstore)

## 真机验收

以 iOS 17 或更新的 iPhone 测试。提前把 mesh(1).ply、mesh(2).ply 和与它们配套的扫描对照 JSON 存到「在我的 iPhone」。开启飞行模式，再打开 App 导入扫描、恢复标点和换偏好，确认显示推荐并能分享 JSON。两份扫描的脸型参考应为鹅蛋脸。
