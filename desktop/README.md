# Eggist 轻量客户端

运行 `npm install`，再执行 `npm run build:desktop`。输出目录为 `dist/Eggist`，双击其中的 `Eggist.exe`。

客户端支持单实例、窗口位置恢复、自动启动后台服务、关闭前保存和外部链接交给浏览器。关闭窗口后，本地后台服务继续保留，避免中断任务和浏览器会话。

数据沿用用户目录的 `.eggist`。客户端界面缓存独立保存在 `%APPDATA%/Eggist`。浏览器中尚未发送的草稿和仅存在浏览器缓存的图片不会自动进入客户端，需要先在原页面保存或导出。

安装包中不包含 API 密钥。当前机器的配置可保存在 `.eggist/desktop.env`，仅支持 `DEEPSEEK_` 和 `SERPAPI_` 配置项。Codex 功能继续使用用户本机安装及登录的官方 Codex。

发布副本自带 Electron 和 Node.js，只收录本目录的运行资源。不要把 `server/.env`、用户数据、日志和 `.git` 加入分发文件。当前版本为 Windows 免安装目录，需整体保留，不能只移动 `Eggist.exe`。
