# 开发与验证

启动先显示模式菜单。选择“同机双人”进入蓝红两队选人流程。附近模式使用手机房主，另一台手机填写房主地址加入，各自配置自己的队伍。已完成 Creator 导入与真实 WebSocket 回环，Android 双机测试待验收。详见 [附近联机试玩](lan-playtest.md)。

“远程联机 · 连接电脑服务”由电脑运行 `node server/start.cjs`。先用 `npm --prefix server ci --ignore-scripts --no-audit --no-fund` 安装服务依赖。为 APK 预设可信的 `wss://` 入口后，玩家可以创建房间或从大厅点选加入。电脑用共享 LocalMatch 和 Box2D 权威模拟。Android 跨网验收仍待完成。详见 [远程试玩](remote-playtest.md)。

引擎固定为 Cocos Creator 3.8.8。通过 Dashboard 导入本仓库根目录，不能再创建同名子目录。启动场景为 `assets/scenes/Boot.scene`，双击打开后，在顶部预览平台选择 **Preview In Editor（编辑器内）**，点击运行。当前首先出现蓝队统一选人页面：上方三个阵型及五名首发，下方仅显示候补仓库，采用四列竖卡，仅展示头像、姓名和能力档颜色。上滑连续浏览全部候补、下滑返回球场；普通滑动不换人。按住球员约 0.2 秒后拖动，拖到首发位置松手替换，原球员自动回仓；长按首发拖到另一首发位置交换。仓库深处抓人后靠近视口顶部，检查页面自动滚回球场、头像保持跟手、落点正确。切换阵型只改站位，标题和确认操作固定；轻点首发或候补查看信息，关闭后保留滚动位置；检查能力档颜色、长姓名、俏皮话和技能说明无重叠或越界。取消和第二触点不修改名单。确认蓝队后为红队重复操作，双方确认后进入 3 分钟对局。检查不同精度的三层无箭头瞄准线长度、不同力量的力度盘上限；首次开球直接入门应提示“开球违例”、比分不变、双方复位并换边开球，正常开球结束后的进球仍应计分。最后检查比分、比赛/回合时间、重新开始和赛后“调整阵容”。检查控制台无新增脚本错误，停止并再次运行。普通场景编辑视图不能代替实际运行。阶段 1 回归见 [试玩与调参](stage1-playtest.md)，阶段 2 规则与验收状态见 [需求与差距](../worklogs/2026-09-22-stage2-local-match/requirement-gap.md)。外部浏览器为可选调试方式。

