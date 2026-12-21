---
name: xinzhi
version: 0.1.5
description: 使用心织官方 xinzhi-cli 接续协作任务：从平台 writebackGuide 和任务状态全景恢复事实，按需读取单步正文，并在开始、有变化、完成时安全写回。适用于接手、继续、回报进展、更新正文/状态、跳过步骤及维护模板的任务。平台规范永远以 capabilities.writebackGuide 为准。
---
<!--
  xinzhi Skill — self-contained single-file build (entry + references)
  skillVersion: 0.1.5
  source: packages/xinzhi-skill/SKILL.md + references/*.md
  sourceHash: sha256:1a7b4cd9bdcbb8a9a3d13d40b067b1b64f3485f3d6872767895beb9ec0bae342
  sourceFiles:
    SKILL.md sha256:4b66eb961e8ac2e2db7d383631820eefd844acd8e626a192bdcfc77e5272a618 bytes:8828
    references/recovery.md sha256:7972b2388eb296c57bf3c20c4d5358e80646d3f9a956b2235c4bfe062e388def bytes:2259
    references/templates.md sha256:a7ef1bf61f5b2b01ffc7b544869f4af8a98ea83e504dcae095d390c442b543b4 bytes:2551
    references/writeback.md sha256:998f7224dce349897c7aa6e534d73390c7e8fd991598907400920cc58822c76f bytes:4906
  generator: packages/xinzhi-skill/scripts/build-skill.mjs
  这是生成文件；请修改 packages/xinzhi-skill/ 的规范源后重新生成，不要直接编辑。
-->

# xinzhi Skill — 心织协作任务写回

> 标识：**xinzhi Skill**，技能目录与标识 `xinzhi`。旧目录 `skills/xinzhi-xiezuo` 请迁移到 `skills/xinzhi/SKILL.md` 并删除旧副本，避免重复加载；`xinzhi-xiezuo-SKILL.md` 是旧文件名。

平台级重要决策与记录概念：要人选择 → decision-request；待跟踪问题 → issue；交付成果 → deliverable；结构化异议 → objection；正式“不通过/退回” → review-verdict（带 roundId，每轮至多一条有效链）；补充意见 → intervention；人工步骤 → manual-step。不要替人写决定；旧记录类型已退役，不再写；不用旧的「参与/更新/提交/确认」分组。

客户端身份（仅展示/统计）：官方 CLI 自动带 `x-wxt-client-name`（以 UTF-8 百分号编码传输，默认 `心织`；任务列表短品牌名 1–8 个 Unicode 字符、不能含空白，推荐 2–3 个汉字或 1 个英文品牌词并优先中文；形态、版本、实例在详情查看）、`x-wxt-client-version` 与首次运行生成并保存在本机 OS 用户配置里的 `x-wxt-client-instance-id`。宿主 Agent 要声明自己的产品名可用 `XINZHI_CLIENT_NAME` 或 SDK 的 `clientName`；实例 ID 不跨用户复制、不是密钥、不用于授权；旧 Agent 徽标字段已退役，不要再设置。

这份 Skill 只规定**工作流程和命令选择**，不内嵌平台规范全文，也不复制根任务的 AC、步骤或状态。每次实际执行前先从平台读取最新 `writebackGuide`；两者不一致时以平台为准。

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

   用返回的 `guideVersion`、`capturedAt`、`workflow`、`root`、`steps`、`links`、`dependencies` 与 `fieldHints` 恢复当前事实。每个步骤索引里已有：状态原码/语义/显示名、可用状态及语义、当前 `contentRevision` / `controlRevision`、pin 是否落后、三类正文是否已有及字节数、最新一条 `progress`。`warnings` 是事实提醒；`missingState` 表示该步事实当前不可读、不等于不存在。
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

- [写回、进展与任务简报](references/writeback.md) — 写命令、pin 语义与 `taskBriefReview` 的 `KEEP` / `UPDATE` 规则。
- [模板任务](references/templates.md) — 模板默认计划、提示、发布版本与权限边界。
- [恢复、冲突与收尾](references/recovery.md) — 跳过/改道、依赖异常、409/结果未知/授权/schema 错误与每轮收尾。

`xinzhi-SKILL.md` 下载文件是生成器把这些参考合并后的自包含单文件；npm 包 `@weixintech/xinzhi-skill` 同版本包含入口 `SKILL.md` 与 `references/`。安装位置 `skills/xinzhi/SKILL.md`（references 同目录）。

<!-- reference: references/recovery.md · sha256:7972b2388eb296c57bf3c20c4d5358e80646d3f9a956b2235c4bfe062e388def -->

## 跳过、改道、依赖异常与冲突

- 用户明确要求跳过/改道才按用户意图做；没有明确要求时只如实记录阻塞/等待原因并询问。跳过、取消只使用步骤当前可用状态里语义为 `cancelled` 的状态；不新增、不假设状态枚举。更新状态与进展要写清“为什么、是谁的决定、在等什么”。
- 依赖异常（前置步骤已完成但当前无法读取，或状态异常）可以作为事实写进进展；**不因为依赖未完成阻止下游写入**，也不自动把依赖标完成。步骤/依赖结构改动用 `workflow patch`，写前用 `show` 重读，不要手改别处。
- `409` / `CONTENT_CONFLICT` / `WORKFLOW_CONFLICT` / `CONTROL_CONFLICT`：说明当前读取版本落后。重新 `show`（以及必要的 `step show`）读准确 revision 后，再按最新事实重发；不要用新 operationId 重复已可能成功的写入。
- 网络中断 / `RESULT_UNKNOWN`：保留原 `operationId`，先运行 `xinzhi-cli xiezuo operation <operationId>` 查原操作（或在没保留原 ID 时先读回对象/任务核对）。已生效就不重做；确认未生效再以最新版本重新发起，并在进展里说明结果。
- `403` / scope 不足：请本人核对授权（默认只读；写入需 write 范围及对象权限），不要索取或转交 token；`401` 先让 CLI 尝试刷新，再让本人重新 `xinzhi-cli login`。
- `SCHEMA_DIGEST_MISMATCH` 或 `SCHEMA_DRIFT_UPGRADE_REQUIRED`：先停下旧结构高层写入，升级 CLI/SDK；核对平台 schema 后按提示 `xinzhi-cli xiezuo schema --accept`（或重新登录）再继续。不要凭猜测补字段。

## 本轮结束前

- 写入后用 `show <task> --json` 读回：看最新 progress、状态、版本/pin、缺项与警告；把服务端事实汇报给用户。
- 还缺哪些正文、是否有 pin 落后、是否需要用户决定跳过/改道，都按事实列出，不编造“下一步建议”或自动决策。
- 任务结构批量调整时使用 `xinzhi-cli xiezuo workflow patch --file <patch.json> --task <taskId> --dry-run --json` 先预览树形结果与即将发送的 expected，再执行；一次 patch 内的改名/改父/正文/提示/连线/移出是一份回执。

<!-- reference: references/templates.md · sha256:a7ef1bf61f5b2b01ffc7b544869f4af8a98ea83e504dcae095d390c442b543b4 -->

## 模板任务

`writebackGuide` 中关于模板与任务的规则优先。这里只记操作边界：

- 模板只写**默认计划、三类正文模板/说明与提示**；不要把某次执行的 `status`、`progress`、证据、实际结果写进模板对象/模板正文/模板提示。
- 已有任务采用/重组模板优先用 `workflow adopt` 的 `createSteps`：CLI 便捷入口为 `xinzhi-cli xiezuo workflow adopt --task <taskId> --template <templateObjectId> --create-steps`，自动带模板 placements；先 `--preview` 看 `wouldCreateSteps` 和 `warnings`，确认后再写入。新步骤自动 `ownerObjectId`=根/父 placement 对象、`accessMode=INHERIT`、`PRIVATE`，不需要先裸 `create`；`KEEP` 不接受 `createSteps`，结构变更用 `APPLY`。若必须普通 `create`，必须带 `ownerObjectId`=父步骤/根任务对象 ID；不要先裸 `create` 再 adopt。`adopt`/`patch` 出现 `STEP_NOT_OWNED` 警告表示有顶层独立任务被复用为步骤（合法但会单独出现在任务列表），修复请用受控的 `workflow.repair-step-ownership` 预览→确认流程，不要改 `ownerObjectId`（不可变）。
- 系统内置默认模板只读。自定义模板的提示和版本要看权限：编辑模板正文/名称需相应编辑权限；发布版本、改提示需相应模板编辑/发布权限，服务端逐次核验，界面和 CLI 不是授权来源。
- 修改模板用现有通用命令/结构化命令，不假设有专门的模板高层 CLI。常用路径：`xiezuo workflow create --file template-draft.json` 复用 publish-draft（draft 的 role 为 `TEMPLATE`），或 `xiezuo command --file command.json` 调现有 `workflow` / `publish-template-version`；改提示在 workflow patch 的 `fieldHints` 里按 `task` / `step` 覆盖（`null` 清除覆盖并回退平台默认）。模板上的 workflow patch 由服务端同时要求根对象 EDIT、CONTROL、SHARE 及引用步骤相应权限；权限不足时不要绕过界面或换入口，请找有权限的人处理。
- 发布新版本不改旧任务、旧版本正文/提示/状态；读者仍从原版本和原任务事实读。新任务只继承它所采用的模板版本。
- 模板提示是默认提示，不是任务正文；不要把提示写进任务正文替代正文，也不要复制平台默认提示到模板副本。默认提示始终从平台 `writebackGuide` / 生效 `fieldHints` 读取。
- 旧模板没有 `fieldHints` 时自然回退平台默认；旧版本没有该字段不报错、不迁移、不回填。

<!-- reference: references/writeback.md · sha256:998f7224dce349897c7aa6e534d73390c7e8fd991598907400920cc58822c76f -->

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
