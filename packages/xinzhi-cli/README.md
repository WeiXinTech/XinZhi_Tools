# xinzhi-cli · 心织协作任务 SDK 与 xinzhi Skill

心织协作任务 SDK 与统一入口 `xinzhi-cli` 的 `xiezuo` 子命令组。CLI 只负责把平台公开的 HTTP API 写成可重复、可读回的操作：不新增权限、不新增状态枚举，也不计算“下一步建议”。配套的 **xinzhi Skill**（标识 `xinzhi`）是独立的 Skill 产品，有自己的版本号。

## 包与入口

- 包名：`@weixintech/xinzhi-cli`（当前工作区包与对外 npm 包名一致）；配套的 `@weixintech/xinzhi-skill` 包在 `packages/xinzhi-skill/`。两个包当前均为 `0.1.3`，使用同一版本号；**当前不发布 npm 包**（2026-12-19 用户决定：没有 npm 账号，npm 发布取消），分发走本站下载与 GitHub Release。
- 唯一可执行入口：`xinzhi-cli`。本期协作命令都在 `xiezuo` 子命令组；登录、退出、配置等通用命令在顶层。
- 入口再次确认：`xinzhi-cli xiezuo guide`、`xinzhi-cli xiezuo show <task>`、`xinzhi-cli xiezuo step show <step> --category input`。
- 所有命令支持 `--json`，机器读取时 stdout 只有一份 JSON。需要大段正文时只接受 `--input-file` / `--process-file` / `--output-file` 或 `--text-file -`。

本地使用：

```sh
npm ci
npm run build -w @weixintech/xinzhi-cli
npm link -w @weixintech/xinzhi-cli   # 可选：把 xinzhi-cli 放入 PATH
xinzhi-cli --help
```

连接说明页的“本地工具”区块提供本包的 `xinzhi-cli-0.1.3.tgz` 与 `xinzhi-SKILL.md` 下载（只含工具与说明，不含账号、企业、任务数据或凭据；附 SHA-256 与大小）。下载后可：

```sh
npm install --global ./xinzhi-cli-0.1.3.tgz
# 把 xinzhi-SKILL.md 安装为 Agent 的 skills/xinzhi/SKILL.md（旧 skills/xinzhi-xiezuo 请迁移并删除，避免重复加载）
xinzhi-cli xiezuo guide --json
xinzhi-cli xiezuo show <taskObjectId> --json
```

Skill 只规定流程导航，不内嵌平台规范全文；每次开始或接手先读 `xiezuo guide` 与 `xiezuo show`，按需再 `step show`。模板/提示/版本规则以平台 guide 与当前字段提示为准。

Skill 的规范源在 `packages/xinzhi-skill/`（`SKILL.md` + `references/*.md`）；本包内 `SKILL.md` 与连接页下载 `xinzhi-SKILL.md` 都是同一份自包含单文件（入口 + 参考，文件头带 `skillVersion` / `sourceHash`，由 `packages/xinzhi-skill/scripts/build-skill.mjs` 生成）。更新 Skill：`xinzhi-cli upgrade --skill --skill-file <当前 SKILL.md 路径>`（先在 `xinzhi-cli doctor --json` 中看 `doctor.updateCommands.skill`）。

## 版本、缓存与更新

`xinzhi-cli`（包版本）与 `xinzhi Skill`（`SKILL.md` frontmatter `version`）各有独立 SemVer；它们与 `schemaDigest`、`writebackGuide.version`、`schemaVersion` 是不同概念，不能混用。capabilities 的 `localTools.releases.{cli,skill}` 公布 `latest`、`minimumCompatible`、npm 包名与 `files[{name,url,sha256,size}]`；来源为 `platform`。

```sh
xinzhi-cli doctor --json                         # 本地诊断 + 版本状态；优先读 24h 缓存，缺失/过期才联网
xinzhi-cli check --source platform|github-release|npm --json   # 手动检查并刷新缓存
xinzhi-cli upgrade [--yes] [--dry-run]           # 检查 → 提示 → 下载 → 校验 SHA-256/来源 → npm install -g
xinzhi-cli upgrade --skill --skill-file <SKILL.md> [--yes]     # 原子更新 Skill 文件
```