编辑器内运行预览、浏览器预览均不能替代最终 Android 真机验收。依据：[Creator 3.8 官方预览调试说明](https://docs.cocos.com/creator/3.8/manual/zh/editor/preview/)。

## 首次打开与检查

1. 用 3.8.8 打开根目录，等待资源导入和脚本编译完成。编辑器生成 `temp/tsconfig.cocos.json` 及引擎声明，不要手工补造这些文件。
2. 安装 Node.js 22；本机已验证 22.23.2 / npm 10.9.8。在根目录执行 `npm.cmd ci --ignore-scripts --no-audit --no-fund`。
3. `npm.cmd run typecheck`：检查全部游戏 TypeScript，继承 Creator 生成配置。工程启用 strict，仅跳过第三方声明内部检查。
4. `npm.cmd test`：编译纯核心/应用模块到忽略的 `.test-output/`，再运行 Node 内置测试；不需要启动 Creator，也不需要引擎声明。
5. `npm.cmd run check`：顺序运行完整类型检查与核心测试。仅检查纯模块可用 `npm.cmd run typecheck:core`。
6. 日常运行 `git status --short`、`git diff --check`。提交 `package-lock.json`、共享设置以及资源对应的 `.meta`。

PowerShell 使用 `npm.cmd` 无需修改执行策略。若旧终端找不到 Node/npm，重启终端及其宿主应用，使用户 PATH 生效。完整类型检查报告缺少 `temp/tsconfig.cocos.json` 时，先打开工程等待导入；独立核心测试仍可单独执行。

## 长期分支与更新流程

- `main` 是完整游戏的可玩主线，当前包括 1.5.5 的同机、附近及远程入口和比赛功能。玩法、物理、联机及界面在这里集成。
- `codex/player-warehouse` 专门新增或修改球员资料，主要入口是 `assets/resources/config/players.json`（属性与技能配置）和 `assets/resources/portraits/`（头像及 `.meta`）。分支保留从 main 同步的完整工程以预览和跑测试。新技能所需的通用规则支持随 main 集成，球员的技能数值仍在 warehouse 配置。
- 开始球员工作前先检查工作区并保护未提交修改，执行 `git fetch --all --prune`；在 main 用 `git merge --ff-only origin/main` 更新，若发生分叉先检查双方提交再普通合并，禁止强推或丢弃工作。在 warehouse 同样先同步其 origin 分支，再 `git merge main` 同步集成进度。
- 球员更新在 warehouse 开发，按工作日志规范提交；类型检查、测试和对应 Creator 试玩通过后，在 main 执行 `git merge codex/player-warehouse`，验证并正常推送 main。随后回 warehouse 执行 `git merge main` 并正常推送。使用前均需确认当前分支及工作区状态。
- main 的其他更新也需定期合并到 warehouse；双方有独有提交时逐项保留有效内容并解决冲突，不能用整边覆盖。一次性功能分支仅在有效提交均已进入 main、必要检查通过且远端推送成功后删除。

分支整合和版本归档见 [2026-12-08 整理记录](../worklogs/2026-10-22-branch-consolidation/b3.md)。

## 代码与状态边界

- `core/`：纯 JSON 类型及命令校验，无 `cc`、网络、系统时钟依赖。
- `application/LocalMatch.ts`：比赛状态唯一写入入口。初始化只接受可信应用创建的状态；执行时另传会话身份，不能拿载荷自报身份代替。快照和命令记录返回深拷贝。赛前名单与阵型由 `application/LineupEditor.ts` 独立接收编辑意图，双方确认后把阵型预设转换为坐标并经 `validateLineups` 提交，不直接修改比赛状态。
- 发射方向采用单位向量，数值误差允许 `1e-6`，力度为 `(0, 1]`；输入层在球场坐标中反向映射拖动，死区取消，不提交零力度命令。
- 最近 100 条命令的 ID 保持去重；超过上限后与命令历史同步淘汰。回合号必须完全相等，过期与未来命令均拒绝，不排队。正式流程为 `Aiming → Simulating → Resolving → Aiming / Finished`；普通停止后换手，开放比赛进球后由失球方行动。比赛开始及每次复位后的第一次有效发射属于开球回合，直接入门判违例、不计分、复位并换边开球；未发射的瞄准超时换边后仍保持开球限制。
- 最近100条命令及100个关键快照返回深拷贝；物理异常恢复发射前身体状态且比赛时间不倒退。GameState v6保存模式、随机状态、双层时钟、比分、开局位置、开球限制和终局，可用可信快照重新构造LocalMatch。附近/远程均以完整快照同步显示；尚无持久化或断线续局，不承诺跨设备物理确定性。
- `adapters/physics/CocosPhysics.ts` 实现固定步 Box2D、上下球门通道及球门边界；`Boot.ts` 组合会话、当前行动方触摸和视图。`PrototypeView.ts` 只绘制状态，`PrototypeConfig.ts` 集中定义并校验物理与标准模式参数。规则核心没有 `cc` 依赖。
- 手机和电脑权威适配器在固定步内共用 `core/BallRolling.ts` 的低速滚阻。`BallSurface.ts` 用权威位移和物理自旋绘制球面，版本和参数随物理配置指纹校验。 [1.5.5 施工记录](../worklogs/2026-12-08-football-rolling/b1.md)
- 附近模式由 `application/LanHost.ts` 为每条连接分配红方身份，经LocalMatch校验操作并发布完整权威快照；`LanClient.ts`只校验/展示快照，不运行LocalMatch或物理。`core/LanProtocol.ts`包含有界消息解析、配置内容指纹及快照校验，`adapters/network/LanSocket.ts`隔离原生服务端和标准客户端。`LanController.ts`组合模式菜单、双方独立选人和生命周期；首版20Hz快照及阶段转换即时发布，1秒心跳、8秒超时。赛后新轮次要求双方重新准备，旧命令/快照不跨局复用；退出/切后台中止本场，不能恢复或自行判胜。
- 远程由 `RemoteGateway.ts` 校验首包、口令和版本，分配房间及双连接席位。`RemoteRoom.ts` 复用 LanHost 的权威流程，将快照发送给两台手机。`Box2DPhysics.ts` 接收电脑入口注入的 Box2D 模块，复用球场、属性与技能映射、接触、弧线和贴墙规则。1.5 的联机协议为 v3，手机和电脑服务须使用同版本源码。客户端发送归一化弯度，权威端根据球员属性与瞄准方向派生弧线并模拟碰撞。见 [1.5 的试玩与接手记录](../worklogs/2026-12-04-power-disc-curved-aim/b1.md)。

运行时采用 720×1280 设计分辨率、SHOW_ALL 等比适配；场内 6.8×10.5 米，位置与速度使用米和米/秒。状态坐标不受 UI 缩放影响。stage2-001 的球门宽 2.4 米、深 0.6 米是可调整初值；当前开局坐标来自 `2-1-2`、`2-2-1`、`1-2-2` 三个赛前阵型预设，不支持自由摆位。

## 资源与交付

资源及目录的 `.meta` 由 Creator 生成，移动资源时同步移动，避免 UUID 丢失。`library/`、`temp/`、`profiles/`、依赖、日志和包产物不入库；`native/`、`build-templates/` 不整体忽略，后续定制文件按需维护。不要提交签名密钥。

本机 Android 工具链在 `build/android-toolchain/`。2026-12-04 用户确认 1.4 ARM64 试玩包可在 vivo X100s（Android 14、OriginOS 4）上游玩，构建号为 5。工具版本、产物和真机反馈见 [1.4 迭代与试玩确认](../worklogs/2026-12-04-android-startup-diagnostics/b4.md)。完整本地对局和双机联机继续按 [路线图](../ROADMAP.md) 验收。

本机已签名的各版本 APK 归档在 `apks/`，构建输出仍在 `build/`。归档时保留原有版本化文件名、验证签名并更新清单。 [APK 版本清单](../apks/README.md)

## 心理与半场技能试玩

在 warehouse 当前版本停止后重启预览，查看红↑/无箭头/绿↓；同次运行中反复打开详情、切换两队、调整阵容、重开比赛，确认状态保持。属性值可超过100，绿色括号增量与最终值一致，五颗水晶到100封顶。将齐祖/甜菜放入首发后检查详情的开局光环预览，并实际把本人发射穿越中线：己方半场强化本队、对方半场削弱对手，红蓝两队镜像一致。检查力量/精准映射、旧强力发射和追加行动、进球复位、状态箭头与HUD；本批尚未执行Creator运行试玩。参数与尚待确认事项见 [需求](../worklogs/2026-10-22-player-condition-auras/requirement-gap.md)。
