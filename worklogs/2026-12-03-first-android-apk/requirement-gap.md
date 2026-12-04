# 首个 Android 测试 APK

日期为 2026-12-03。基于当前 `codex/player-warehouse` 工作区，包含本批前已完成的联机握手清理。用户要求生成可安装的测试 APK，并确认可以在本机项目目录准备独立 Android 工具链。

## 目标与范围

- 使用 Creator 3.8.8、`Boot.scene`、项目原有原生模块配置构建首包。暂用 ARM64、调试签名和竖屏，便于验证同机和联机流程。
- 工具链、构建工作区及输出放在项目的 `build/` 下。记录实际 JDK、SDK、NDK、Gradle、构建入口和 APK 路径。
- 验证生成产物的结构、签名和原生库。安装启动、附近双机及异网双机单独记录实际验收结果。异网联机沿用电脑服务与可达入口。

## 开始前状态

- Creator 3.8.8 的 Web 构建、167 项自动化测试和电脑联机本机自检通过。Android 尚无生成或安装证据。见 [上批记录](../2026-12-02-multiplayer-integration/b2.md)。
- 当前终端未发现可用的 JDK、SDK、NDK 或系统 Gradle。编辑器模板使用 SDK 36、Android Gradle 插件 8.10.1 和 Gradle Wrapper 8.11.1。

## 验收条件

- 使用实际 Android 工具链生成可安装的 APK，确认签名校验通过、启动场景随包、包含预定 ABI 及附近联机依赖的原生模块。
- 记录真机是否可用以及安装启动、触摸、本地对局和两种联机的实测范围。
- 正式发布签名、上架及配置公网入口由后续验收跟踪。

## 当前结果

- 已生成 `build/football-bounce-playtest-arm64.apk`。签名、清单、启动场景、归档对齐和原生 WebSocket Server 检查通过。ADB 未枚举到设备，安装与对局待验。详见 [施工记录](b1.md)。
