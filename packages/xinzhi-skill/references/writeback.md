## 写回：开始、有变化、完成

写命令必须带进展文本：`--text "..."` 或 `--text-file <path|->`（`-` 表示 stdin）。缺文本是参数错误，补齐后再发请求。正文可能很大，用文件/stdin 传给 `step content`，不要在命令行里内联大段正文。

```sh
# 开始：一条 progress 同时写状态与第一条进展
xinzhi-cli xiezuo step start <stepId> --text "开始……"

# 有变化：只写进展，可选同时更新状态
xinzhi-cli xiezuo step progress <stepId> --text "已完成……，剩余……" --json
xinzhi-cli xiezuo step progress <stepId> --text-file progress.txt --status blocked --json

# 改三类正文（至少给一类；从文件或 stdin）
xinzhi-cli xiezuo step content <stepId> --input-file input.md --process-file plan.md --output-file deliverable.md --json
# 可选：同一条 workflow/patch 同时落定正文与 pin
xinzhi-cli xiezuo step content <stepId> --output-file deliverable.md --sync-pin --json

# 完成和跳过：按语义从该步骤当前可用状态解析真实状态码
xinzhi-cli xiezuo step complete <stepId> --text "已完成并通过验证……"
xinzhi-cli xiezuo step skip <stepId> --text "不执行：原因……，请用户决定是否改道"
xinzhi-cli xiezuo step status <stepId> --status blocked --text "阻塞事实与在等什么……"
```

- `start` / `complete` / `skip` 分别解析 `running` / `completed` / `cancelled` 语义；找不到对应该语义的状态会明确报错并列出可用状态——停下来向用户说明，不要猜一个状态码，也不要改写成别的状态。
- `step content` 不带 `--sync-pin` 时仍按原方式写正文，写后读回会如实提示“pin 仍指向旧正文版本”；不自动改结构。需要同一次落定时加 `--sync-pin`（它内部用一条 `workflow/patch`，不新增另一种写入口）；它可能需要 `--task <taskId>` 指明所属任务，或由对象的负责人链推断。
- `step complete` 遇到某个正文分类未提供/为空只会打印事实提醒并继续，不阻断，也不要求 `--force`。缺项是否可接受取决于当前用户要求与平台规范，不要伪造正文，也不要在缺项时自行加码门槛。
- 写成功会返回 `operationId`、回执和读回的新 `contentRevision` / `controlRevision` / 状态 / 最新进展。用 `show` 或 `step show` 复核实际状态；不要只在回复里宣告完成。
- 每步状态/进展独立；父子关系只是分组，不做自动汇总。不要因为“父步骤已完成”就替子步骤写完成，反之亦然。
- 不要自动更新 pin；只有需要处理 pin 落后时才更新流程结构（例如 `step content --sync-pin` 或 `workflow patch`）。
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
