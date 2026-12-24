# Cloudcampus Helper

本地 H5P 作业助手：用已登录的浏览器会话读取课程、抽取题目与周语境、生成答案、在真实 H5P 组件里填写并截图，最后按 `--submit` 决定是否点 Check / Submit Report / Finish。

仓库只包含源码、测试和文档。登录态、课程数据、运行截图和 API key 都不进版本库。不做指纹伪装、反检测或验证码绕过；只有串行执行、固定间隔和断点续跑。

> 使用前请确认课程或学校允许这种自动化，并自行承担使用后果。本项目面向个人学习辅助，不保证成绩或完成状态。

## 功能

- 复用一次手动 Okta 登录，之后自动进入课程。
- 按周抓取 H5P 活动、题目和课文语境。
- 有答案键时零模型调用；无答案键时主模型作答，Gemini 独立审查。
- 在真实 H5P UI 里填写、Check、Finish、Submit Report。
- 读取成绩册（grade report），找出未提交的 Moodle 作业（`mod/assign`），支持在线文本、文件上传或两者同时提交。
- 每个活动保存填写前/后截图和 Markdown 报告。
- 断点续跑：会话过期暂停，重新登录后只补未完成项。

## 环境

- Node.js 20+（开发环境为 Node 26）
- Playwright Chromium（`npm install` 自动准备）
- 可选：DeepSeek API key（无答案键的题目）
- 可选：Gemini API key（独立审查、Essay 主答）
- WSL2 + WSLg 下无头模式不需要显示器；有头模式走 Wayland

## 安装

```bash
git clone https://github.com/Korotomx/cloudcampus-helper.git
cd cloudcampus-helper
npm install
cp config.example.json config.json
cp .env.example .env      # 按需填 DEEPSEEK_API_KEY / GEMINI_API_KEY
```

编辑 `config.json`：

- `baseUrl`：Moodle 站点根地址
- `courseId`：课程 id，即 `course/view.php?id=` 后面的数字
- `semester`：数据目录名，例如 `2026-autumn`
- `runsDir`：截图和报告输出目录；默认 `runs`，可写绝对路径
- `activityDelayMs`：活动间间隔，默认 5000
- `activityRetries`：失败重试次数，默认 2
- `geminiModel`：默认 `gemini-3.5-flash-lite`

`config.json`、`.env`、`profile/`、`data/`、运行产物目录都已加入 `.gitignore`。

## 登录

```bash
npm run login
```

浏览器会打开课程页。手动完成 Okta 登录（含 MFA），进到课程页后脚本自动保存 `profile/storage-state.json` 并退出。之后 `extract` / `solve` / `run` 直接复用。

会话过期时重新 `npm run login`，再跑 `run --all --only-incomplete` 从断点继续。

## 常用命令

| 命令 | 作用 |
|---|---|
| `npm run smoke` | 登录并抓课程结构 + 第一个 H5P，不提交；用于改版后 smoke |
| `npm run probe` | 同上；可加 `--activity <index\|url>` 指定活动 |
| `npm run extract -- --all` | 抓全课程所有 H5P 活动，写 `data/<semester>/<section>/` |
| `npm run extract -- --section 5` | 只抓某一节 |
| `npm run solve -- --all` | 离线生成答案；有答案键时不调用模型 |
| `npm run solve -- --section 5` | 只解某一节 |
| `npm run run -- --all --only-incomplete` | 全课程 dry-run：填写 + 截图，不提交 |
| `npm run run -- --section 5` | 单节 dry-run |
| `npm run run -- --all --only-incomplete --submit` | 全课程正式提交 |
| `npm run run -- --section 5 --activity 668195 --submit` | 只提交一个活动 |
| `npm run run -- --all --only-incomplete --include-empty --submit` | 连没有题目的 H5P（如 InteractiveBook）也打开并提交 |
| `npm run grade` | 读取成绩册，列出未评分的作业和 H5P |
| `npm run grade -- --json` | 同上，输出 JSON：`total`、`assignmentGaps`、`h5pGaps` |
| `npm run assign` | 作业 dry-run：填写/上传到表单、截图，不保存 |
| `npm run assign:submit` | 正式提交所有未提交作业 |
| `npm run assign -- --verify` | 只检查每个作业的提交状态，不填写、不提交 |
| `npm run assign -- --id 666033 --submit --accept-statement` | 只提交一个作业，并接受提交声明 |
| `npm run dashboard` | 启动本地只读观察台：课程选择、任务清单、完成进度、实时动态（默认 `http://127.0.0.1:4173`，`--port` 可改） |