- 缓存文件位于配置目录 `version-cache.json`，TTL 24 小时；正常命令不联网，只可能读取缓存并打印提示（不阻塞）。`--version` / help 不读网络。`--offline` 只读缓存，`--refresh` 强制联网刷新。
- 只有缓存缺失/过期、手动 `check`/`upgrade`、或服务端返回 `CLIENT_UPGRADE_REQUIRED` / `SCHEMA_DIGEST_MISMATCH` / `SCHEMA_DRIFT_UPGRADE_REQUIRED` 时才访问版本来源。超时、断网、5xx 只显示旧缓存或 `unknown`，不会被当作“需要更新”。
- 每次请求带 `x-xinzhi-cli-version`（可选 `x-xinzhi-skill-version`）。服务端若判定低于 `minimumCompatible`，公共 HTTP 的写方法（非 GET/HEAD/OPTIONS，鉴权后判断）与 MCP 的非只读工具返回 `CLIENT_UPGRADE_REQUIRED`（HTTP 426 / MCP 工具错误结果）；GET/HEAD/OPTIONS 与 MCP 只读工具不拦；仍兼容的旧版只提示不阻断；不带版本头的旧客户端保持兼容。`schemaDigest` 漂移拦截继续有效。
- 来源：默认当前部署平台清单（`/capabilities.localTools`）；`npm` 只读官方 `registry.npmjs.org`（当前没有 npm 包，仅保留为可选兼容来源；镜像延迟只提示）；`github-release` 需显式 `--repository owner/repo` 或 `XINZHI_GITHUB_REPOSITORY`（或 GitHub API 返回的统一清单资产）。只有显式在 `config.json` 配置 `"fallbackSources": ["platform", "github-release", "npm"]` 才按顺序尝试；每次失败都保留在 `failures` 里，非平台来源的结果只作参考，不据以宣布必须更新。
- `installSource` 记录为 `platform` / `github-release` / `npm` / `git` / `unknown`；读不到=unknown，不猜。源码/git 安装由 doctor 识别，`upgrade` 不自动覆盖，会提示自行 `git pull` 后构建安装。
- 根目录下运行源码时 `installSource` 为 `git`；测试或手工覆盖可用 `XINZHI_INSTALL_SOURCE` 或 `XINZHI_SKILL_FILE`。`--skill-file` 可直接指定正在读取的 SKILL.md，升级会先确认，不会静默覆盖。

## OAuth 本机登录

CLI 使用标准 OAuth 2.0 授权码 + PKCE（S256）+ 本机回调，和 HTTP API / MCP 共用同一个 resource/audience，不新增 scope。发起登录前需要由环境管理员在身份服务登记一个本机客户端（建议 client id 为 `xinzhi-cli`）：

- 客户端类型：native；`token_endpoint_auth_method: none`；
- 回调：`http://127.0.0.1:53682/callback`（可用 `--redirect-port` 改为本机端口）；
- 授权类型：`authorization_code`、`refresh_token`；响应类型：`code`；
- 不新增 scope：`collaboration:read:v2`、`collaboration:write:v2`，需要跨会话续接时再申请 `offline_access`（CLI 默认请求离线续接）。

```sh
xinzhi-cli login --api-base http://127.0.0.1:3801/api/collaboration/v1
xinzhi-cli login --api-base <协作 API 基址> --org <organizationId> --no-browser
xinzhi-cli logout
```

浏览器必须打开完整授权 URL；若终端只打印了 URL，请把它完整复制到浏览器中登录并同意。令牌和 refresh token 只写入本机配置目录（默认 `~/.config/xinzhi-cli/credentials.json`，权限 0600；可用 `XINZHI_CLI_HOME` 或 `XDG_CONFIG_HOME` 调整），不会写入仓库、文档、任务正文或日志。`--api-base` 是协作 API 基址（通常以 `/api/collaboration/v1` 结尾；也接受服务器根地址）。

`--org` 默认取登录配置或 `XINZHI_ORG_ID`。如果没有指定企业但当前授权只包含一个企业，CLI 会选择并记录它；多个企业时必须显式选择。

## 读：先 guide，再 show，再按需读正文

