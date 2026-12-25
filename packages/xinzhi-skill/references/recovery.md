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
