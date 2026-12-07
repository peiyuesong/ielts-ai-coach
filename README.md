# 英语AI陪练 · 学习监督系统

[![License: AGPL v3](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)
[![PWA](https://img.shields.io/badge/PWA-ready-5b8cff.svg)](docs/部署.md)
[![No build](https://img.shields.io/badge/build-none-brightgreen.svg)](#)
[![Vanilla JS](https://img.shields.io/badge/vanilla-JS-yellow.svg)](#)
[![Zero deps](https://img.shields.io/badge/dependencies-0-success.svg)](#)

**English** · A zero-backend, browser-based IELTS / CET-6 practice app: speaking timer with 4-criteria scoring, writing correction, listening playback with dictation diff, 4 vocabulary decks with spaced repetition, intensive reading, and a study supervisor with weekly reports.
No build step, no framework, no server — just static files. Bring your own OpenAI-compatible API key.

---


> 一个纯前端的雅思 / 六级 AI 陪练工具：口语计时与评分、写作批改、听力播放与听写、四套词汇卡、精读工作台、学习监督与周报。
> 无需后端，浏览器打开即用；可以本地跑、局域网跑，也可以部署成网页应用（PWA）。

![对话页](screenshots/01-chat.png)

## 功能

| 模块 | 说明 |
|---|---|
| 对话 | 接入任意 OpenAI 兼容接口，五种模式（总教练 / 口语 / 写作 / 听力 / 六级），流式输出 |
| 口语 | Part1-3 题库、准备与作答计时、录音回放、语音转写、四项评分、示范朗读 |
| 写作 | Task1/2 题库与自定义题目、字数统计、限时计时、四项评分、逐句修改、手写拍照转文字 |
| 听力 | 三级目录（书 / Test / Section）、倍速、循环、后退 5 秒、听写逐词比对 |
| 词汇 | 单词 / 词伙 / 句型 / 听力词 四套卡，SM-2 简化间隔重复，听音拼写 |
| 监督 | 考试倒计时、每日任务、番茄钟、双周模考折算、错题统计、成就、每周弱项报告 |
| 精读 | 导入 txt/md 逐段阅读，AI 讲解 / 翻译 / 选词，阅读计划 |
| 中英挖词 | 把中文段落里的实词换成英文，遮住英文自测，一键入词库 |
| AI 故事 | 按题材与篇幅生成中英混排故事，可用自己的生词，支持连载与章节管理 |
| 资料库 | 导入自有笔记，本地切块索引，问答时检索增强 |

## 快速开始

### 方式一：本地服务器（推荐，功能完整）

```bash
# 需要 Node.js 18+ 或 Python 3.8+（任选其一）
双击 启动服务器.cmd
# 浏览器自动打开 http://localhost:8080/
```

> `server.js` 会把网页根目录设为上一级，便于把音频放在 `../资料/` 下。

### 方式二：任意静态服务器

```bash
npx serve .
# 或 python -m http.server 8080
```

### 方式三：部署到静态托管

把整个目录上传到 Cloudflare Pages / GitHub Pages / 任意静态空间即可。
以 https 访问时支持「添加到主屏幕」（PWA），见 [docs/部署.md](docs/部署.md)。


## 一键部署

[![Deploy to Netlify](https://www.netlify.com/img/deploy/button.svg)](https://app.netlify.com/start/deploy?repository=https://github.com/peiyuesong/ielts-ai-coach)

> 点上面的按钮 → 授权 Netlify → 自动拉取本仓库并部署，几十秒后得到一个 `https://xxx.netlify.app` 网址。
> 纯静态，无需构建命令，发布目录填 `/` 即可。

**Cloudflare Pages 手动部署**：Dashboard → Pages → Create a project → Connect to Git → 选本仓库 →
Framework preset 选 `None`，Build command 留空，Output directory 填 `/` → Save and Deploy。

**本地 / 其他**：见 [docs/部署.md](docs/部署.md)。

## 配置 API Key

1. 打开页面右上角齿轮
2. 选服务商预设（DeepSeek / Kimi / 智谱 / OpenAI），或手动填 Base URL
3. 填入自己的 API Key → 测试连接 → 保存

Key 只存在浏览器 localStorage，不会上传到任何服务器。

> 手写拍照转文字需要**支持图片的模型**（如 `moonshot-v1-8k-vision-preview`、`glm-4v-plus`、`qwen-vl-max`）。

## 听力音频（可选）

程序不附带任何音频。把 mp3 按下面的结构放到仓库根的 `audio/` 下，再生成索引：

```
audio/剑01/Test1/S1.mp3
audio/剑21/Test3/S2.mp3
```

```bash
node tools/gen-audio.js          # 扫描 ./audio
node tools/gen-audio.js D:\mp3   # 或指定任意目录
```

脚本会生成 `data/audio.js`。也可以只用「选择本机音频」手动载入文件。

## 目录结构

```
index.html            入口
core.js               基础工具、存储、SM-2、分数换算
app.js                业务逻辑（各页签 + 精读 / 挖词 / 故事 / 识图等模块）
supervision.js        学习监督页
style.css             样式
server.js             本地静态服务器（Node，零依赖）
serve.ps1             本地静态服务器（PowerShell，备用）
data/bank.js          题库与词库（口语 / 写作 / 词汇）
data/audio.js         音频索引（默认空）
icons/                PWA 图标
docs/                 使用与部署文档
screenshots/          界面截图
```

## 数据与隐私

- 所有记录存在浏览器 `localStorage` 与 `IndexedDB`
- 没有账号系统，没有服务端，不收集任何用户数据
- 换设备请先在设置中导出 JSON，再在新设备导入

## 常见问题

**打不开 / 白屏**：确认通过 `http://` 打开，而不是直接双击 `file://`（部分浏览器限制）。

**提示连接失败**：检查 Base URL 是否含 `/v1`、Key 是否有效、网络是否可达服务商。

**改了代码但页面没变**：静态资源带版本参数，改完刷新一次；部署到 CDN 时注意缓存。

## 免责声明

本项目是学习辅助工具，评分与批改结果由所接入的大模型生成，仅供练习参考，不代表官方考试结果。
项目不包含任何第三方教材、真题或音视频文件；使用者应自行确保所用学习资料的合法来源。

## License

[AGPL-3.0](LICENSE)

简单说：可以自由使用、修改、商用；但如果你把它改成在线服务提供给他人，需要开源你的修改。