```sh
xinzhi-cli xiezuo guide                              # capabilities.writebackGuide 的唯一来源
xinzhi-cli xiezuo show <task-objectId> --json         # 全景：步骤、状态、依赖、版本/pin、元数据、最新进展
xinzhi-cli xiezuo step show <step-objectId>           # 只读该步状态与最新项目进展，不拉正文
xinzhi-cli xiezuo step show <step-objectId> --category input --revision <contentRevision>
xinzhi-cli xiezuo step show <step-objectId> --category input --start 262144 --length 65536
```

`show` 对普通任务只发起 3 次批量读取：任务 workflow、该准确 revision 的 `workflow-progress`、根对象。它不按步骤逐条读取，不返回三类正文全文或 progress 历史；`guideVersion`、`capturedAt`、步骤原码/语义/显示名、可用状态、当前版本与 pin、正文元数据、最新 progress 都在结果里。`steps[].contentAdoption` 是服务端按 placement 返回的采用状态（`adopted` / `source-newer` 与 `changedFields`）；非 JSON 输出会用“来源有新修订，当前流程未采用”列出步骤和差异，这是非阻断事实、不是失败警告。`step show --category ...` 默认以 256KB 分页读取该类全文并拼好；传入 `--length` 时只取一页，返回 `range.nextStart` 供下一次 `--start` 使用。

## 写：每次带 expected revision 并读回

```sh
xinzhi-cli xiezuo step start <step> --text "开始处理"
xinzhi-cli xiezuo step progress <step> --text "已完成第一轮核对" [--status <code-or-semantic>]
xinzhi-cli xiezuo step content <step> --input-file ./input.md --process-file ./plan.md
printf '%s' "大正文" | xinzhi-cli xiezuo step content <step> --output-file -
xinzhi-cli xiezuo step complete <step> --text "核对完成"
xinzhi-cli xiezuo step skip <step> --text "本步不再执行：原因..."
xinzhi-cli xiezuo step status <step> --status blocked --text "等待外部依赖"
xinzhi-cli xiezuo step content <step> --output-file ./deliverable.md --sync-pin
xinzhi-cli xiezuo operation <operationId>             # 按原 operationId 查原操作
xinzhi-cli xiezuo command --file ./command.json       # 通用 command 入口
xinzhi-cli xiezuo workflow create --file ./draft.json [--dry-run]
xinzhi-cli xiezuo workflow patch --file ./patch.json --task <taskId> [--dry-run]
xinzhi-cli xiezuo workflow adopt --task <taskId> --template <templateObjectId> --create-steps [--preview] [--scope <ids>] [--dry-run]
xinzhi-cli xiezuo workflow adopt-content <taskId> --all --dry-run
xinzhi-cli xiezuo workflow adopt-content <taskId> --placements a,b [--expected-workflow-revision <rev>] [--note "显式采纳"] [--dry-run]
```

