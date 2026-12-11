# 电脑服务与远程大厅

## 手机怎么用

1. 两台手机安装预设了同一服务器入口的版本，打开「远程联机 · 连接电脑服务」。
2. 一方点「创建房间」，另一方在远程房间列表里点该房间加入。列表每 3 秒自动更新，也可以手动刷新。房间号可用于辨认房间。
3. 大厅显示这台服务器上的所有房间。等待中的房间可以加入。满员选人、比赛中和已结束的房间也会显示。每页最多四间，房间更多时点「下一页」。
4. 双方各自选人和准备，准备完成后自动开赛。电脑统一模拟物理、时钟、回合和比分。赛后点「再来一局」，双方再次准备。退出、切后台或断线会关闭房间。

玩家无需输入服务器地址、连接口令或房间码。两台手机和电脑需使用匹配的比赛协议和游戏配置。2026-12-11 加入精简运动包和同步瞄准，安装对应版本时需同步更新电脑服务。

## 当前固定入口

当前源码预设 `wss://deed-coasting-overstuff.ngrok-free.dev/football`，使用 ngrok 免费档分配给账号的固定域名。采用此配置重新构建的 APK 可沿用该地址。电脑服务和 ngrok 转发都要在线。 [免费档说明](https://ngrok.com/docs/pricing-limits/free-plan-limits)

在配置过转发的 Windows 电脑上，先从项目根目录启动电脑服务，再开另一个 PowerShell 窗口运行下方命令。首行只清除这个窗口继承的代理变量，使用免费档所需的直连方式。ngrok 凭据保存在当前 Windows 用户的配置目录。

```powershell
'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY' | ForEach-Object { [Environment]::SetEnvironmentVariable($_, $null, 'Process') }
& .\build\remote-service\ngrok\ngrok.exe http http://127.0.0.1:8766 --config "$env:LOCALAPPDATA\ngrok\football-bounce.yml" --inspect=false
```

通过 [公网健康检查](https://deed-coasting-overstuff.ngrok-free.dev/healthz) 可确认转发和电脑服务在线。浏览器首次打开可能显示 ngrok 提示页。游戏使用 WebSocket，连接时无需通过该页面。 [ngrok 浏览器提示说明](https://ngrok.com/docs/faq/browser-warning)

## 首次部署

1. 准备一个两台手机都可访问、有可信 TLS 证书的固定 `wss://` 入口，例如 `wss://play.example.com/football`。可用已有的反向代理或穿透入口，将 `/football` 的 WebSocket 升级转发到电脑的 `127.0.0.1:8766`。
2. 打包前，确认 [`LanSocket.ts`](../assets/scripts/adapters/network/LanSocket.ts) 中的 `remoteServerEndpoint` 指向目标入口，再用 Creator 3.8.8 构建 APK。固定域名和路径不变时，电脑重启或在入口后调整转发都可沿用同一安装包。
3. 电脑准备 Node.js 22 或以上及 npm，在项目根目录安装服务依赖。以后用第二行启动，窗口保持运行，按 Ctrl+C 停止。

```powershell
npm --prefix server ci --ignore-scripts --no-audit --no-fund
node server/start.cjs
```

电脑默认仅监听本机，由 TLS 入口负责转发。能访问该入口的玩家可以查看、创建和加入公开房间。电脑与公网入口都要保持在线，两台手机可各用移动数据或各自的 Wi-Fi。固定公网入口仍需要部署后实测。

使用 Cloudflare 时，可以给持久隧道绑定自己控制的域名。Quick Tunnel 的 `trycloudflare.com` 子域名只在当前 `cloudflared` 进程存活期间有效，重开隧道会换域名。 [Cloudflare 隧道说明](https://developers.cloudflare.com/tunnel/concepts/)

## 服务选项

| 环境变量 | 默认值 | 作用 |
| --- | --- | --- |
| `FOOTBALL_HOST` | `127.0.0.1` | 服务监听地址 |
| `FOOTBALL_PORT` | `8766` | 服务监听端口，`0` 供自动化测试分配临时端口 |
| `FOOTBALL_WS_PATH` | `/football` | 后端 WebSocket 路径，须匹配代理转发 |
| `FOOTBALL_MAX_ROOMS` | `4` | 同时房间上限，可配置为 1–16 |
| `FOOTBALL_MAX_CONNECTIONS` | `16` | 活跃和待握手 WebSocket 连接总上限，可配置为 2–64 |

本机端口冲突时可通过 `FOOTBALL_PORT` 调整，并同步修改代理的后端转发。`GET /healthz` 返回健康状态，房间列表通过游戏使用的 WebSocket 获取。

## 验证

```powershell
node server/start.cjs --check
node server/start.cjs --smoke-test
npm run check
```

`--check` 编译共享 TypeScript 并检查依赖。`--smoke-test` 启动仅本机可访问的临时服务，用真实 WebSocket 验证建房、浏览、加入、双方准备、权威发射与快照一致。完整记录见 [远程大厅工作日志](../worklogs/2026-12-09-remote-room-lobby/requirement-gap.md)。

异网真机验收使用两台分别联网的 Android 手机，验证大厅更新、点击加入、满房提示、双方发射、比分与时钟、结算、重开、切后台和服务停止。
