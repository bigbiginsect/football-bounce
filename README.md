# 足球弹弹乐

基于 Cocos Creator 3.8.8 / TypeScript 的手机 2D 桌球式足球游戏。

`main` 当前为 1.5.5，包含本地双人对局、附近房间和远程联机入口。用 Cocos Creator 3.8.8 打开仓库根目录，在 `assets/scenes/Boot.scene` 中运行预览。1.5.5 已通过 Creator 网页实玩、179 项自动化测试和 Android 签名校验。Android 真机手感及双机验收仍在跟踪。 [1.5.5 验证记录](worklogs/2026-12-08-football-rolling/b1.md)

标准模式为 3 分钟、每队 5 人，拥有三个赛前阵型。赛前长按候补拖动换人，轻点查看详情；比赛中反向拖动己方球员瞄准，用第二指横拉瞄准线调整弧度。球员目录有 22 人，包含心理状态及七类技能。 [比赛规则](worklogs/2026-09-22-stage2-local-match/requirement-gap.md) [球员与阵容](docs/player-assets.md)

## 分支和安装包

- `main` 保存完整游戏，整合玩法、物理、联机和界面的改动。
- `codex/player-warehouse` 专门维护球员目录、属性、技能配置和头像。新增或改球员从这里开始，验证后合回 `main`。
- `apks/` 保存各版本的本机安装包，Git 同步版本清单。 [APK 版本清单](apks/README.md)

## 开发和试玩

- [分支与版本归档记录](worklogs/2026-10-22-branch-consolidation/b3.md)
- [开发与验证](docs/development.md)：打开工程、安装依赖、类型检查和独立测试。
- [阶段 1 试玩与调参](docs/stage1-playtest.md)：操作步骤、人工验收清单、参数默认值与修改方法。
- [阶段 2 需求与差距](worklogs/2026-09-22-stage2-local-match/requirement-gap.md)：完整对局规则、阵型边界与验收状态。
- [球员资产录入流程](docs/player-assets.md)：统一头像提示词、目录和属性映射、后续新增步骤。
- [路线图](ROADMAP.md)：阶段范围与实际验收状态。
- [协作约定](AGENTS.md)：架构、资源、日志和交付规范。
- [阶段 0 需求与差距](worklogs/2026-09-20-stage0-foundation/requirement-gap.md)。

- [附近联机试玩](docs/lan-playtest.md)
- [远程联机试玩](docs/remote-playtest.md)
