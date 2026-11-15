# TrueDepth 发型原型

在 Windows 本机打开 iPhone 前置 TrueDepth 导出的 PLY，测量轮廓并按实际发质、发量和打理偏好推荐发型。每个候选附可复制的理发师沟通单，也可以导入二维自拍做对照。

## iPhone 离线版

已准备 [iPhone 工程与装机说明](ios/README.md)。当前版本可以导入现成 PLY 在设备上计算，支持用旧报告恢复标点。Windows 可以直接打开打包好的离线页面预验收。

## 启动

双击 [启动.bat](启动.bat)。它会打开默认浏览器，窗口里也会显示本机地址。首次安装依赖需要联网。项目使用 Windows 64 位 Python 3.14 和现代浏览器，三维预览需要 WebGL 2。关闭启动窗口会停止工具，刷新网页会清除尚未导出的对照结果。

想先试操作，可以点击「合成示例」。合成网格只用于练习旋转、选点和测量，不计入真实扫描的组内极差。

## iPhone 导出到 Windows

1. 确认手机有前置 TrueDepth 摄像头。在 [Heges](https://apps.apple.com/cn/app/heges-3d-scanner/id1382310112) 里选择前置 FaceID / TrueDepth 模式。三维扫描功能是付费内购。
2. 在 iOS 的 Heges 设置中找到 **Exported Model Units**，设为 **meters**。由助手拿手机缓慢移动，被扫者保持自然表情，拨开覆盖脸颊、下颌的头发。从正脸扫到左右脸颊，尽量把颧部、下颌角和下巴扫完整。
3. 保存后导出 **PLY**。同一个人的三次扫描可分别命名为 scan-01.ply、scan-02.ply、scan-03.ply。
4. 手机与 Windows 连同一个 Wi‑Fi。在 Heges 模型库右上角点分享，再选 **Start sharing**。在电脑浏览器输入手机显示的地址，下载 PLY。若名称地址打不开，试手机同时显示的数字 IP 地址。下载后关闭手机的共享。
5. 把下载的文件保存到用户指定的目录，默认使用 D:\Codex\Outputs\TrueDepth发型原型。若 Wi‑Fi 不通，可检查 Heges 是否出现在 Windows「Apple 设备」的「文件」列表，再用 USB 拷贝。也可用 Heges 的系统分享把 PLY 保存到双方可访问的位置。
6. 在原型里点「打开 PLY」，确认页面的导出单位与手机设置一致。拖动检查正面、侧面和下颌。若关键部位重影、错位或缺失，重扫这一份。

[Heges 扫描、单位及 Wi‑Fi 导出说明](https://hege.sh/faq) · [Apple USB 文件共享说明](https://support.apple.com/en-gb/120402)

## 测量和对照

1. 按右侧顺序点左、右颧部，左、右下颌角，鼻根和下巴尖。以被扫者左右为准，正视时被扫者左侧位于画面右边。需要纠正时先点右侧对应项目，再到画布重新点选。
2. 点「计算尺寸与推荐」。查看以毫米表示的三维直线距离和两个无单位比例。至少量出一个可辨认、数量级合理的脸部尺寸，才算完成首次真机验收。
3. 点「加入对照」，重复导入和标注同一人的独立扫描。再试同一人的近距离正脸、较远距离正脸和轻微偏头照片。尽量保持表情、标记定义与发型偏好一致。照片显示像素距离，跨类型比较比例与排序；组内极差仅描述重复测量的变化。
4. 点「导出 JSON」保存记录。报告包含坐标、源文件名、单位、尺寸、比例、发型候选和对照样本。PLY、照片及报告均留在本机。照片及模型本身不嵌入报告。
5. 如需用 Blender 交叉检查，可用「文件 → 导入 → Stanford (.ply)」。导出单位为米时，保持导入缩放为 1，并核对 Blender 场景单位。 [Blender PLY 导入说明](https://docs.blender.org/manual/en/latest/files/import_export/ply.html)

## 使用和调整发型推荐

1. 六个基础点标完后，展开「补充额头标记」，再点左上额、右上额和额头上缘中点。上额外缘选额头轮廓，避开头发。扫描没拍全额头时，可以保留基础推荐，或在「脸型」手动指定一类并使用 TrimSync 排序。
2. 点「计算尺寸与推荐」。程序用左右颧部的连线和额头上缘至下巴的方向建立正面平面，把三维标记投影到这个平面，再计算全脸长、额宽和下颌宽相对于颧宽的比例。这样测量不受网格在文件里旋转的影响，能够给原来的二维算法提供同类输入。基础测量区继续显示三维直线距离，算法用的正面比例显示在发型候选区。
3. 自动脸型候选接近时会列出前两种，可以重标或手动改选。排序也直接使用脸长、额宽和下颌宽的连续比例，把它们分别对应到顶部蓬度、前额覆盖和下颌附近的体积。只有基础点时，仍可按下颌宽比例和已填写偏好推荐。
4. 选择希望的长度、发质、发量、打理时间、刘海及耳侧长度。明确选择的长度用于筛选，其他选择影响排序。发质和发量由用户填写。展开候选查看剪发细节、需要确认的事项和排序分拆，可点「复制给理发师」。
5. 编辑 [hairstyles.json](hairstyles.json) 可以调整现有款式或新增款式。每款需有唯一 id，face_shapes 使用 oval、round、square、oblong、heart、diamond，length 使用 short、medium、long，textures 使用 straight、wavy、curly、coily 或 all，densities 使用 low、medium、high。traits 三个数均在 0 到 1 之间，依次代表顶部蓬度、前额覆盖、下颌附近体积；brief 记录前额、顶部、耳侧、后颈及打理。保存后重新计算即可载入。JSON 报告包含细分得分和剪发沟通单。
6. 对照多份扫描或照片时使用同一套标记和偏好。排序分的满分会随已填信息变化，适合同一个人的同一次推荐里比较候选。沟通单使用款式模板，实际长度和发流由现场核对。

### GitHub 参考

- [TrimSync 脸型规则](https://github.com/Oby-Borges/haircut-vision-advisor/blob/cd7713ee8209348ba31cd569f832208c084da9d3/src/haircut_vision/face_shape.py) 与 [评分函数](https://github.com/Oby-Borges/haircut-vision-advisor/blob/cd7713ee8209348ba31cd569f832208c084da9d3/src/haircut_vision/recommend.py) 提供本地复用的分类和单款评分，许可证见 [trim_sync/LICENSE](trim_sync/LICENSE)。
- [face-metrics](https://github.com/MartinSaraka/face-metrics) 参考它将归一化几何测量与分类结果分别呈现的设计。
- [AI Trichologist 的评分实现](https://github.com/akashkalamulla/AI_Trichologist/blob/5003cd3b070acbe3af28e0ac31276c4170f904a1/knowledgebase/scripts/reasoning_engine.py) 参考多因素加权、得分分解和候选去重做法。
- [StyleOS 的理发师用说明结构](https://github.com/ruhang365/styleos-protocol/blob/467ab2f94ab82ff639cb8cb80becff98ece3c632/modules/hairstyle/barber-brief-schema.md) 参考分部位说明与保留打理要求的做法。

3D 正面投影、几何到发型体积的映射、权重以及中文发型库是本项目的实现。当前权重属于可解释的经验规则，需用更多独立扫描和实际剪发反馈校准。

原型支持 ASCII 或二进制的三角面、四边面 PLY，单文件最大 120 MiB。预览使用统一光照的单色网格；原始 PLY 保留顶点色及其他属性。若 HEIC 无法打开，可使用原尺寸 JPEG 或 PNG。首轮对照只能说明这一组采集是否稳定，验证绝对尺寸还需要独立参照。
