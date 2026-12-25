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
