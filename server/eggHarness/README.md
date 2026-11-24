# EggHarness 完整原生集成

Eggist 启动官方 Harness 完整 Web profile 与配套 Web Client。对话、分析、工具过程、轨迹、自动化任务、插件管理、模型和通用设置均由原生系统提供。白板卡片保存布局，绑定到同一个持久 Session。

## 启动

需要 Node.js ≥24.9。首次在本目录执行 `npm ci --omit=dev`；需要从插件页安装额外插件时，还须安装 pnpm。然后在 `peace_and_love/` 运行：

```powershell
node server/proxy.js
```

打开 <http://localhost:3001>。首次启动完整 Host 通常需要十几秒。直接双击 HTML 仍可打开旧演示界面，完整 Agent 功能须通过这个本机服务使用。

启动时会依次显示连接服务、启动服务、加载界面的进度。宿主与原生页面会重复确认就绪状态；界面加载超过 30 秒会提供“重新连接”，重新连接保留白板和对话记录。更新接入代码后可用 Ctrl+F5 刷新页面。

## 模型与搜索

在 `server/.env` 配置 `DEEPSEEK_BASE_URL`、`DEEPSEEK_API_KEY` 和 `DEEPSEEK_MODEL`。它们初始化一个名为 `eggist-env` 的 OpenAI Chat Completions 兼容提供商。模型须支持工具调用和流式回复；推理能力、档位和其他协议可在原生模型设置中配置。

ENV 默认值写入原生可编辑配置，界面修改可以保存。ENV 内容不变时，重启保留界面修改；明确改变模型名或 API 地址时，下次启动重新应用对应 ENV 默认。单个会话的模型选择由原生 Session 管理，白板发送沿用该会话的选择。

默认搜索走 Harness 的 DeepSeek Search API，抓取走原生 HTTP provider。搜索和对话的配置分开：使用其他对话网关时，可设置 `DEEPSEEK_WEB_API_KEY` 和 `DEEPSEEK_WEB_BASE_URL`，后者默认为 `https://api.deepseek.com/v1/tools`。原生“插件 → 网页搜索与获取”也能编辑提供方。配置了 `SERPAPI_KEY` 时，初始化搜索提供方为 Eggist SerpAPI；原网页搜索面板继续使用该凭据。移除独立搜索密钥后重启，会恢复到对话密钥作为搜索后备。

## 数据与白板

默认数据根为本目录 `.data/`，可通过 `EGGIST_HARNESS_HOME` 指定独立目录。会话日志、附件、任务、配置和凭据均由原生持久化服务保存；`eggist-bindings.json` 保存项目、卡片、Session 和消息锚点映射。旧浏览器存档在首次导入前备份到 `eggist-browser-backup.json`；重复导入沿用原生 ID。

白板分叉按消息事件边界创建 Session；原生分叉在创建时把实际父会话写入原生日志头。原生新对话和分叉会生成对应卡片。复制卡片导入独立会话并校验附件；删除卡片隐藏绑定，保留原生日志以支持撤销。旧存档没有保存过的工具过程保持缺省。

任务由常驻 Host 调度，关闭浏览器后仍可运行；退出代理会停止 Host。重新启动后的补发行为遵循原生调度器规则。

## 发布与回退

发布只需 `peace_and_love/` 内的运行文件及本模块生产依赖，不依赖外层克隆仓库、设计资源或测试目录。可以携带同平台的 `node_modules/`，或在目标机器通过锁文件安装。发布程序包排除 `.git/`、`server/.env`、`.runtime/` 和 `.data/`；个人 ENV 与 `.data/` 单独备份和恢复。原生设置可能在数据目录保存凭据，该目录不应提交到 Git。

`EGGIST_CHAT_ENGINE=proxy` 并重启，可回到旧直接模型调用和旧对话界面。旧的逐轮 Harness 接口保留用于兼容，完整模式的白板与对话使用常驻原生 Session。成果、对比和手动搜索保留原接口。

## 上游版本与许可

运行时统一锁定官方 `@deepseek-ai/dsh@0.2.2-rc.1`，Host、Client 和原生插件使用同一套发布版本。本地克隆的较晚版本仅作开发参考；其后新增的功能不包含在这个锁定版本中。

上游 MIT 许可证和各依赖的第三方声明随生产依赖保留，见 `node_modules/@deepseek-ai/dsh/LICENSE` 以及各包许可证。应用自己的额外导航复用已登记的 Tabler 图标；原生界面及资源来自上述同版官方发行包。