- `start` / `complete` / `skip` 分别按语义 `running` / `completed`（也接受 `done`）/ `cancelled` 从步骤当前 defaults 的可用状态中解析实际状态码；找不到就不发写请求，并列出可用状态。`--status` 可以传状态码或语义。
- 进展文本必填：`--text` 或 `--text-file <path|->`。缺文本在发任何网络请求前按参数错误退出。
- `step content` 至少给一类正文；使用文件或 stdin，不在命令行内联大段文本。写完后如果来源已有新修订，结果会给出 `pinBehind: true` 和非阻断的“来源有新修订，当前流程未采用”提示，但不会自动改 pin。
- `step complete` 发现某个正文分类为空/未提供时只提示事实并继续，不阻断，也不需要 `--force`。
- `step content --sync-pin` 通常用一条 `workflow/patch` 命令同时落下正文和 pin；若正文已等于当前正文而仅 pin 落后，会显式调用 `workflow/adopt-content` 并返回新 workflow revision，不再把 patch 的 NO_CHANGE 当成缺 revision 的错误。不带 `--sync-pin` 时仍先写正文，再读回并如实提示“来源有新修订，当前流程未采用”。正文所属任务通常从对象的负责人链推断，也可用 `--task <taskId>` 明确指定。
- `workflow adopt-content <taskId>` 是显式“采纳当前正文”入口：`--all` 只选择该 target workflow revision 直属且 `state: "source-newer"` 的全部 placement，`--placements a,b`（或 `--placement a`）逐项/批量选择。`contentAdoptions` 以 `(workflowObjectId, workflowRevision, placementId)` 标识，嵌套 workflow 可能复用 placementId；`xiezuo show` 只配对目标 workflow 直属步骤，嵌套来源修订要以其所属 workflow 对象为 target 另办。先加 `--dry-run` 看即将发送的 command、每个 placement 的版本与 `changedFields`，再去掉执行；`--expected-workflow-revision <rev>` 可锁定预期头。命令带 expectedWorkflowRevision 与每个目标当前 contentRevision，服务端原子校验后只移动指定 placement 的 pin 并返回完整新 workflow revision；重复已采用 NO_CHANGE，revision 过期 409 WORKFLOW_CONFLICT，contentRevision 过期 409 CONTENT_CONFLICT。旧 workflow 版本的 pin 保留，不批量回填，不自动改任务状态。
- `workflow create --file <draft.json>` 是现有 `workflow/publish-draft` 的薄封装；`workflow patch --file <patch.json> --task <taskId>` 是现有 `workflow` 命令 `patch` action 的薄封装。两份文件都支持 `-` 从 stdin 读取，`--dry-run` 只读当前状态并输出即将提交的 command 与步骤树预览，不发送写入。
- `workflow adopt --task <taskId> --template <templateObjectId> --create-steps` 是 `workflow` 命令 `adopt` 的便捷封装：只读取当前任务与模板结构，自动以模板 placements 生成 `createSteps`、根任务 mapping 与 scope（默认 `[taskId]`，可用 `--scope` 追加），不再手写 mappings 或新对象；新步骤自动拥有 `ownerObjectId`=根任务/父步骤对象、`accessMode=INHERIT`、`PRIVATE`。默认先发预览再确认（APPLY 预览→previewToken→确认）；`--preview` 只返回预览（含 `wouldCreateSteps` 与 `warnings`），`--dry-run` 只读渲染即将提交的 command。`--create-steps` 也可带 `<json|@file>` 指定显式 createSteps；`--file <adopt.json|-> --create-steps` 会保留文件中显式 mappings 的已有步骤（不按名称猜身份），仅为其余未映射模板 placement 自动补 createSteps，并由 CLI 补齐 expected 版本。
- **步骤归属警告**：`workflow adopt` 的预览与 `workflow adopt` / `workflow patch` 的回执（patch 目前没有服务端预览）如包含 `warnings[].code === "STEP_NOT_OWNED"`（带 `objectId` 与说明），表示该步骤绑定的对象仍是顶层独立任务，会单独出现在任务列表；这不是硬拒绝，但应显式处理或改用受控的 `workflow.repair-step-ownership` 流程（先预览，再确认；整笔事务失败回滚）。新步骤优先 `createSteps`（`KEEP` 不接受 `createSteps`，结构变更用 `APPLY`）；若必须普通 `create`，必须传 `ownerObjectId`=父步骤/根任务，不要先裸 create 再 adopt。
- 写请求携带当前 `controlRevision`（正文用 `contentRevision`）作为 expected，返回 operationId 后自动读回对象。网络中断时不会自动换 operationId 重试：按提示用 `xinzhi-cli xiezuo operation <operationId>` 查询原操作。
- 没有 `next` / `lint`，不做“下一步建议”或“缺正文/依赖就不让完成”的客户端逻辑。

## 任务简报复核

写命令回执带 `taskBriefReview.taskObjectIds` 时，先读该任务最新 brief（`GET /objects/:id/task-brief`）与其中的最新可读依据。任务简报是给人看的实时摘要，**不是证据**；事实仍以步骤、进展、记录为准。

- 进展、结果或卡点变化就 `UPDATE`，写 ≤160 字、单行的当前简报并选择最新可读证据；不要默认 `KEEP`，`KEEP` 只在原句仍准确时使用。
- 没有旧文字时不能 `KEEP`（保持 pending）：先 `UPDATE` 写首条，不能出现 reviewed 却无文字。
- 阶段完成、评审/发布完成、阻塞/解除阻塞、最终收尾都要复核；最后一条写最终结果/状态。相同文字重复 `KEEP` 的历史显示「保持原句」，不改写历史。
- CLI 可通过通用命令入口提交 `task-brief`（入参加 `expectedRevision`、`reviewToken`，`UPDATE` 再带 `text` 与至少一条 `evidence`）：`xinzhi-cli xiezuo command --file task-brief-command.json`。

