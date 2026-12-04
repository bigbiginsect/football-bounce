# 迁移后开发环境待核实项

更新日期为 2026-12-04。

当前工作目录为 `D:\GameProjects\football-bounce-git`。以下只记录当前会话实际发现的缺口；“既有路径未找到”不代表全机未安装。Creator 3.8.8 的实际可执行文件已于 2026-09-28 在 `E:\program files\cocs\Creator\3.8.8\CocosCreator.exe` 重新定位，启动日志确认版本 3.8.8 并完成资源导入；该环境项关闭。

| 项目 | 当前证据 | 关闭条件 |
| --- | --- | --- |
| Node.js / npm | 旧用户目录当前不存在，`npm.cmd` 不在 PATH；本批使用 Codex 随附 Node 24.19.0 / pnpm，仅用于安装 TypeScript 5.9.3 和自动化检查 | 项目日常终端可直接运行约定的 `npm.cmd ci`、`npm.cmd run check`，记录实际 Node/npm 版本与路径 |
| Android 工具链与真机 | 项目内的独立工具链已生成并校验 ARM64 APK。用户确认 1.4 在 vivo X100s（Android 14、OriginOS 4）已可玩。ADB 仍待连接。见 [1.4 试玩确认](worklogs/2026-12-04-android-startup-diagnostics/b4.md) | 完整本地对局逐项复测。双机按路线图跟踪 |

所有环境项补齐并实测归档后删除本文件，同时更新 `AGENTS.md` 的环境表。
