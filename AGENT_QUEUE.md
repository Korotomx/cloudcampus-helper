# Agent Queue

给无人在场（AFK）代理的任务队列。每条任务是一个可独立验证的垂直切片；`blocked by` 未完成的不能领。

## 代理规则

- 每轮只领 **一个** 任务。
- 选择顺序：`critical bug` > `dev infra` > `bug` > `tracer bullet` > `polish/quick win` > `refactor`。
- 只领 `AFK`；跳过 `HITL`、已完成、以及 `blocked by` 尚在阻塞的任务。
- 先读 `README.md` 与 `docs/DESIGN.md`；只改 `src/`、`test/`、`docs/`、`README.md`。
- 不碰 `profile/`、`data/`、`runs/`、`.env`、密钥；不 `git push`。
- 必须 `npm test` 全绿；用 `node --test --experimental-test-coverage test` 检查覆盖率变化。
- 完成后：`git add` 只加本次改动并 `git commit`；把对应任务勾成 `[x]`，在任务下追加一行 `Done:`（改了什么、决策、测试输出、文件列表）。
- **每批任务末尾必须保留一个 `[QA] [HITL]` issue**，`blocked by` 本批全部实现任务；AFK 代理不得领取。改动落在浏览器驱动（`h5pDriver.js`、`assignDriver.js`）、选择器、CLI 行为或报告输出时，QA issue 必须写清命令和观察点。
- 没有可做的 AFK 任务时，输出 `<promise>NO MORE TASKS</promise>`。

## QA issue 模板

```md
### Q-xxx [QA] [HITL] <批次名> 真机回归

- blocked by: Q-a, Q-b, ...
- [ ] `npm test` 全绿并贴出输出
- [ ] `npm run smoke`（站点结构没坏）
- [ ] `npm run run -- --section <N>` dry-run，看 `before.png` / `after.png`
- [ ] `npm run assign -- --verify`（提交状态未变）
- [ ] 报告字段、未提交/完成数量正常；diff 里没有密钥/登录态/profile/data/runs
- 结果：<人跑完填写；失败项转新 issue>
```

## 队列

### Q-001 [critical bug] [AFK] [x] 校验失败的答案不应写入 AnswerCache

- 证据：`src/answer.js:234` 无条件 `cache?.set(question, answer)`；`src/answer.js:214/223` 刚标记 `answer.flagged = true`（`invalid-answer`）的答案也会被缓存，下一轮 `buildAnswers` 直接复用错误答案，不再调用模型。
- 要求：只缓存未 `flagged` 的答案；有效答案（含有效简答）的缓存行为不变。
- 验收：`test/answer.test.js` 新增测试——模型连续两次给出非法答案时，第二轮不能命中缓存（调用次数为 2）；另加一个有效答案仍命中缓存的断言。`npm test` 全绿。
- Done: 2026-12-24 — `src/answer.js` 改为 `if (!answer.flagged) cache?.set(question, answer)`，无效答案不写缓存，有效客观题与有效简答（只有 `flag` 不算 `flagged`）缓存行为不变；`test/answer.test.js` 新增 3 个用例：非法简答两轮调用次数 2、客观题重问后仍非法两轮调用次数 4、有效客观题二次命中缓存（调用次数 1）。`npm test` 55/55 全绿；覆盖率 answer.js 94.98% / all files 89.29%。文件：`src/answer.js`、`test/answer.test.js`、`AGENT_QUEUE.md`。

### Q-003 [dev infra] [AFK] [x] resolveConfig 输入校验补强

- 证据：`src/config.js:8-14` 只检查 `baseUrl` 是真值字符串、`courseId` 能转成正整数；`courseId: true`（`Number(true) === 1`）和 `baseUrl: "not a url"` 都会通过；`test/config.test.js` 只有一个 happy-path 测试。
- 要求：`baseUrl` 必须是 `http://` 或 `https://` URL；`courseId` 拒绝布尔、小数、0、负数、非数字字符串；保留尾斜杠归一化与现有输出字段。
- 验收：`test/config.test.js` 补齐上述拒绝用例和尾斜杠用例；`npm test` 全绿。
- Done: 2026-12-24 — `src/config.js` 用 `new URL()` 校验 `baseUrl` 协议仅限 `http:`/`https:`；`courseId` 仅接受正整数 number 或纯数字字符串（`/^[1-9]\d*$/`），拒绝布尔、小数、0、负数、非数字/带小数点字符串与对象；尾斜杠归一化与输出字段不变。`test/config.test.js` 新增 4 个用例（尾斜杠+数字字符串、非法 baseUrl、非法 courseId、http 基础地址）。`npm test` 59/59 全绿；覆盖率 config.js 93.48% / all files 89.65%。文件：`src/config.js`、`test/config.test.js`、`AGENT_QUEUE.md`。