### workflow patch 文件

`patch.json` 是一个对象（`taskId` 也可用 `--task` 指定），字段与标准 `workflow` 命令的 `patch` input 一致：

- `addSteps`：`placementId`、`parentPlacementId`、`name`、可选 `summary`/`body`/`categories`；新步骤按数组顺序追加，并创建受当前权限约束的新对象。
- `updateSteps`：按 `placementId` 改名（`name`）、摘要（`summary`）、三类正文（`categories`）或换父（`parentPlacementId`，`null` 表示根下）。改名称/摘要/正文必须带该步骤当前 `expectedContentRevision`；CLI 会自动用最新读取的 current contentRevision 补齐（也可在文件中显式给出）。只换父不必改正文。
- `removePlacementIds`：只把步骤移出 workflow，不删除对象、正文、历史；相关连线必须在同一 patch 用 `removeLinkIds` 明确删掉，否则校验失败且整条命令回滚。
- `addLinks`（`id`/`fromPlacementId`/`toPlacementId`/`kind`/`label`）与 `removeLinkIds`：增删依赖、引用、返工连线。
- `fieldHints`：`task` 与 `step` 覆盖值会**按字段合并**到模板/任务自己的提示；`null` 清除整个提示覆盖（清除后回退平台默认）。`fieldHints.step` 的键是 placementId。
- 输入不接受 `rules`、`routing`、`templatePublication`、`adoption` 的修改；这些继续由 `define`/`adopt` 等现有能力负责。

`--dry-run` 不发送写命令；在真实写入前先用 `show` 与 `step show` 读当前事实。patch 成功后 CLI 返回一个 operationId、新 workflow revision 和读回的 pin；失败（如 expected 过期 409、缺 expectedContentRevision、权限不足、父子环）整个事务回滚，重读最新版本后再发起。

```sh
xinzhi-cli xiezuo show <task> --json
cat > patch.json <<'JSON'
{
  "addSteps": [{ "placementId": "review", "parentPlacementId": "stage-two", "name": "独立 Review", "summary": null }],
  "updateSteps": [{ "placementId": "core", "parentPlacementId": "stage-two", "name": "核心实施", "categories": { "input": { "label": "任务详情", "source": "更新后的正文" } } }],
  "addLinks": [{ "id": "core-review", "fromPlacementId": "core", "toPlacementId": "review", "kind": "DEPENDENCY", "label": "" }],
  "removePlacementIds": ["old"], "removeLinkIds": ["old-link"]
}
JSON
xinzhi-cli xiezuo workflow patch --file patch.json --task <task> --dry-run --json
xinzhi-cli xiezuo workflow patch --file patch.json --task <task> --json
```

`workflow create` 的 `--file` 接受 `collaboration-workflow-draft-v1`（与页面/`publish-draft` 相同的 draft shape；可含父子步骤、三类正文、提示与连线），也接受 `{ "draft": ..., "note": ... }` 包装。

## 通用操作目录：api list / describe / call

`api list` 读取平台公开操作目录；`api describe <operationId>` 在目录字段之外，会按该操作的 `inputSchemaRef` 读取当前 `/schema`：

- 有 `inputSchemaRef` 时输出 `inputSchemaStatus: "INCLUDED"` 和已解析的 `inputSchema`（内嵌它引用的 `$defs` 与 `$schema`，可独立交给本地 JSON Schema 校验器），并附 `inputSchemaNote`。
- 没有 `inputSchemaRef` 时输出 `inputSchemaStatus: "NOT_AVAILABLE"`、`inputSchema: null` 和说明；目录不提供逐操作 Schema，也不会伪造。

`api call <operationId> --input <file|-> --dry-run` 会在本地按 `inputTransport` 校验即将发送的 query 字符串映射或 request body：

