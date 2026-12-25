---
name: xinzhi
version: 0.1.7
description: 使用心织官方 xinzhi-cli 接续协作任务：发现/列任务与模板、读报表/记录/时间线/历史并导出，按任务状态全景与单步正文恢复事实，再在开始、有变化、完成时安全写回。适用于接手、分析复盘、继续、回报进展、更新正文/状态、跳过步骤及维护模板的任务。平台规范永远以 capabilities.writebackGuide 为准。
---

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
