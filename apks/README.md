# Android APK 版本归档

这里保存本机的签名安装包。Git 同步这份版本清单，APK 由工作区保管。原始构建产物在 `build/`，归档时按版本复制安装包，并核对签名、应用 ID、版本号、ARM64 架构和 SHA-256。

| 版本 | 构建号 | 安装包 | 内容与验证 |
| --- | ---: | --- | --- |
| **1.5.9** | 17 | `football-bounce-1.5.9-17-arm64.apk` | 联机运动包与补帧、两端本方在下、同步瞄准与边框反射、立体球门、旋转行动提示。签名与包内脚本已校验，Android 双机待复测。 [记录](../worklogs/2026-12-11-hotspot-playtest/b2.md) |
| 1.5.8 | 16 | `football-bounce-1.5.8-16-arm64.apk` | 满宽球场、卡通记分牌与约 2.8 秒的中央进球动画。签名与包内脚本已校验，Android 真机待试玩。 [记录](../worklogs/2026-12-10-scoreboard-goal-celebration/b2.md) |
| 1.5.8 | 15 | `football-bounce-1.5.8-arm64.apk` | 固定 105:68 球场铺满常见竖屏宽度。Creator 网页运行与安装包签名已校验，Android 真机待试玩。 [记录](../worklogs/2026-12-07-responsive-portrait/b2.md) |
| 1.5.7 | 14 | `football-bounce-1.5.7-arm64.apk` | 基于提交 `b3122d3`，预设远程联机固定公网入口。签名及包内容已校验，Android 真机待试玩。 [记录](../worklogs/2026-12-09-remote-room-lobby/b3.md) |
| 1.5.6 | 13 | `football-bounce-1.5.6-arm64.apk` | 拉开精度的瞄准线长度差，双指可从整条线接手并调整中点。Creator 网页双触点已实测，Android 真机待试玩。 [记录](../worklogs/2026-12-09-aim-length-and-curve-grip/b1.md) |
| 1.5.5 | 12 | `football-bounce-1.5.5-arm64.apk` | 低速停球和球面滚动。Creator 网页已运行，Android 真机待试玩。 [记录](../worklogs/2026-12-08-football-rolling/b1.md) |
| 1.5.4 | 11 | `football-bounce-1.5.4-arm64.apk` | 弧线瞄准与热点房间查找。 [记录](../worklogs/2026-12-08-aim-and-hotspot-rooms/b1.md) |
| 1.5.3 | 10 | `football-bounce-1.5.3-arm64.apk` | 竖屏布局自适应。 [记录](../worklogs/2026-12-07-responsive-portrait/b1.md) |
| 1.5.2 | 9 | `football-bounce-1.5.2-arm64.apk` | 手机文字布局修复。 [记录](../worklogs/2026-12-07-android-fullscreen/b2.md) |
| 1.5.1 | 8 | `football-bounce-1.5.1-arm64.apk` | 手机竖屏全屏优化。 [记录](../worklogs/2026-12-07-android-fullscreen/b1.md) |
| 1.5 | 7 | `football-bounce-1.5-arm64.apk` | 力量盘和双指弧线瞄准。 [记录](../worklogs/2026-12-04-power-disc-curved-aim/b1.md) |
| 1.4 | 6 | `football-bounce-1.4-arm64.apk` | 标准版，对应 Git 标签 `v1.4`。 |
| 1.4-playtest | 5 | `football-bounce-vivo-playtest-1.4-arm64.apk` | vivo X100s 已确认可玩的历史试玩包，带诊断页。 [记录](../worklogs/2026-12-04-android-startup-diagnostics/b4.md) |

以上安装包均使用 `com.footballbounce.playtest` 和同一测试签名。新增版本时，把签名校验通过的 APK 复制到这里，保留文件名里的版本号，并补充版本及对应施工记录。