### Q-002 [bug] [AFK] [x] 缓存命中且已有 review 结论时跳过 reviewer

- 证据：`src/solveRun.js:76` 把所有答案（含 `cached: true`）交给 `reviewAnswers`；`src/review.js:74` 只跳过 answer-key 与简答，缓存命中的客观题会再次调用 Gemini，重复消耗额度。
- 要求：若答案 `cached` 且已有 `review`（如 `agreed` / `reconciled` / `divergent`），直接复用、不调用 `reviewer`；没有 `review` 的旧缓存照常审查并补写结论；未缓存答案行为不变。
- 验收：`test/review.test.js` 新增：带 `review` 的缓存答案 `reviewerCalls === 0`；无 `review` 的缓存答案 `reviewerCalls === 1`；`npm test` 全绿。
- Done: 2026-12-24 — `src/review.js` 在跳过 answer-key/简答之后新增 `if (answer.cached && answer.review)` 分支直接返回原答案（保留已有 review，不调用 reviewer/primaryModel）；未缓存答案路径不变。`test/review.test.js` 新增 2 个用例：带 review 的缓存答案 reviewerCalls 0 且 review 原样复用；无 review 的缓存答案 reviewerCalls 1 并补写 agreed 结论。`npm test` 61/61 全绿；覆盖率 review.js 89.54% / all files 89.69%。文件：`src/review.js`、`test/review.test.js`、`AGENT_QUEUE.md`。

### Q-006 [bug] [AFK] [x] 旧缓存补审查后把 review 回写 AnswerCache

- 证据（人工 review Q-002 时发现）：`src/answer.js:188` 命中缓存时返回的是 `{ ...cached, questionId, cached: true }` 浅拷贝；`src/solveRun.js` 在 `reviewAnswers` 之后没有把新 `review` 写回 `cache`。所以没有 `review` 的旧缓存每轮都会重新调用 reviewer，永远补不上。
- 要求：缓存命中且原条目没有 `review` 时，审查完成后把该条目的 `review`（及审查导致的 `values`/`validation`/`flagged` 变更）写回 cache，使下一轮直接命中；已有 `review` 的缓存行为不变。
- 验收：新增单元测试——同一 cache 连续两轮 `buildAnswers` + `reviewAnswers`（或抽出的回写 helper），第二轮 `reviewerCalls === 0`；`npm test` 全绿。
- Done: 2026-12-24 — `src/review.js` 新增内部 `writeBackReview`（去掉 `cached` 标记后 `cache.set`），`reviewAnswers` 接收可选 `cache`，仅在「原答案 `cached` 且无 `review`」时于审查完成后回写（含 reviewer 失败走 fallback 的分支），写回的答案带 `review` 及 reconcile/fallback 导致的 `values`/`validation`/`flagged` 变更；已有 `review` 的缓存与未缓存答案行为不变。`src/solveRun.js` 把 `cache` 传入 `reviewAnswers`。`test/review.test.js` 新增 2 个用例：两轮 `buildAnswers`+`reviewAnswers` 第二轮 `reviewerCalls` 仍为 1（等于第二轮 0 次、命中带 review 的缓存）；分歧 reconcile 后的 `values`/`review` 回写缓存并在第二轮复用。`README.md` 测试数同步为 63。`npm test` 63/63 全绿；覆盖率 review.js 90.30% / all files 89.97%。文件：`src/review.js`、`src/solveRun.js`、`test/review.test.js`、`README.md`、`AGENT_QUEUE.md`。

### Q-004 [polish] [AFK] [x] README 测试数量与现状一致

- 证据：`README.md:180` 写「42 个测试」，当前 `npm test` 实际 52 个。
- 要求：改为与 `npm test` 输出一致的数量；不要动其它测试/功能段落。
- 验收：`npm test` 全绿；`grep -n "个测试" README.md` 数字等于测试数。
- Done: 2026-12-24 — `README.md:180` 改为「61 个测试」，与当前 `npm test` 实际输出（tests 61 / pass 61 / fail 0）一致，未改其它段落。`grep -n "个测试" README.md` 显示 61；`npm test` 61/61 全绿。文件：`README.md`、`AGENT_QUEUE.md`。