- 校验通过：保留原有 dry-run 回显（`dryRun`、`method`、`path`、`query`/`body`、`note`），并带 `schemaValidated: true` 与 `schemaValidation`。
- 校验失败：退出码非零，错误码 `DRY_RUN_SCHEMA_INVALID`，`error.details.issues[]` 给出相对 query/body 的 JSON Pointer `path`、`keyword` 与原因；不会发送该操作请求（读取目录与 `/schema` 除外）。
- 操作没有 `inputSchemaRef` 时：仍保持旧 dry-run 回显，`schemaValidated: false`，`schemaValidation.reason: "NO_INPUT_SCHEMA_REF"`；不会声称已校验。
- 本地校验覆盖当前 `/schema` 用到的 draft 2020-12 子集（`$ref` → `#/$defs`、type/properties/required/additionalProperties、enum/const、anyOf/oneOf/allOf、数组与字符串/数字边界等）；`format` 按 2020-12 作为注解（当前 date/date-time 另有 pattern），服务器 Zod 校验仍是最终权威。
- 当前 `inputSchemaRef` 覆盖是 **partial：23/131**（22 个共享 query 指针 + 1 个 command 信封）。其余 108 个缺口不再维护手工 operationId 清单，而由主仓 catalog 生成只读基线 `collaboration-input-schema-gap-baseline.json`（含 included/missing 清单、规则版本与稳定 contentHash）；目录的 `coverage.inputSchemaCoverage` 保留缺失清单、未登记项、过期项与原因。新增操作必须声明可解析的指针；暂缺时运行 `npm run generate:collaboration-input-schema-gap-baseline` 重新生成基线并提交 diff。覆盖门禁在 `tests-api-collaboration` 的 `schema-contract` 目标中比较实际缺口与 baseline，拒绝未登记新增或已过期条目；并会按已登记 schema 在测试运行时自动生成合法/非法输入样例交本地 dry-run 校验器验证，未登记的 108 个操作仍报告为未验证。

`--input` 目前只解析 JSON 文件/stdin，**不支持 YAML**（尝试 YAML 会得到 `INPUT_INVALID_JSON`）。GET 的数组字段在发送前按逗号拼接，POST 的数组按 JSON 发送；dry-run 校验针对转换后的实际 query/body。路径参数由既有检查保证存在，并会从校验对象中移除（它们不在共享 query Schema 内）。

## schemaDigest 与漂移

`guide` / 写命令会读取 capabilities，并取 `/schema` 响应体的 SHA-256 与 `capabilities.schemaDigest` 完全比对；不一致时返回 `SCHEMA_DIGEST_MISMATCH`。若本机上次记录的 digest 与服务端不同，CLI 会提示 schema 已变化并停止旧结构高层写入（返回 `SCHEMA_DRIFT_UPGRADE_REQUIRED`）；核对并升级后运行 `xinzhi-cli xiezuo schema --accept` 才更新本机基线。读全景仍可进行，不受该写入保护阻断。

## SDK

```ts
import { XiezuoClient, loginWithBrowser, discoverOAuth } from "@weixintech/xinzhi-cli";

const client = new XiezuoClient({ apiBase, organizationId, accessToken });
const guide = await client.guide();
const show = await client.show(taskId);               // 3 次批量请求
const step = await client.stepShow(stepId, { category: "input" });
await client.step.start(stepId, { text: "开始处理" });
await client.step.updateContent(stepId, { input: "正文" });
await client.step.progress(stepId, { text: "进展", status: "running" });
await client.step.complete(stepId, { text: "完成" });
```

SDK 暴露 OAuth 本地登录/刷新、capabilities/schema 校验、全景、单步分页、进展/正文/状态写回、通用 `command()` 与 `operation()`；高层方法只是标准 command 的薄封装。响应字段按 `/schema` 与平台 wire view 定义，不在 SDK 里重算业务规则；状态码/语义以服务端 `workflow-progress`（或步骤对象 defaults 的状态语义）为准。

## 许可

- 代码（`src/`、`dist/` 的 JavaScript 与类型声明、脚本及测试）：**Apache-2.0**，全文见 `LICENSE`。
- 文档与 Skill 文本（本 README、`SKILL.md` 及其他说明文字）：**CC-BY-4.0**，全文见 `LICENSE-CC-BY-4.0`。
- 版权与许可范围汇总见 `NOTICE.md`；第三方声明见 `THIRD_PARTY_NOTICES.md`；商标使用说明见 `TRADEMARK.md`。