通用参数：`--headless`、`--force`（重做已完成/已提交）、`--activity <id>`、`--id <cmid[,cmid]>`、`--include-empty`、`--accept-statement`。

多课程：用 `--course <id>` 临时切目标课程，并同时用 `--semester <name>` 给这门课单独的数据目录（例如 `2026-autumn-12821`），避免不同课程混在同一个 `data/<semester>/` 和 runs 目录；运行 extract / solve / run / assign 时会在 `data/<semester>/course.json` 记录 courseId，观察台据此切换课程数据。

## 观察台（操作引导）

```bash
npm run dashboard            # http://127.0.0.1:4173
npm run dashboard -- --port 5000
```

- 课程下拉：登录态有效时从 Moodle 读取已选课程；登录过期会回退到本地当前课程并提示先 `npm run login`。
- 任务清单与进度：读取 `data/<semester>/` 与 `<runsDir>/<semester>/`（H5P 活动 + `mod/assign` 作业），每 5 秒刷新。
- 操作引导：页面按钮封装完整流程——登录 / 抓取 / 生成答案 / dry-run / 提交 H5P / 作业检查、预览、提交；由后台子进程执行现有 CLI，同一时间只允许一个任务，可点「停止」取消，输出实时进入右侧动态。
- 提交保护：「提交 H5P」「提交作业」必须经过确认框并勾选确认；提交作业还需额外接受 submission statement；`assign-submit` 会传 `--accept-statement`。
- 实时动态：读取 `<runsDir>/<semester>/activity.jsonl`，在 `solve` / `run` / `assign` 运行时实时显示脚本与模型（DeepSeek / Gemini）正在做的事。
- 其他课程本地尚无数据时会显示提示；选中该课程直接点「抓取」会使用 `--semester <当前 semester>-<courseId>` 的独立数据目录。

## 推荐流程

1. **开学 / 换课**：改 `config.json` 的 `baseUrl`、`courseId` 和 `semester`。
2. **登录一次**：`npm run login`
3. **抓取与解答**：`npm run extract -- --all`，然后 `npm run solve -- --all`
4. **先 dry-run**：`npm run run -- --all --only-incomplete`
5. **看截图**：`<runsDir>/<semester>/<section>/<activityId>/before.png` 和 `after.png`
6. **确认后提交**：`npm run run -- --all --only-incomplete --submit`
7. **期末补漏**：重复第 4–6 步；已完成和本地已提交的活动会跳过。

## 产物位置

默认输出在仓库内；把 `runsDir` 指到其他磁盘可以避免截图和报告占用项目盘：

```json
{ "runsDir": "/mnt/d/cloudcampus-helper/runs" }
```

```
data/<semester>/<section>/
  questions.json     题目、空位/选项、词库、答案键是否存在
  context.md         本周课文、词汇、活动文本
  answers.json       答案 + 来源 + 置信度 + 校验状态
data/answer-cache.json   跨周答案缓存

<runsDir>/<semester>/<section>/
  <activityId>/before.png, after.png
  run-<timestamp>.json     运行 manifest
  report-<timestamp>.md    单节报告
<runsDir>/<semester>/course-report-<timestamp>.md   全课程报告

profile/storage-state.json  登录态（gitignore）
fixtures/                   probe 抓取的调试快照（gitignore，可随时删）
```

报告包含：完成/跳过/未完成/失败、Check/Finish 得分、答案来源（答案键 / 主模型 / 缓存）、标红题、低置信简答、耗时。token 用量目前未逐条记录，报告里以调用来源计数代替。