### Q-005 [tracer bullet] [HITL] 是否为模型调用记录 token usage

- 背景：README 明确「token 用量目前未逐条记录，报告里以调用来源计数代替」。
- 需要人决定：是否值得在 `answers.json` / 报告里加 usage 字段、DeepSeek/Gemini 响应格式与展示方式；代理不得自行领这条。

### Q-007 [QA] [HITL] PR #1 合并后的真机回归

- 对应改动：`8c2ddf2`（answer cache、config 校验、review cache 复用）
- blocked by: 无（代码已合入 main）
- [ ] `npm test` 全绿并贴出输出
- [ ] `npm run smoke`（站点结构没坏）
- [ ] `npm run run -- --section <N>` dry-run，看 `before.png` / `after.png`
- [ ] `npm run assign -- --verify`（提交状态未变）
- [ ] 报告字段正常；diff 里没有密钥/登录态/profile/data/runs
- 结果：待人工执行（本次队列自动化只覆盖纯逻辑单测，浏览器/提交路径未跑）

## 反馈处理（用户试用 / QA 之后）

用户每次试用、截图或口头提出的问题，按这个流程进队列，不要直接改代码：

1. **先落条目不直接修**：一条反馈一个 `F-xxx`（或合并明显重复项），写清现象 / 期望 / 证据（命令、API 输出、截图路径）/ 可复现步骤。
2. **分类路由**：
   - 代码 bug → 修复 + 回归测试；
   - 状态/数据映射（如完成度、成绩、提交状态）→ 必须加 fixture 单测；
   - 环境/登录/站点结构 → 更新用户提示或 QA 清单，不混进业务逻辑；
   - 设计/口味缺口（状态名、信息层级、交互）→ 先改 spec / `design-checklist` / ADR，再开 ticket。
3. **小步修复**：按优先级 `blocker > 数据错误 > 缺状态/缺信息 > 纯样式` 领取；一次一个主题，带验收命令；完成后勾 `[x]` 并写 `Done:`（改了什么、测试输出、文件）。
4. **回看流程**：如果同一类问题可能出现第二次（例如「只读一个数据源导致状态错」），同步改模板/清单/架构测试，并在 Done 里写明。

### 反馈模板

```md
### F-xxx [类型] [AFK|HITL] <一句话现象>
- 现象：<用户看到什么>
- 期望：<应该显示/做什么>
- 证据：<命令 / API / 截图 / 复现步骤>
- 范围：<页面 / 模块>
- 验收：<测试名或手动检查>
- 分类路由：<代码 bug / 数据映射 / 环境 / 设计缺口>
```

## 反馈队列（2026-12-24 观察台试用）

### F-001 [数据映射] [AFK] [x] 未登录时课程下拉只有一个数字名课程

- 现象：dashboard 课程下拉只有 `12519` 无名称；`/my/courses.php` 返回 guest 空页但未识别为未登录。
- 期望：未登录时明确提示先 `npm run login`；本地回退课程名用课程页标题（如 `Academic Language and Communication Skills 1`）。
- 验收：guest 页面被识别为 `SessionExpiredError`；回退课程标题不再是纯数字；`npm test` 全绿。

### F-002 [数据映射] [AFK] [x] 已完成 H5P 显示待完成

- 现象：48 个 H5P 中 39 个显示待完成，但它们大多在成绩册里有 100.00；状态只读了 run manifest。
- 期望：H5P 状态合并成绩册（有分数 → 已完成并显示成绩）；无本 run 时用成绩册补齐。
- 验收：fixture 测试覆盖「无 run 但有成绩 → completed + grade」；本地数据复核 48 个 H5P 中 42 个有成绩 + 6 个有 submit run 均完成。

### F-003 [状态缺失] [AFK] [x] 作业缺少「已提交 · 待批改」状态

- 现象：24 个已提交作业与已批改同为「已完成」，看不出批改状态。
- 期望：区分 `graded`（已批改，有分数）与 `submitted`（已提交待批改）；提交类状态计入完成进度；`assign` 对已提交项本来就跳过（除非 `--force`），不需要脚本再处理。
- 验收：fixture 测试覆盖 `graded` / `submitted` 两态；UI 显示对应 badge 与待批改数量。
