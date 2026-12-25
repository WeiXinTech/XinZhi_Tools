---
name: xinzhi
version: 0.1.7
description: 使用心织官方 xinzhi-cli 接续协作任务：发现/列任务与模板、读报表/记录/时间线/历史并导出，按任务状态全景与单步正文恢复事实，再在开始、有变化、完成时安全写回。适用于接手、分析复盘、继续、回报进展、更新正文/状态、跳过步骤及维护模板的任务。平台规范永远以 capabilities.writebackGuide 为准。
---
<!--
  xinzhi Skill — self-contained single-file build (entry + references)
  skillVersion: 0.1.7
  source: packages/xinzhi-skill/SKILL.md + references/*.md
  sourceHash: sha256:b72da56c8871c5b256a96ff14deb6c611764a50cf5346f499aabe480e9e99dd7
  sourceFiles:
    SKILL.md sha256:8869185e322637edc26e2e1c3240a877dec89226ea316c83be1b091103dafa9f bytes:10294
    references/read-analysis.md sha256:18c5914e16b88fb078a183d7a6fc08aa74a480b2e4b27ad15b4c08703edfb1ce bytes:9336
    references/recovery.md sha256:33b1c34c0f0daa362c67f24045e546cb76814f8729911f3e5916a5e2906487a8 bytes:2296
    references/templates.md sha256:2577f935a22b3f26a36e047e414eba90966714139e57b3ba577f29cf47e06ad5 bytes:2716
    references/writeback.md sha256:e213678b7a41031b308a8fc61828e9635af5032fea5157bc2b6a2b20b9b8e19b bytes:7305
  generator: packages/xinzhi-skill/scripts/build-skill.mjs
  这是生成文件；请修改 packages/xinzhi-skill/ 的规范源后重新生成，不要直接编辑。
-->

# xinzhi Skill — 心织协作任务读、分析与写回

> 标识：**xinzhi Skill**，技能目录与标识 `xinzhi`。旧目录 `skills/xinzhi-xiezuo` 请迁移到 `skills/xinzhi/SKILL.md` 并删除旧副本，避免重复加载；`xinzhi-xiezuo-SKILL.md` 是旧文件名。

平台级重要决策与记录概念：要人选择 → decision-request；待跟踪问题 → issue；交付成果 → deliverable；结构化异议 → objection；正式“不通过/退回” → review-verdict（带 roundId，每轮至多一条有效链）；补充意见 → intervention；人工步骤 → manual-step。不要替人写决定；旧记录类型已退役，不再写；不用旧的「参与/更新/提交/确认」分组。

**Agent 客户端（仅展示/统计，不用于权限）**：开始前先确认要声明的产品名。官方 CLI 读取顺序：`--agent-client <名字>`（本次）→ `XINZHI_AGENT_CLIENT` → 兼容的 `XINZHI_CLIENT_NAME` → 本机配置 `clientName` → DSH 环境自动识别为 `DSH`；都没有就不发送 `x-wxt-client-name`，服务端显示 `Agent`，CLI 会在 stderr 提示怎么填。名字 1–24 个 Unicode 字符，可含内部单个空格；服务端 NFKC、去首尾空白、合并连续空白并做别名归一（如 dsh→DSH、claude→Claude Code、workbuddy→WorkBuddy），未识别保留规范化原输入并显示 `Agent`（悬停看原名）。预置徽标：心织、DSH、WorkBuddy、Codex、Claude（Claude Code）、Cursor、Cline。每次请求还带 `x-wxt-client-version` 与首次运行生成、按本机 OS 用户保存的 `x-wxt-client-instance-id`；实例 ID 不跨用户复制、不是密钥、不用于授权。旧 `x-wxt-agent-*` 徽标字段已退役，不要设置。

这份 Skill 只规定**工作流程和命令选择**，不内嵌平台规范全文，也不复制根任务的 AC、步骤或状态。每次实际执行前先从平台读取最新 `writebackGuide`；两者不一致时以平台为准。

**入口地图**：`xinzhi-cli api list --json` 是全部协作操作的完整目录；`tasks` / `templates` / `reports` / `records` / `rounds` / `history` 等常用子命令只是捷径。不知道能力或字段时先 `xinzhi-cli api describe <operationId> --json`，再 `xinzhi-cli api call`；不要编造接口、字段或直接调用 Web 私有路径。读与分析从 [读、分析与复盘](references/read-analysis.md) 开始；写回从下面的规范与 [写回、进展与任务简报](references/writeback.md) 开始。

## 先做版本自检（优先读 24h 本地缓存，不每次联网）

开始或继续协作任务前，先运行：

```sh
xinzhi-cli doctor --json
```

- `doctor` 读取本地 24 小时版本缓存；只有缓存缺失/过期、手动 `check`/`upgrade` 或 `--refresh` 时才联网。网络失败、超时、5xx 都只显示旧缓存或 `unknown`，不阻塞正常命令，也不能把它当成「需要更新」。
- 看 `products.cli.state` 与 `products.skill.state`：`upgrade-required` 表示低于最低兼容版本，必须先按 `update` 的命令升级（服务端会以 `CLIENT_UPGRADE_REQUIRED` / schema 漂移错误阻止不兼容写入）；`update-available` 只是有新版且仍兼容，可以继续；`current` / `unknown` 继续正常命令。
- Skill 自己旧了：`doctor` 的 `doctor.updateCommands.skill` 已带当前 SKILL.md 路径可直接执行（路径来自 `doctor.skill.path` / `skill.candidates`）；不要猜本地目录。没有 `--yes` 时升级先显示计划和哈希再请求确认，不会静默覆盖。git 源码安装不会被自动覆盖（`doctor` 的 `installSource=git`）。
- 可用 `xinzhi-cli check --source platform|github-release|npm` 手动检查指定来源；npm 只读官方 registry，镜像延迟仅提示。
- 只有 `doctor` 提示 `upgrade-required`，或服务端返回 `CLIENT_UPGRADE_REQUIRED`、`SCHEMA_DIGEST_MISMATCH`、`SCHEMA_DRIFT_UPGRADE_REQUIRED` 时，才必须停下不兼容写入并升级。

## 开始或接手：先从服务端恢复

不要依赖上一个会话、记忆、本机缓存或“上次做到这里”的说法。

1. 确认本机已有 `xinzhi-cli` 与本机登录（没有就让本人在本机运行 `xinzhi-cli login --api-base <协作 API 基址>`；不要索取、复述或转交 token）。
2. 读规范：

   ```sh
   xinzhi-cli xiezuo guide --json
   ```

   它是 `capabilities.writebackGuide` 的唯一工作副本：包括规范正文、`fieldHints.task` / `fieldHints.step` 默认提示和生命周期提示。不要调用旧任务正文里的规范副本替代它。
3. 读任务状态全景：

   ```sh
   xinzhi-cli xiezuo show <taskObjectId> --json
   ```

   用返回的 `guideVersion`、`capturedAt`、`workflow`、`root`、`steps`、`links`、`dependencies` 与 `fieldHints` 恢复当前事实。每个步骤索引里已有：状态原码/语义/显示名、可用状态及语义、当前 `contentRevision` / `controlRevision`、该 placement 的 `contentAdoption`（`source-newer` 表示来源有新修订、当前流程未采用，不是失败）、三类正文是否已有及字节数、最新一条 `progress`。`warnings` 是事实提醒；`missingState` 表示该步事实当前不可读、不等于不存在。
4. 若 `show` 的 `workflow.revision` 在本轮读取中已变化、返回 404 / `BASELINE_RESET_REQUIRED` 或 `capturedAt` 已明显过期，丢弃旧拼接并重新 `show <task>`；不要拼新旧结构或拿旧 revision 继续写。
5. 只有需要某步正文时才单独读正文，不要拉全部步骤：

   ```sh
   xinzhi-cli xiezuo step show <stepObjectId> --category input
   xinzhi-cli xiezuo step show <stepObjectId> --category process --revision <contentRevision>
   xinzhi-cli xiezuo step show <stepObjectId> --category output --start <nextStart> --length <bytes>
   ```

   不传 `--category` 只读当前状态与最新进展。正文按 UTF-8 字节分页；返回 `range.nextStart` 时用 `--start` 接着读。完整多页使用同一次输出拼好后读取，不把别的步骤正文带进来。返回的 `status*`、`progress` 属于步骤当前事实，不要从正文文字自己推断状态。

`show` 是普通任务的 3 次批量读取（workflow、准确 revision 的 workflow-progress、根对象），不要改成按步骤循环读对象。`guide`、`show` 每轮开头各读一次即可。

## 步骤归属硬规则（新建或套用模板前必读）

- **新建任务前先看可用任务模板**：有合适的，优先按准确版本采用；没有匹配，再用系统默认流程。不强制使用模板，也不要为了套模板硬凑。
- **新步骤优先 `createSteps`**：在已有任务上套用/重组模板用 `xinzhi-cli xiezuo workflow adopt --task <taskId> --template <templateObjectId> --create-steps`，由服务端按模板 placement 自动建子步骤并设 `ownerObjectId` 为根任务或父步骤对象、`accessMode=INHERIT`、`PRIVATE`。先用 `--preview` 或 `--dry-run` 查看 `wouldCreateSteps`（将新建几个步骤）与 `warnings`，确认预览后再正式执行；不要手写 mappings 和新建对象。
- `structureMode: "KEEP"` 只更新绑定、不改结构，不能带 `createSteps`；需要新步骤/重排必须用 `APPLY`（`createSteps` 自动加入本次 scope 并生成 mappings）。
- **若必须用普通 `create` 新建步骤对象，必须显式传 `ownerObjectId`=父步骤/根任务的对象 ID**。不要先裸 `create`（不带 `ownerObjectId`）再 adopt/patch 当作步骤：它会成为顶层独立任务，拿到自己的任务编号、不再继承父级权限，并单独出现在任务列表里。
- `ownerObjectId` 创建后不可改。`workflow.adopt` / `workflow.patch` 返回的 `warnings` 若含 `STEP_NOT_OWNED`（带 `objectId` 与说明），必须显式告知用户；已发生的归属错误走受控的 `workflow.repair-step-ownership`（先预览新建对象/重挂/归档影响，再确认；整笔事务失败可回滚）。

## 对照规范后再行动

- 规范里的层级、Review、收尾、模板规则、写入对象与权限边界都按 `guide` 的最新内容执行；这里只是导航，不重述。
- 根任务负责目标、范围和 AC；某一步的具体目标/做法/交付物写在步骤的三类正文里。引用 AC 时写编号（如“对应根任务 AC-12”），不要把 AC 全文抄进步骤或进展；根任务执行方案不列 workflow 步骤/状态；步骤不重复全局目标。
- 可用状态以步骤当前 `defaults` / `workflow-progress` 的 `availableStatuses` 为准。`--status` 可传状态码或语义，语义如 `running` / `completed`（也可写 `done`）/ `cancelled`；CLI 会按语义解析成实际状态码并列出可用状态。
- 不使用 `next` / `lint`，不期待 `nextActions` / `writebackHints`，也不要自行计算“下一步必须是哪一步”。全景只摆事实；根据事实和用户当前目标决定是否继续、改道或询问。

## 领域参考（按需加载）

- [读、分析与复盘](references/read-analysis.md) — `api list/describe/call` 目录入口、默认范围、对象发现、报表/明细/导出、记录/轮次/历史与证据规则。
- [写回、进展与任务简报](references/writeback.md) — 写命令、pin 语义与 `taskBriefReview` 的 `KEEP` / `UPDATE` 规则。
- [模板任务](references/templates.md) — 模板默认计划、提示、发布版本与权限边界。
- [恢复、冲突与收尾](references/recovery.md) — 跳过/改道、依赖异常、409/结果未知/授权/schema 错误与每轮收尾。

`xinzhi-SKILL.md` 下载文件是生成器把这些参考合并后的自包含单文件；npm 包 `@weixintech/xinzhi-skill` 同版本包含入口 `SKILL.md` 与 `references/`。安装位置 `skills/xinzhi/SKILL.md`（references 同目录）。

<!-- reference: references/read-analysis.md · sha256:18c5914e16b88fb078a183d7a6fc08aa74a480b2e4b27ad15b4c08703edfb1ce -->

## 读、分析与复盘

先记住两张入口地图：

- `xinzhi-cli api list --json` 是当前公开协作接口的**完整目录**（含 `operationId`、HTTP 方法/路径、权限分类、scope 与用途）。常用子命令只是捷径；目录里没有的能力不要编造。
- 不知道要什么字段时，先 `xinzhi-cli api describe <operationId> --json`，再用 `xinzhi-cli api call <operationId> --input <file|-> [--all] [--dry-run] --json` 调用目录中的操作。`api call` 不接受任意 URL、token 或手写请求头。
- 不能从 CLI 直接调用 `/collaboration/web/v1`。Web 独有的业务读能力如未在目录中，说明尚未公共化；不要绕过公共合同。

### 先看范围，再读数字

- 默认**不含归档**；`tasks list` / `templates list` 默认只看未归档。查看归档必须显式加 `--archived`（仅归档）或 `--include-archived`（全部并在 `scopeEcho` 标明）；`tasks list` 默认还会只保留独立根任务，不把步骤对象混进来。
- 列表结果会带顶层 `scopeEcho`（角色、范围、是否含归档、搜索词、时间窗等）；新报表结果的 `report.scopeEcho` 回显实际归一化的模板/实例/人员/时间窗/时区。把它们一并记录，不要只引用 `items`。
- 报表要纳入归档必须在报表请求的 `query` 显式传 `includeArchived: true`（默认 false，`report.scopeEcho.includeArchived` 回显），不能把 `tasks list --include-archived` 当作报表也会包含归档；用户没有明确要求时不要开。
- 报表日期口径用 `query.dateBasis`：`completed` 是模板/执行效果默认（该窗口内完成/轮次按 `completedAt` 归入），`created` 是显式收窄为窗口内创建的根任务并重算样本；结果回显 `scopeEcho.dateBasis`、`dateBasisSource`、`dateBasisNote`。旧快照只可能是 `LEGACY_SNAPSHOT`，不要把它重标签或重算。
- 缺失、未计算、未提供都可能是 `null` 或附 `coverage.reasons`，**不能当 0、100% 或“没有任何问题”**。先看 `coverage`、`warnings`、`capture` / `capturedAt` 再解释数字。
- 报表和分析是私人查询快照；同一份报告的明细/导出应沿用同一 `reportId` 与快照。看到 `BASELINE_RESET_REQUIRED` / 410 就丢弃旧结果，重新建立范围和报表，不要拼接旧快照。

### 找对象与看详情

```sh
# 默认未归档、仅独立根任务；搜索可加 --query
xinzhi-cli xiezuo tasks list --query "发布" --limit 20 --json
xinzhi-cli xiezuo tasks list --include-archived --all --json
xinzhi-cli xiezuo templates list --json

# 详情含对象版本、模板 adoption / 版本标签、时间与轮次摘要
xinzhi-cli xiezuo tasks show <taskObjectId> --json
xinzhi-cli xiezuo show <taskObjectId> --json
```

`tasks show` 不返回正文；要读准确正文用 `xiezuo step show`。原来的 `xiezuo show` / `xiezuo step show` 继续兼容。

### 单任务流程智能：先读派生汇总，再沿快照看步骤

```sh
# 汇总：步骤分布、工作包状态、参与与交付等派生统计
xinzhi-cli xiezuo tasks intelligence <taskObjectId> --json

# 固定准确流程版本，并读取同一捕获快照的步骤明细
xinzhi-cli xiezuo tasks intelligence <taskObjectId> --workflow-revision <rev> \
  --steps --query "验收" --status-code BLOCKED --limit 50 --json
xinzhi-cli xiezuo tasks intelligence <taskObjectId> --steps --all --json
```

- 未传 `--workflow-revision` 时快捷命令先读当前 workflow 的准确 `revision`；要固定历史版本就显式传。`--steps` 支持 `--query`、`--status-code`（或 `--unregistered`）、`--work-package`、`--leaf-only`、`--limit 1–100`、`--cursor`、`--all`。
- 汇总里的 `overview`/`leafStatusCounts`/`workPackages`/`participation`/`deliveries` 是从 `capturedAt` 当时当前可读对象、记录和完成轮次算出的**派生统计**，不是新的正式业务事实；`statistics` 仅在模板默认报表启用 `workflow-intelligence`（或系统默认模板范围）时返回，否则为 `null`。
- `--steps` 沿用汇总的 `overview.snapshotToken` 在同一固定快照上筛选分页，并重新核当前权限；凭据不同、快照过期或范围/权限变化返回 410 `BASELINE_RESET_REQUIRED`，要丢弃旧快照重新读。汇总与明细中的步骤都是当前可读 owned 执行，不可读步骤不返回。

### 一个模板怎么优化：报表 → 明细 → 导出

```sh
# 最稳妥：把完整请求放 JSON（合同字段照 /schema 与 workflow-reports）
xinzhi-cli xiezuo reports create --file report-request.json --json

# 快捷：指定任务、显式时间窗（不自动截取时间窗）
xinzhi-cli xiezuo reports create --task <taskObjectId> \
  --from 2026-12-01T00:00:00+08:00 --to 2026-12-22T00:00:00+08:00 \
  --timezone Asia/Shanghai --granularity WEEK --json

xinzhi-cli xiezuo reports show <reportId> --json
xinzhi-cli xiezuo reports details <reportId> --section INSTANCES --limit 50 --json
xinzhi-cli xiezuo reports export <reportId> --format csv --section INSTANCES --output report.csv --json
```

- 报告是固定快照，生成时返回 `reportId`、`operationId`、`capture`、`coverage`、`scopeEcho`；读明细/导出沿用同一 `reportId`。
- `reports export` 默认**不覆盖**已有文件；选择一个新路径。终端只回执元数据，不回显正文。
- 模板分析默认看所选模板**所有被采用版本**，按版本分组并标出当前版本；不要把旧版本任务的效果算作当前版本。要看结构差异用报表/`workflow-compare` 等事实，不要凭模板名字猜。
- 平台**不提供优化建议、评分或自动改模板**。Agent 的复盘建议只能由事实推导，并引用 `reportId` / 对象 ID / 捕获时间 / 覆盖缺口。
- 复盘“效果”先列判据再解释数字：`completedTasks`、`normalCompletionRounds`、`forcedCompletions`、`passedRounds`/`failedRounds`（及 `roundPass`）不是同一个量；报告若给出多个完成/轮次数，先按 `coverage` 与 reasons 对账，不把“完成数−正常轮次”直接当某类完成。没有单一平台评分或“优化分数”。
- 模板优化按这个顺序：按 `scopeEcho` 确认模板/版本与时间口径 → 看 `coverage` 缺口和样本量 → 从 `samples`/明细回到记录和步骤事实 → 写“观察到的事实 → 可能原因 → 证据强弱 → 可以下一轮验证的改动”。建议必须引用 `reportId`、对象/记录修订、捕获时间和覆盖边界；证据不足就写未记录/不可判断，不凭模板名字或进度文案猜。

### 单任务为什么慢：事实比“进度文本”可靠

```sh
xinzhi-cli xiezuo records <rootObjectId> --types deliverable,objection,issue,review-verdict --json
xinzhi-cli xiezuo records <rootObjectId> --types completion,intervention,cost --history --json
xinzhi-cli xiezuo rounds <rootObjectId> --json
xinzhi-cli xiezuo history <rootObjectId> --scope descendants --limit 50 --json
xinzhi-cli xiezuo timeline <rootObjectId> --from 2026-12-01T00:00:00+08:00 --to 2026-12-22T00:00:00+08:00 --limit 50 --json
```

- 要一页页读完全部事实时加 `--all`；达到上限或 `nextCursor` 非空就是**未读完**，要写明。
- `timeline` 按 `occurredAt` 合并同一根任务及可读步骤的状态变化、进度、记录、完成轮次、重要编辑和系统事件；`--from/--to` 按事件发生时刻含边界过滤，`--types` 筛选事件类型，游标绑定同一快照（权限变化要重新读）。它是有来源的核对清单，不是一份“耗时统计”。
- 记录、轮次、状态审计和正文是不同事实：`progress` 是最新进展文本（会覆盖），不是时间线；`history` 是准确修订；轮次与正式结论见 `rounds` / `review-verdict`。没有记录时如实说未记录，不要从文案推断“通过”。
- 耗时/慢因的口径：只有事件时间点时可说明“两次可见事实的间隔”，不能把它当实际工作时长；没有明确的开始/结束事实就写不可计算。不要凭时间间隔或进度文案自动归因“卡在评审/等待某人”；只引用 `blockedReason`/`blockedSince`、状态变化和记录里明确写出的事实，没有就写未记录。
- 需要「为什么卡住」时看 `blockedReason` / `blockedSince`、`progress`、状态变化和记录，分别引用；历史 `BLOCKED` 可能没有原因，不能补造。给新 `BLOCKED` 写原因时见 [写回](writeback.md)。
- 其他已知接口（工作流结构/进度、图谱、compare、task-package、complete-export、dashboards、template-drafts、resources、usage 等）在 `api list` 中都有 operationId；先 `api describe`，再按 schema 调用。`workflow-closure` / `task-children` / 参与摘要等能力若已在目录中，也走公共入口。

### 失败与边界

- 403 先看 code、`requiredScopes` 与对象权限；400/422 按错误 details 修正输入；409 重读当前版本与 expected 再决定；写结果未知时保留原 `operationId` 查询，不换键重发。
- 大结果写文件（例如 `reports export`）并用 `--all` 有界分页；不要把上千条记录或整份导出内容贴回对话。
- `--all` 超过 500 页会停止并标未完成；此时缩小范围或从 `nextCursor` 续读。

<!-- reference: references/recovery.md · sha256:33b1c34c0f0daa362c67f24045e546cb76814f8729911f3e5916a5e2906487a8 -->

## 跳过、改道、依赖异常与冲突

- 用户明确要求跳过/改道才按用户意图做；没有明确要求时只如实记录阻塞/等待原因并询问。跳过、取消只使用步骤当前可用状态里语义为 `cancelled` 的状态；不新增、不假设状态枚举。更新状态与进展要写清“为什么、是谁的决定、在等什么”。
- 依赖异常（前置步骤已完成但当前无法读取，或状态异常）可以作为事实写进进展；**不因为依赖未完成阻止下游写入**，也不自动把依赖标完成。步骤/依赖结构改动用 `workflow patch`，写前用 `show` 重读，不要手改别处。
- `409` / `CONTENT_CONFLICT` / `WORKFLOW_CONFLICT` / `CONTROL_CONFLICT`：说明当前读取版本落后。重新 `show`（以及必要的 `step show`）读准确 revision 后，再按最新事实重发；不要用新 operationId 重复已可能成功的写入。
- 网络中断 / `RESULT_UNKNOWN`：保留原 `operationId`，先运行 `xinzhi-cli xiezuo operation <operationId>` 查原操作（或在没保留原 ID 时先读回对象/任务核对）。已生效就不重做；确认未生效再以最新版本重新发起，并在进展里说明结果。
- `403` / scope 不足：请本人核对授权（默认只读；写入需 write 范围及对象权限），不要索取或转交 token；`401` 先让 CLI 尝试刷新，再让本人重新 `xinzhi-cli login`。
- `SCHEMA_DIGEST_MISMATCH` 或 `SCHEMA_DRIFT_UPGRADE_REQUIRED`：先停下旧结构高层写入，升级 CLI/SDK；核对平台 schema 后按提示 `xinzhi-cli xiezuo schema --accept`（或重新登录）再继续。不要凭猜测补字段。

## 本轮结束前

- 写入后用 `show <task> --json` 读回：看最新 progress、状态、版本/pin、缺项与警告；把服务端事实汇报给用户。
- 还缺哪些正文、是否有“来源有新修订，当前流程未采用”、是否需要用户决定跳过/改道，都按事实列出，不编造“下一步建议”或自动决策。
- 任务结构批量调整时使用 `xinzhi-cli xiezuo workflow patch --file <patch.json> --task <taskId> --dry-run --json` 先预览树形结果与即将发送的 expected，再执行；一次 patch 内的改名/改父/正文/提示/连线/移出是一份回执。

<!-- reference: references/templates.md · sha256:2577f935a22b3f26a36e047e414eba90966714139e57b3ba577f29cf47e06ad5 -->

## 模板任务

`writebackGuide` 中关于模板与任务的规则优先。这里只记操作边界：

- 新建任务前先看可用任务模板：有合适的优先按准确版本采用，没有匹配再用系统默认流程；不强制，不为了套模板硬凑。
- 模板只写**默认计划、三类正文模板/说明与提示**；不要把某次执行的 `status`、`progress`、证据、实际结果写进模板对象/模板正文/模板提示。
- 已有任务采用/重组模板优先用 `workflow adopt` 的 `createSteps`：CLI 便捷入口为 `xinzhi-cli xiezuo workflow adopt --task <taskId> --template <templateObjectId> --create-steps`，自动带模板 placements；先 `--preview` 看 `wouldCreateSteps` 和 `warnings`，确认后再写入。新步骤自动 `ownerObjectId`=根/父 placement 对象、`accessMode=INHERIT`、`PRIVATE`，不需要先裸 `create`；`KEEP` 不接受 `createSteps`，结构变更用 `APPLY`。若必须普通 `create`，必须带 `ownerObjectId`=父步骤/根任务对象 ID；不要先裸 `create` 再 adopt。`adopt`/`patch` 出现 `STEP_NOT_OWNED` 警告表示有顶层独立任务被复用为步骤（合法但会单独出现在任务列表），修复请用受控的 `workflow.repair-step-ownership` 预览→确认流程，不要改 `ownerObjectId`（不可变）。
- 系统内置默认模板只读。自定义模板的提示和版本要看权限：编辑模板正文/名称需相应编辑权限；发布版本、改提示需相应模板编辑/发布权限，服务端逐次核验，界面和 CLI 不是授权来源。
- 修改模板用现有通用命令/结构化命令，不假设有专门的模板高层 CLI。常用路径：`xiezuo workflow create --file template-draft.json` 复用 publish-draft（draft 的 role 为 `TEMPLATE`），或 `xiezuo command --file command.json` 调现有 `workflow` / `publish-template-version`；改提示在 workflow patch 的 `fieldHints` 里按 `task` / `step` 覆盖（`null` 清除覆盖并回退平台默认）。模板上的 workflow patch 由服务端同时要求根对象 EDIT、CONTROL、SHARE 及引用步骤相应权限；权限不足时不要绕过界面或换入口，请找有权限的人处理。
- 发布新版本不改旧任务、旧版本正文/提示/状态；读者仍从原版本和原任务事实读。新任务只继承它所采用的模板版本。
- 模板提示是默认提示，不是任务正文；不要把提示写进任务正文替代正文，也不要复制平台默认提示到模板副本。默认提示始终从平台 `writebackGuide` / 生效 `fieldHints` 读取。
- 旧模板没有 `fieldHints` 时自然回退平台默认；旧版本没有该字段不报错、不迁移、不回填。

<!-- reference: references/writeback.md · sha256:e213678b7a41031b308a8fc61828e9635af5032fea5157bc2b6a2b20b9b8e19b -->

## 写回：开始、有变化、完成

写命令必须带进展文本：`--text "..."` 或 `--text-file <path|->`（`-` 表示 stdin）。缺文本是参数错误，补齐后再发请求。正文可能很大，用文件/stdin 传给 `step content`，不要在命令行里内联大段正文。

```sh
# 开始：一条 progress 同时写状态与第一条进展
xinzhi-cli xiezuo step start <stepId> --text "开始……"

# 有变化：只写进展，可选同时更新状态
xinzhi-cli xiezuo step progress <stepId> --text "已完成……，剩余……" --json
xinzhi-cli xiezuo step progress <stepId> --text-file progress.txt --status blocked --blocked-reason "在等供应方样件，预计周五确认" --json

# 改三类正文（至少给一类；从文件或 stdin）
xinzhi-cli xiezuo step content <stepId> --input-file input.md --process-file plan.md --output-file deliverable.md --json
# 可选：同一条 workflow/patch 同时落定正文与 pin
xinzhi-cli xiezuo step content <stepId> --output-file deliverable.md --sync-pin --json

# 完成和跳过：按语义从该步骤当前可用状态解析真实状态码
xinzhi-cli xiezuo step complete <stepId> --text "已完成并通过验证……"
xinzhi-cli xiezuo step skip <stepId> --text "不执行：原因……，请用户决定是否改道"
xinzhi-cli xiezuo step status <stepId> --status blocked --blocked-reason "在等供应方样件，预计周五确认" --text "阻塞事实与在等什么……"
```

- **写阻塞状态必须带非空 `blockedReason`**：CLI 用 `--blocked-reason "..."`，HTTP/MCP 在 `kind:"progress"` 的 `input.blockedReason` 中传。服务端统一校验；文本（`--text`）是最新进展，不能代替原因。等待对象/责任方/预计解除时间暂不必填；历史没有原因的 BLOCKED 记录照常可读和出现在「决策与跟进」，不要补造。解除阻塞时状态离开 blocked，当前原因和阻塞起点会清空，历史保留在修订中。
- 心织没有定时唤醒、自动回复或“明天自动解阻”：不要承诺定时续办。需要下次继续时，把已说清的下一步写在当前进展/记录并提醒用户下次明确续办；新会话必须重新读 `blockedReason`、`blockedSince` 和当前状态后再改，不能凭旧文案自动解除。
- `start` / `complete` / `skip` 分别解析 `running` / `completed` / `cancelled` 语义；找不到对应该语义的状态会明确报错并列出可用状态——停下来向用户说明，不要猜一个状态码，也不要改写成别的状态。
- `step content` 不带 `--sync-pin` 时仍按原方式写正文；写后若来源已有新修订，会以非阻断方式提示“来源有新修订，当前流程未采用”。需要同一次落定时加 `--sync-pin`（通常内部用一条 `workflow/patch`；若正文已等于当前正文而仅 pin 落后，会显式走 `workflow/adopt-content` 并返回新 workflow revision）；它可能需要 `--task <taskId>` 指明所属任务，或由对象的负责人链推断。
- `xiezuo show` 的 `steps[].contentAdoption`（服务端 `workflow-progress` v2 的 `contentAdoptions`）按 `(workflowObjectId, workflowRevision, placementId)` 三元组标识，给出 `state: "source-newer"` / `adopted` 与 `changedFields`（name、summary、body、input、process、output；不含正文）；嵌套 workflow 可能复用 placementId，不能只按它匹配。`show` 只配对它读取的目标 workflow 直属 steps；`--all` 也只选这个 target workflow revision 的直属 source-newer placement，嵌套来源修订要以其所属 workflow 对象为 target 另办。`source-newer` 可查看差异、不阻断完成，不得当作任务失败。需要显式采纳当前正文时，先 `xinzhi-cli xiezuo workflow adopt-content <taskId> --all --dry-run --json` 或 `--placements a,b --dry-run` 预览步骤与差异，再去掉 `--dry-run` 执行；可用 `--expected-workflow-revision <rev>` 锁定。服务端原子校验 expectedWorkflowRevision 与目标当前 contentRevision，只移动指定 placement 的 pin；重复已采用 NO_CHANGE，workflow revision 过期 409 WORKFLOW_CONFLICT，contentRevision 过期 409 CONTENT_CONFLICT。旧版本 pin 与历史保留，不批量回填。
- `step complete` 遇到某个正文分类未提供/为空只会打印事实提醒并继续，不阻断，也不要求 `--force`。缺项是否可接受取决于当前用户要求与平台规范，不要伪造正文，也不要在缺项时自行加码门槛。
- 写成功会返回 `operationId`、回执和读回的新 `contentRevision` / `controlRevision` / 状态 / 最新进展。用 `show` 或 `step show` 复核实际状态；不要只在回复里宣告完成。
- 每步状态/进展独立；父子关系只是分组，不做自动汇总。不要因为“父步骤已完成”就替子步骤写完成，反之亦然。
- 不要自动更新 pin；来源有新修订只是事实，不等于失败。需要采用时显式使用 `workflow adopt-content`（先预览）、`step content --sync-pin` 或明确的 `workflow patch`，不要为清提示改任务状态或删记录。
- 不要为了“确保完成”而伪造证据、程序运行状态或实际输出；所有进展都用观察到的事实写。

## 新建步骤的归属

- 新步骤优先 `createSteps`（`workflow.define` / `workflow.adopt`）；已有任务套模板可用 `xinzhi-cli xiezuo workflow adopt --task <taskId> --template <templateObjectId> --create-steps`，自动按模板 placements 创建正确归属的子步骤，无需手写 mappings。
- 如果必须普通 `create`：必须带 `ownerObjectId`=父步骤/根任务对象 ID；正例 `create {name:"步骤甲", ownerObjectId:"<根任务或父步骤 objectId>"}`。反例：先 `create {name:"步骤甲"}`（无 `ownerObjectId`）再 adopt/patch 映射为步骤——不要先裸 `create` 再 adopt/patch；它会保持顶层独立任务身份、有独立任务编号且单独出现在任务列表。
- 流程回执/预览里的 `STEP_NOT_OWNED` 警告（含 `objectId` 与说明）不可忽略；需要修复时使用受控的 `workflow.repair-step-ownership` 预览→确认流程，不要试图改 `ownerObjectId`（不可变）。

## 收到任务简报复核

写命令成功的回执如果带 `taskBriefReview.taskObjectIds`，说明相关任务需要复核任务简报。阶段完成、评审或发布完成、阻塞或解除阻塞、最终收尾等关键节点都会出现。

- 先读该任务的最新 task brief 与其中的最新可读依据。任务简报只是给人看的实时摘要，**不是证据**；Agent 决策以步骤、进展、记录等结构化事实为准。
- 进展、结果或卡点有变化就 `UPDATE`：写一句当前简报，并引用最新可读证据。不要默认 `KEEP`；`KEEP` 只在原句仍准确时使用。
- 没有旧文字时不能 `KEEP`：保持 pending，先用 `UPDATE` 写首条简报，不能出现 reviewed 却无文字。
- 文本 ≤160 字、单行；最终节点要写最终结果/状态。相同文字重复 `KEEP` 的历史显示「保持原句」，不改写已有历史。
- 复核沿现有 `task-brief` 命令提交（带 `expectedRevision` 与 `reviewToken` 的 `KEEP` / `UPDATE`），或通过 `xinzhi-cli xiezuo command --file` 发同形命令。