## 作业（mod/assign）

成绩册里的 `mod/assign` 项目通常是 H5P 之外的另一个缺口。流程：

```bash
npm run grade                 # 看还有哪些作业是 "-"
npm run assign                # dry-run：填写/上传、截图，不保存
npm run assign:submit         # 正式提交（默认要求显式接受提交声明）
```

作业内容放在 `data/assignments/answers.json`，以课程模块 id 为键：

```json
{
  "666033": {
    "title": "Reflection (p. 27)",
    "text": "Online text or the file content.",
    "file": { "type": "docx", "name": "response.docx" }
  }
}
```

- `text`：在线文本内容；也会作为文件内容的正文。
- `file.type`：`docx` 或 `png`；`layout` 可用 `mindmap`、`poster`、`edited-work`。
- `docx` 用本机 LibreOffice 生成，`png` 用 `rsvg-convert` 生成；二者都要求本机已安装。
- 有在线文本和文件两种提交方式时，会同时填写/上传。
- Moodle 的 `submissionstatement`（“这是我的原创作业”）不会被静默勾选；必须加 `--accept-statement`，或先在 dry-run 里确认声明文本。

## 答案策略

- H5P content JSON 带答案键：直接用键，不调用模型，也不送审。
- 无答案键的客观题：DeepSeek 主答 + Gemini 独立审查；分歧则 DeepSeek 参考重答，仍分歧标红提交。
- 简答/作文：单次作答，标低置信。
- Gemini 限流/额度不足：回退 DeepSeek 审查，报告标「无独立意见」。
- 词库/格式校验失败：自动重问一次；仍失败标红提交。

## 已覆盖的 H5P 类型

- Blanks
- DragText
- SingleChoiceSet
- InteractiveBook（多章/多节，含 Summary & Submit Report）
- QuestionSet（MultiChoice / TrueFalse，随机题序，未答点跳转，Finish）
- SortParagraphs（按内容顺序重排）
- Flashcards（逐卡填答案 + Check）
- FindTheWords（读取 H5P 实例的网格，真实拖选找词）
- Essay（无答案键时用 Gemini 生成，标低置信）

未覆盖或未验证的库会写进 `questions.json` 的 `unsupported`，并在运行报告里体现。Moodle 原生 quiz 路径已预留但尚未验证（当前课程没有 quiz 活动）。

## 运行时与成本

- 每个 H5P 约 8–15 秒；40 多个活动约 10–20 分钟，另有活动间隔。
- 有答案键的课程：0 模型调用、0 token 成本。
- 无答案键：按题量调用 DeepSeek；Gemini 免费层审查。报告里有调用来源计数。

## 维护

- 站点改版后先跑 `npm run smoke`，看 probe 产物和选择器是否仍匹配。
- 选择器集中在 `src/h5pDriver.js`；站点、课程、学期、间隔在 `config.json`。
- 同一方案最多试 2 次；两次不过就停下来看日志，不连续换方案。
- 模块依赖方向见 `docs/ARCHITECTURE.md`；`test/architecture.test.js` 会在 `npm test` 里检查边界。
- 本地提交前跑 `npm test`（87 个测试）。

## 安全与隐私

- `profile/storage-state.json` 是可直接登录的会话 cookie，等同于密码，不要提交或分享。
- `data/` 含课程原文和答案；`runsDir` 的截图也可能含课程内容，默认都不进版本库。
- API key 只从 `.env` 或本机密钥文件读取，不写入日志。
- 只在题目没有答案键时才把题干和语境发给模型 API；审查请求只带题目、约束和两个候选答案。
- 没有遥测、统计或后台上传。

## 边界

- 不做指纹伪装、绕过检测、验证码绕过。
- 不自动登录 Okta（需要 MFA，手动一次最稳）。
- 不保证满分；未追踪完成的活动以截图和 H5P 自身得分为准。
- Moodle 原生 quiz 尚未端到端验证。
- 仅支持单账号、本机运行。

## License

MIT
