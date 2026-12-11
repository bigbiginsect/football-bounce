# 附近联机试玩与验证

附近模式使用手机房主。1.5.4 增加房间发现，客机可直接点击房间加入。电脑真实 WebSocket 与房间发现 UDP 回环已通过。用户已于 2026-12-10 完成 Android 双机热点联机试玩，并反馈其中一台运动顿挫。2026-12-11 调整后的同步和界面待原双机复测。 [热点试玩反馈](../worklogs/2026-12-11-hotspot-playtest/requirement-gap.md)

## 安装、兼容性与清理

- 两台手机安装同一次构建的 ARM64 试玩包。已经装过使用调试签名的 1.0 版本的手机需先卸载旧包，再安装试玩包。
- 支持安装 Android APK 的 ARM64 vivo、荣耀和华为手机可先用同一份包。HarmonyOS 5 或更新版本的华为设备能否安装这份 APK，取决于兼容环境对该应用的支持。附近建房还要验证两台设备能在局域网互访。 [华为安装说明](https://consumer.huawei.com/cn/support/content/zh-cn16061787/)
- 游戏数据使用系统提供的应用私有目录，应用禁用备份并排除设备迁移。常规卸载时系统清理应用私有目录，浏览器或聊天工具下载的 APK 副本可在原下载位置另行删除。 [Android 应用专属存储](https://developer.android.com/training/data-storage/app-specific)

## 使用步骤

1. 两台手机安装同一次构建的APK。手机A在系统设置开启热点，手机B连接该热点；也可以两台连接同一个允许设备互访的Wi-Fi。
2. A打开游戏，点“附近联机 · 创建房间”，作为蓝队房主。A需保持游戏前台运行。
3. B 点“附近联机 · 查找房间”，再点列表中与 A 屏幕上编号相同的房间。房间编号只用来辨认，点房间即可加入。
4. 搜不到时，确认 A 已经创建房间并保持前台、两台手机在同一网络，再点“重新查找”。建房或加入期间可以取消。
5. 双方在各自设备点“选择我的阵容”，布置自己的五名球员和阵型，再点“确认阵容 · 准备比赛”。已准备后等待对方；首版准备后不撤回，如需改选可退出重新建房。双方准备完自动开赛，先手仍按种子随机。
6. 各自从屏幕底部操作己方球员。带队色旋转虚线的球员当前可发射。拖动时对方也能看到瞄准线，遇边框会显示反射方向。房主计算比分、时钟、运动和结局，客机在权威位置之间补帧。
7. 比赛结束点“再来一局”，双方回到选人准备流程，保留上一局阵容选择和房主本次启动状态。双方再次确认才开新局；比赛中没有单方重开。
8. “退出房间”、切后台/失焦或断线会中止本场，另一方收到退出/断线提示；无通知的断网最多等待约8秒后超时。首版不恢复旧局、不迁移房主，不把中止算作输赢。需要重新建房加入。

## 打包前核对

- 使用 Creator **3.8.8**，打开 `assets/scenes/Boot.scene`，保留编辑器生成的联机脚本及网络目录 `.meta`。
- 项目设置→功能裁剪中启用 `WebSocket` 和 `WebSocket Server`。共享 `settings/v2/packages/engine.json` 已开启两项，打包机器仍应检查最终原生配置包含对应模块。APK运行时缺少WebSocketServer会明确提示不能创建。
- 房间发现使用 UDP 8765。客机查询 Wi-Fi 子网广播地址和由 Android 提供的热点网关地址，房主单播应答；比赛继续使用 TCP 8765 上的 WebSocket。项目 Android 模板中声明发现和选网所需的普通权限。 [Android Network](https://developer.android.com/reference/android/net/Network.html) [Android ConnectivityManager](https://developer.android.com/reference/android/net/ConnectivityManager)
- 不租服务、不运行电脑服务程序。手机热点建立局域网即可，附近模式不依赖互联网；路由器的访客隔离或厂商热点限制可能阻止互访，须真机确认。
- Web 预览可检查附近入口、提示和同机玩法。查找、建房和实际连接需 Android。

## 自动化检查

正常开发终端沿用 `npm.cmd run check`。也可执行以下等价命令。

```powershell
node node_modules/typescript/bin/tsc --project tsconfig.json --noEmit
node node_modules/typescript/bin/tsc --project tsconfig.core.json
node --test tests/*.test.cjs
git diff --check
```

网络专项：`node --test tests/lan-match.test.cjs tests/lan-socket.test.cjs`。

真实 WebSocket 回环测试通过。客户端使用 Node 内置 WebSocket，房主使用与 Cocos 原生接口、连接状态一致的回环服务替身，在临时 TCP 端口验证握手、双方准备、发射、权威快照与退出。另有回归测试覆盖取消建房后收到迟到的监听成功回调，确保释放端口。原生模块运行仍需在 Android APK 上验证。

## 必须补做的实际验收

| 项目 | 验收操作 | 本批结果 |
| --- | --- | --- |
| 导入与菜单 | Creator 导入脚本及 `.meta`，检查房间列表、错误提示、取消和切回同机 | 导入、点房连接与取消的自动化回归通过 |
| 原有本地对局 | 双队选人、拖动发射、碰撞、进球与结束 | Web 已实测双队准备、发射和换手，其他规则通过自动化回归 |
| 原生能力 | 手机 A 建房后出现在 B 的列表，B 点击直接连接，房间满员后不再出现 | UDP 回环通过，用户已连通热点对局，房间发现细项待记录 |
| 热点对战 | 连续双方回合、不能操作对方、力量/技能、进球防重和复位 | 用户已完成热点试玩，细项待记录 |
| 状态同步 | 两端位置、技能/状态、比分、时钟、结束结果一致；客端平滑度与带宽 | 用户反馈其中一台运动顿挫，修复后待双机复测 |
| 赛后重开 | 双方重新准备才开始，新局ID更新、比分清零、阵容保留 | 规则自动化通过，真机待验 |
| 异常与清理 | 断热点、退出、切后台、连接/建房中取消、反复创建加入 | 部分生命周期自动化通过，真机待验 |

详细结果见 [1.5.4 热点房间查找与弧线瞄准](../worklogs/2026-12-08-aim-and-hotspot-rooms/b1.md) 与 [两种联机模式集成记录](../worklogs/2026-12-02-multiplayer-integration/b1.md)。
