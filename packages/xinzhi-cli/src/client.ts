import { createHash, randomUUID } from "node:crypto";
import type {
  AvailableStatusView, CategoryMetadata, CollaborationCapabilities, CollaborationObjectView, CollaborationResult,
  CollaborationSourceRangeView, CollaborationStatusSemantic, ContentCategory, FieldHintValues, WorkflowLinkView,
  WorkflowContentAdoptionView, WorkflowStepStatesView, WorkflowStepView, WorkflowView, WritebackGuideView, CollaborationOrganizationsView,
} from "./contracts.js";
import { XinzhiXiezuoError } from "./errors.js";
import { GENERATED_SCHEMA_DIGEST } from "./generated-schema.js";
import { presentStatus, resolveAvailableStatus } from "./status.js";
import { cliVersion } from "./version.js";

export type FetchLike = typeof fetch;
export type XiezuoInvocationChannel = "sdk" | "cli" | "http_api" | "api";
const categories: readonly ContentCategory[] = ["input", "process", "output"];
const defaultCategoryLabels: Record<ContentCategory, string> = { input: "任务主体", process: "任务执行方案", output: "交付物" };
const defaultRangeBytes = 262_144;
const contentAdoptionKey = (workflowObjectId: string, workflowRevision: string, placementId: string) =>
  JSON.stringify([workflowObjectId, workflowRevision, placementId]);

export interface XiezuoClientOptions {
  apiBase: string;
  organizationId?: string;
  accessToken: string;
  fetch?: FetchLike;
  /** Called once after a 401 before the request is retried. */
  onUnauthorized?: () => Promise<string | null | undefined>;
  /** Last schema digest persisted by the CLI, used only to detect change. */
  lastSeenSchemaDigest?: string;
  /** User explicitly accepted the current server schema after checking the upgrade. */
  acceptSchemaDrift?: boolean;
  checkSchemaOnWrite?: boolean;
  /** SemVer this CLI sends in every request (defaults to the package version). */
  cliVersion?: string;
  /** Optional SemVer of the Skill currently driving the Agent; sent when known. */
  skillVersion?: string;
  /** Optional Agent client product name (1–24 Unicode chars, internal single spaces allowed).
   * The server normalizes NFKC/whitespace and aliases; display/statistics only, never authority. */
  clientName?: string;
  clientVersion?: string;
  clientInstanceId?: string;
  /** Optional invocation channel claim. The SDK defaults to `sdk`; the CLI
   * uses `cli`; direct HTTP callers send their own header. */
  invocationChannel?: XiezuoInvocationChannel;
  onWarning?: (message: string) => void;
}

export interface ShowStep {
  placementId: string;
  parentPlacementId: string | null;
  objectId: string;
  name: string;
  pin: { objectId: string; contentRevision: string; workflowRevision: string | null };
  currentContentRevision: string | null;
  controlRevision: string | null;
  status: string | null;
  statusRaw: string | null;
  statusCode: string | null;
  semantic: CollaborationStatusSemantic | null;
  statusLabel: string | null;
  availableStatuses: AvailableStatusView[];
  categories: CategoryMetadata[] | null;
  legacyBodyBytes: number;
  progressUpdatedAt: string | null;
  progress: string | null;
  blockedReason?: string | null;
  blockedSince?: string | null;
  archived: boolean | null;
  deleted: boolean | null;
  pinBehind: boolean | null;
  /** Server-provided source-revision adoption state for this placement. */
  contentAdoption: WorkflowContentAdoptionView | null;
  missingState: boolean;
  dependsOn: string[];
  actions: string[];
  /** Only this step's declared override (defaults stay once at ShowResult.fieldHints). */
  fieldHintsOverride?: Partial<FieldHintValues>;
}

export interface ShowResult {
  schemaVersion: "xinzhi-xiezuo-show-v1";
  taskId: string;
  name: string;
  guideVersion: string;
  capturedAt: string;
  stateCapturedAt: string;
  workflow: { revision: string; version: number; role: string; independentTask: boolean; rootContentRevision: string };
  root: Record<string, unknown>;
  fieldHints?: unknown;
  links: WorkflowLinkView[];
  dependencies: { fromPlacementId: string; toPlacementId: string; label: string }[];
  steps: ShowStep[];
  warnings: string[];
}

export interface StepReadResult {
  schemaVersion: "xinzhi-xiezuo-step-show-v1";
  objectId: string;
  name: string;
  contentRevision: string;
  controlRevision: string;
  status: string | null;
  statusRaw: string | null;
  statusCode: string | null;
  semantic: CollaborationStatusSemantic;
  statusLabel: string | null;
  availableStatuses: AvailableStatusView[];
  progress: string;
  progressUpdatedAt: string | null;
  archived: boolean;
  deleted: boolean;
  actions: string[];
  category?: ContentCategory;
  label?: string | null;
  requestRevision?: string;
  body?: string;
  range?: CollaborationSourceRangeView["range"] & { nextStart: number | null };
  provided?: boolean;
}

export interface StepWriteResult {
  operationId: string;
  result: CollaborationResult;
  selectedStatus?: AvailableStatusView;
  readback: Record<string, unknown>;
  warnings: string[];
}

export interface StepContentResult {
  operationId: string;
  result: CollaborationResult;
  readback: Record<string, unknown>;
  contentRevision: string;
  pinBehind: boolean | null;
  pin?: { taskId: string; placementId: string; contentRevision: string } | null;
  warnings: string[];
}

export interface CollaborationOperationView {
  operationId: string;
  title: string;
  kind: "read" | "write" | "manage" | "action";
  group: { id: string; title: string };
  http: { method: "GET" | "POST" | "DELETE"; path: string; pathParams: string[] };
  mcpTools: string[];
  requiresScopes: string[];
  readOnly: boolean;
  inputTransport: "query" | "body" | "none";
  inputSchemaRef: string | null;
  schemaRef: string;
  inputGuide: string;
  outputGuide: string;
  permissionGuide: string;
  recoveryGuide: string;
  pagination: string;
  idempotency: string;
  sideEffects: string;
  deprecated: boolean;
  replacedBy: string | null;
  note: string | null;
  example: { method: string; path: string; input: Record<string, string | null> };
}

export interface CollaborationOperationsCatalogView {
  schemaVersion: string;
  catalogVersion: number;
  schemaUrl: string;
  coverage: Record<string, unknown>;
  operations: CollaborationOperationView[];
}

export interface WorkflowMutationResult {
  operationId: string;
  result: CollaborationResult;
  workflow: WorkflowView;
}

export interface WorkflowContentAdoptionTarget {
  placementId: string;
  contentRevision: string;
}

export interface WorkflowContentAdoptionCandidate extends WorkflowContentAdoptionView {
  name: string | null;
}

export interface WorkflowContentAdoptionPlan {
  taskId: string;
  expectedWorkflowRevision: string;
  headRevision: string | null;
  expected: { control: string };
  selected: WorkflowContentAdoptionCandidate[];
  /** All currently readable placements with their server-provided adoption state. */
  contentAdoptions: WorkflowContentAdoptionView[];
}

export function newOperationIdentity(): { operationId: string; idempotencyKey: string } {
  const operationId = `xinzhi-${randomUUID()}`;
  return { operationId, idempotencyKey: operationId };
}

function requireText(text: unknown): string {
  if (typeof text !== "string" || text.length === 0) {
    throw new XinzhiXiezuoError("PROGRESS_TEXT_REQUIRED", "缺少进展文本：请传入 --text 或 --text-file（- 表示 stdin）。");
  }
  return text;
}

export class XiezuoClient {
  readonly apiBase: string;
  readonly organizationId?: string;
  readonly warnings: string[] = [];
  readonly clientName?: string;
  readonly clientVersion?: string;
  readonly clientInstanceId?: string;
  readonly invocationChannel: XiezuoInvocationChannel;
  schemaDrift?: { previous: string; current: string; message: string };
  private accessToken: string;
  private readonly fetchImpl: FetchLike;
  private readonly options: XiezuoClientOptions;
  private schemaPromise?: Promise<CollaborationCapabilities>;
  private lastCapabilities?: CollaborationCapabilities;

  /** Present after verifySchema() succeeds. */
  get verifiedSchemaDigest(): string | undefined {
    return this.lastCapabilities?.schemaDigest;
  }

  constructor(options: XiezuoClientOptions) {
    this.options = options;
    this.apiBase = options.apiBase.replace(/\/+$/u, "");
    this.organizationId = options.organizationId;
    this.accessToken = options.accessToken;
    this.fetchImpl = options.fetch ?? fetch;
    this.clientName = options.clientName?.trim() || undefined;
    this.clientVersion = options.clientVersion?.trim() || undefined;
    this.clientInstanceId = options.clientInstanceId?.trim() || undefined;
    this.invocationChannel = options.invocationChannel ?? "sdk";
  }

  private warning(message: string) {
    this.warnings.push(message);
    this.options.onWarning?.(message);
  }

  private org(): string {
    if (!this.organizationId) {
      throw new XinzhiXiezuoError("ORGANIZATION_REQUIRED", "缺少企业（organizationId）：请在 xinzhi-cli login 时选择，或传入 --org / 设置 XINZHI_ORG_ID。");
    }
    return this.organizationId;
  }

  private async rawRequest(path: string, init: {
    method?: string; query?: Record<string, string | number | undefined | null>; body?: unknown;
    withOrg?: boolean; auth?: boolean; retryAuth?: boolean;
  } = {}): Promise<Response> {
    const url = new URL(`${this.apiBase}${path}`);
    for (const [key, value] of Object.entries(init.query ?? {})) {
      if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
    }
    const headers: Record<string, string> = {
      accept: "application/json",
      "x-xinzhi-cli-version": this.options.cliVersion ?? cliVersion(),
      ...(this.options.skillVersion ? { "x-xinzhi-skill-version": this.options.skillVersion } : {}),
    };
    // Fetch header values are ByteStrings: send UTF-8 percent-encoded ASCII;
    // the server decodes exactly once before NFKC/length validation.
    if (this.clientName) headers["x-wxt-client-name"] = encodeURIComponent(this.clientName);
    if (this.clientVersion) headers["x-wxt-client-version"] = this.clientVersion;
    if (this.clientInstanceId) headers["x-wxt-client-instance-id"] = this.clientInstanceId;
    headers["x-wxt-invocation-channel"] = this.invocationChannel === "api" ? "http_api" : this.invocationChannel;
    if (init.auth !== false) headers.authorization = `Bearer ${this.accessToken}`;
    if (init.withOrg !== false && this.organizationId) headers["x-wxt-organization-id"] = this.organizationId;
    if (init.body !== undefined) headers["content-type"] = "application/json";
    let response: Response;
    try {
      response = await this.fetchImpl(url, { method: init.method ?? "GET", headers,
        ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}) });
    } catch (error) {
      throw new XinzhiXiezuoError("NETWORK_UNKNOWN",
        `网络请求未返回确定结果：${error instanceof Error ? error.message : String(error)}。若这是写入，请按原 operationId 查询。`, { cause: error });
    }
    if (response.status === 401 && init.auth !== false && init.retryAuth !== false && this.options.onUnauthorized) {
      const next = await this.options.onUnauthorized();
      if (next) {
        this.accessToken = next;
        return this.rawRequest(path, { ...init, retryAuth: false });
      }
    }
    return response;
  }

  private async responseJson<T>(response: Response, path: string): Promise<T> {
    const text = await response.text();
    let body: unknown;
    try { body = text ? JSON.parse(text) : null; } catch { body = null; }
    if (!response.ok) this.throwResponseError(response, body);
    if (body === null) throw new XinzhiXiezuoError("INVALID_RESPONSE", `服务端响应不是 JSON（${path}）。`, { status: response.status });
    return body as T;
  }

  private throwResponseError(response: Response, body: unknown): never {
    const error = (body && typeof body === "object" && "error" in body ? (body as { error: unknown }).error : undefined) as
      { code?: string; message?: string; details?: unknown; requiredScopes?: string[]; facts?: unknown } | undefined;
    const code = error?.code ?? `HTTP_${response.status}`;
    const detail = error?.details !== undefined ? ` ${JSON.stringify(error.details)}` : "";
    const facts = error?.facts !== undefined ? ` ${JSON.stringify(error.facts)}` : "";
    const requestId = response.headers.get("x-request-id") ?? undefined;
    throw new XinzhiXiezuoError(code, `${code}（HTTP ${response.status}）${detail}${facts}${requestId ? ` requestId=${requestId}` : ""}`,
      { status: response.status, details: error?.details, requestId, body: body ?? undefined });
  }

  private async request<T>(path: string, init: Parameters<XiezuoClient["rawRequest"]>[1] = {}): Promise<T> {
    const response = await this.rawRequest(path, init);
    return this.responseJson<T>(response, path);
  }

  /** Fetch the generated schema catalog and check its exact UTF-8 SHA-256 against capabilities.schemaDigest. */
  async verifySchema(): Promise<CollaborationCapabilities> {
    if (!this.schemaPromise) this.schemaPromise = this.performSchemaCheck();
    return this.schemaPromise;
  }

  private async performSchemaCheck(): Promise<CollaborationCapabilities> {
    const capabilities = await this.capabilities();
    const response = await this.rawRequest(capabilities.schemaUrl?.startsWith("/") ? capabilities.schemaUrl : "/schema");
    if (!response.ok) {
      const text = await response.text();
      let body: unknown = null;
      try { body = text ? JSON.parse(text) : null; } catch { /* noop */ }
      this.throwResponseError(response, body);
    }
    const schemaText = await response.text();
    const digest = createHash("sha256").update(schemaText, "utf8").digest("hex");
    if (digest !== capabilities.schemaDigest) {
      throw new XinzhiXiezuoError("SCHEMA_DIGEST_MISMATCH",
        `GET /schema 的 SHA-256（${digest}）与 capabilities.schemaDigest（${capabilities.schemaDigest}）不一致，已停止按旧 schema 写入。`);
    }
    const previous = this.options.lastSeenSchemaDigest;
    const accepted = previous === capabilities.schemaDigest;
    if (capabilities.schemaDigest !== GENERATED_SCHEMA_DIGEST && !accepted) {
      const message = previous && previous !== capabilities.schemaDigest
        ? `服务端 schemaDigest 已变化（${previous.slice(0, 12)}… → ${capabilities.schemaDigest.slice(0, 12)}…），当前 SDK 生成时依据的是 ${GENERATED_SCHEMA_DIGEST.slice(0, 12)}…。SDK 落后于平台，请升级；旧结构高层写入已停止。核对后也可运行 xinzhi-cli xiezuo schema --accept。`
        : `当前 SDK 生成时依据的 schemaDigest 与平台不一致（SDK ${GENERATED_SCHEMA_DIGEST.slice(0, 12)}…，平台 ${capabilities.schemaDigest.slice(0, 12)}…）。SDK 落后于平台，请升级；旧结构高层写入已停止。核对后也可运行 xinzhi-cli xiezuo schema --accept。`;
      this.schemaDrift = { previous: previous ?? GENERATED_SCHEMA_DIGEST, current: capabilities.schemaDigest, message };
      this.warning(message);
    }
    this.lastCapabilities = capabilities;
    return capabilities;
  }

  private async ensureWritableSchema(): Promise<void> {
    if (this.options.checkSchemaOnWrite === false) return;
    await this.verifySchema();
    if (this.schemaDrift && !this.options.acceptSchemaDrift) {
      throw new XinzhiXiezuoError("SCHEMA_DRIFT_UPGRADE_REQUIRED", this.schemaDrift.message);
    }
  }

  async capabilities(): Promise<CollaborationCapabilities> {
    return this.request<CollaborationCapabilities>("/capabilities", { withOrg: false });
  }

  async organizations(): Promise<CollaborationOrganizationsView> {
    return this.request<CollaborationOrganizationsView>("/organizations", { withOrg: false });
  }

  async guide(): Promise<WritebackGuideView> {
    const capabilities = await this.verifySchema();
    return capabilities.writebackGuide;
  }

  async getObject(objectId: string): Promise<CollaborationObjectView> {
    this.org();
    return this.request<CollaborationObjectView>(`/objects/${encodeURIComponent(objectId)}`);
  }

  async getWorkflow(objectId: string, query: { revision?: string; cursor?: string; limit?: number } = {}): Promise<WorkflowView> {
    this.org();
    return this.request<WorkflowView>(`/objects/${encodeURIComponent(objectId)}/workflow`, {
      query: { revision: query.revision, cursor: query.cursor, limit: query.limit ?? 200 },
    });
  }

  async getWorkflowProgress(objectId: string, revision: string): Promise<WorkflowStepStatesView> {
    this.org();
    return this.request<WorkflowStepStatesView>(`/objects/${encodeURIComponent(objectId)}/workflow-progress`, { query: { revision } });
  }

  async getWorkflowTimeline(objectId: string, query: {
    workflowRevision?: string; from?: string; to?: string; types?: string; limit?: number; cursor?: string;
  } = {}): Promise<Record<string, unknown>> {
    this.org();
    return this.request<Record<string, unknown>>(`/objects/${encodeURIComponent(objectId)}/workflow-timeline`, { query });
  }

  async getWorkflowStepTimings(objectId: string, query: {
    workflowRevision?: string; limit?: number; cursor?: string;
  } = {}): Promise<Record<string, unknown>> {
    this.org();
    return this.request<Record<string, unknown>>(`/objects/${encodeURIComponent(objectId)}/workflow-step-timings`, { query });
  }

  async getTaskWorkflowIntelligence(input: {
    objectId: string; workflowRevision?: string | null;
  }): Promise<Record<string, unknown>> {
    this.org();
    return this.request<Record<string, unknown>>("/task-workflow-intelligence", {
      query: { objectId: input.objectId, workflowRevision: input.workflowRevision ?? undefined },
    });
  }

  async getTaskWorkflowIntelligenceSteps(input: {
    objectId: string; workflowRevision?: string | null; snapshotToken: string;
    query?: string; statusCode?: string; unregistered?: boolean; workPackageId?: string; leafOnly?: boolean;
    limit?: number; cursor?: string;
  }): Promise<Record<string, unknown>> {
    this.org();
    return this.request<Record<string, unknown>>("/task-workflow-intelligence/steps", {
      query: {
        objectId: input.objectId, workflowRevision: input.workflowRevision ?? undefined,
        snapshotToken: input.snapshotToken, query: input.query, statusCode: input.statusCode,
        unregistered: input.unregistered === undefined ? undefined : String(input.unregistered),
        workPackageId: input.workPackageId,
        leafOnly: input.leafOnly === undefined ? undefined : String(input.leafOnly),
        limit: input.limit, cursor: input.cursor,
      },
    });
  }

  async getSource(objectId: string, options: { revision?: string; category?: ContentCategory; start?: number; length?: number }): Promise<CollaborationSourceRangeView> {
    this.org();
    return this.request<CollaborationSourceRangeView>(`/objects/${encodeURIComponent(objectId)}/source`, {
      query: { revision: options.revision, category: options.category,
        start: options.start === undefined ? undefined : Math.max(0, Math.floor(options.start)),
        length: options.length === undefined ? undefined : Math.max(1, Math.floor(options.length)) },
    });
  }

  async command(envelope: Record<string, unknown>): Promise<CollaborationResult> {
    this.org();
    return this.request<CollaborationResult>("/commands", { method: "POST", body: envelope });
  }

  private async sendOperationCommand(envelope: Record<string, unknown>, operationId: string): Promise<CollaborationResult> {
    try { return await this.command(envelope); }
    catch (error) {
      if (error instanceof XinzhiXiezuoError) {
        if (error.code === "NETWORK_UNKNOWN") {
          throw new XinzhiXiezuoError("RESULT_UNKNOWN",
            `写入请求结果未知，请勿自动换键重试；请用原 operationId 查询：xinzhi-cli xiezuo operation ${operationId}`,
            { cause: error, operationId });
        }
        if (!error.operationId) {
          throw new XinzhiXiezuoError(error.code, `${error.message}（原操作 operationId=${operationId}，可按此查询原操作）`,
            { status: error.status, details: error.details, requestId: error.requestId, operationId, cause: error });
        }
      }
      throw error;
    }
  }

  async operation(operationId: string): Promise<unknown> {
    this.org();
    return this.request<unknown>(`/operations/${encodeURIComponent(operationId)}`);
  }

  async operationsCatalog(): Promise<CollaborationOperationsCatalogView> {
    return this.request<CollaborationOperationsCatalogView>("/operations-catalog", { withOrg: false });
  }

  /** Run only a path supplied by the authenticated operation catalog; callers never pass arbitrary URLs. */
  async apiRequest<T = unknown>(path: string, init: {
    method?: string; query?: Record<string, string | number | undefined | null>; body?: unknown;
  } = {}): Promise<T> {
    return this.request<T>(path, init);
  }

  /** Read a raw text download (for example a report export) on an authorized public path.
   * It shares auth, organization and retry handling with apiRequest but never JSON-parses
   * the body, and keeps the exact bytes (including a CSV BOM) for file output. */
  async apiText(path: string, init: {
    method?: string; query?: Record<string, string | number | undefined | null>;
  } = {}): Promise<{ text: string; bytes: Uint8Array; contentType: string | null; contentDisposition: string | null; captureId: string | null }> {
    const response = await this.rawRequest(path, init);
    const bytes = new Uint8Array(await response.arrayBuffer());
    const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
    if (!response.ok) {
      let body: unknown = null;
      try { body = text ? JSON.parse(text) : null; } catch { body = null; }
      this.throwResponseError(response, body);
    }
    return {
      text, bytes,
      contentType: response.headers.get("content-type"),
      contentDisposition: response.headers.get("content-disposition"),
      captureId: response.headers.get("x-wxt-capture-id"),
    };
  }

  /** Read all step index-level facts with exactly three batched reads for ordinary tasks:
   * workflow structure, workflow-progress, and the root object. Never downloads body text. */
  async show(taskId: string): Promise<ShowResult> {
    this.org();
    for (let attempt = 0; attempt < 3; attempt++) {
    try {
    let workflow = await this.getWorkflow(taskId, { limit: 200 });
    const first = workflow;
    const steps: WorkflowStepView[] = [...workflow.steps];
    const links: WorkflowLinkView[] = [...workflow.links];
    while (workflow.nextCursor && workflow.hasMoreVisible) {
      if (steps.length > 10_000) throw new XinzhiXiezuoError("SHOW_TOO_LARGE", "任务步骤超过全景显示上限 10,000。");
      const next = await this.getWorkflow(taskId, { revision: first.revision, cursor: workflow.nextCursor, limit: 200 });
      steps.push(...next.steps);
      links.push(...next.links.filter(link => !links.some(existing => existing.id === link.id)));
      workflow = next;
    }
    let state;
    try { state = await this.getWorkflowProgress(taskId, first.revision); }
    catch (error) {
      if (error instanceof XinzhiXiezuoError && error.code === "BASELINE_RESET_REQUIRED") continue;
      throw error;
    }
    if (state.headRevision && state.headRevision !== first.revision) continue;
    const root = await this.getObject(taskId);
    const byObject = new Map(state.steps.map(step => [step.objectId, step]));
    const adoptions = new Map((state.contentAdoptions ?? []).map(adoption =>
      [contentAdoptionKey(adoption.workflowObjectId, adoption.workflowRevision, adoption.placementId), adoption]));
    const dependencies = links.filter(link => link.kind === "DEPENDENCY")
      .map(link => ({ fromPlacementId: link.fromPlacementId, toPlacementId: link.toPlacementId, label: link.label }));
    const dependsOn = new Map<string, string[]>();
    for (const dependency of dependencies) {
      const current = dependsOn.get(dependency.toPlacementId) ?? [];
      if (!current.includes(dependency.fromPlacementId)) current.push(dependency.fromPlacementId);
      dependsOn.set(dependency.toPlacementId, current);
    }
    const stepViews: ShowStep[] = steps.map(step => {
      const current = byObject.get(step.pin.objectId);
      const hintOverride = first.fieldHints?.stepOverrides?.[step.placementId];
      if (!current) {
        return { placementId: step.placementId, parentPlacementId: step.parentPlacementId, objectId: step.pin.objectId,
          name: step.content.currentName ?? step.content.name, pin: step.pin, currentContentRevision: null, controlRevision: null,
          status: null,
          statusRaw: null, statusCode: null, semantic: null, statusLabel: null, availableStatuses: [],
          categories: step.content.categories ?? null, legacyBodyBytes: step.content.legacyBodyBytes,
          progressUpdatedAt: null, progress: null, blockedReason: null, blockedSince: null,
          archived: null, deleted: null, pinBehind: null, contentAdoption: null, missingState: true,
          dependsOn: dependsOn.get(step.placementId) ?? [], actions: step.actions,
          ...(hintOverride ? { fieldHintsOverride: hintOverride } : {}) };
      }
      const reportedAdoption = adoptions.get(contentAdoptionKey(first.objectId, first.revision, step.placementId));
      const contentAdoption = reportedAdoption ?? (state.contentAdoptions === undefined
        && step.pin.contentRevision !== current.contentRevision
        ? { workflowObjectId: first.objectId, workflowRevision: first.revision,
            placementId: step.placementId, objectId: step.pin.objectId,
            adoptedContentRevision: step.pin.contentRevision, currentContentRevision: current.contentRevision,
            state: "source-newer" as const, changedFields: [] }
        : null);
      return { placementId: step.placementId, parentPlacementId: step.parentPlacementId, objectId: step.pin.objectId,
        name: current.name, pin: step.pin, currentContentRevision: current.contentRevision, controlRevision: current.controlRevision,
        status: current.status,
        statusRaw: current.statusRaw, statusCode: current.statusCode, semantic: current.semantic, statusLabel: current.statusLabel,
        availableStatuses: current.availableStatuses, categories: current.categories ?? step.content.categories ?? null,
        legacyBodyBytes: current.legacyBodyBytes, progressUpdatedAt: current.progressUpdatedAt, progress: current.progress,
        blockedReason: current.blockedReason ?? null, blockedSince: current.blockedSince ?? null,
        archived: current.archived, deleted: current.deleted,
        contentAdoption,
        pinBehind: contentAdoption ? contentAdoption.state === "source-newer" : step.pin.contentRevision !== current.contentRevision,
        missingState: false, dependsOn: dependsOn.get(step.placementId) ?? [], actions: step.actions,
        ...(hintOverride ? { fieldHintsOverride: hintOverride } : {}) };
    });
    const rootPresentation = presentStatus(root.status, root.defaults);
    const warnings: string[] = [];
    if (stepViews.some(step => step.missingState)) warnings.push("部分步骤状态当前不可读或未进入进度读取范围；未看到不等于不存在。");
    const result: ShowResult = {
      schemaVersion: "xinzhi-xiezuo-show-v1",
      taskId,
      name: root.name,
      guideVersion: first.guideVersion,
      capturedAt: first.capture.capturedAt,
      stateCapturedAt: state.capturedAt,
      workflow: { revision: first.revision, version: first.version, role: first.role, independentTask: first.independentTask,
        rootContentRevision: first.root.contentRevision },
      root: { objectId: root.id, name: root.name, contentRevision: root.contentRevision, controlRevision: root.controlRevision,
        status: root.status, ...rootPresentation, progress: root.progress, progressUpdatedAt: root.progressUpdatedAt,
        archived: root.archived, deleted: root.deleted, actions: root.actions },
      ...(first.fieldHints ? { fieldHints: first.fieldHints } : {}),
      links, dependencies, steps: stepViews, warnings,
    };
    return result;
    } catch (error) {
      if (error instanceof XinzhiXiezuoError && error.code === "BASELINE_RESET_REQUIRED") continue;
      throw error;
    }
    }
    throw new XinzhiXiezuoError("WORKFLOW_CHANGED_DURING_READ", "读取期间任务结构连续变化；请稍后重试 show。");
  }

  async stepShow(stepId: string, options: { category?: ContentCategory; revision?: string; start?: number; length?: number } = {}): Promise<StepReadResult> {
    this.org();
    const object = await this.getObject(stepId);
    const status = presentStatus(object.status, object.defaults);
    const result: StepReadResult = {
      schemaVersion: "xinzhi-xiezuo-step-show-v1",
      objectId: object.id, name: object.name, contentRevision: object.contentRevision, controlRevision: object.controlRevision,
      status: status.statusCode, ...status, progress: object.progress, progressUpdatedAt: object.progressUpdatedAt,
      archived: object.archived, deleted: object.deleted, actions: object.actions,
    };
    if (!options.category) return result;
    if (!categories.includes(options.category)) throw new XinzhiXiezuoError("CATEGORY_INVALID", "正文分类必须是 input、process 或 output。");
    const revision = options.revision ?? object.contentRevision;
    const length = options.length;
    let start = options.start ?? 0;
    let body = "";
    let last: CollaborationSourceRangeView | undefined;
    let missing = false;
    try {
      do {
        const page = await this.getSource(stepId, { revision, category: options.category, start,
          ...(length !== undefined ? { length } : { length: defaultRangeBytes }) });
        last = page;
        body += page.body;
        if (page.range.nextStart === null) break;
        start = page.range.nextStart;
      } while (length === undefined);
    } catch (error) {
      if (error instanceof XinzhiXiezuoError && error.code === "SOURCE_CATEGORY_NOT_PROVIDED") missing = true;
      else throw error;
    }
    if (!last) {
      result.category = options.category;
      result.label = null;
      result.requestRevision = revision;
      result.body = "";
      result.provided = false;
      result.range = { start: options.start ?? 0, end: options.start ?? 0, totalBytes: 0, nextStart: null, complete: true };
      if (!missing) result.provided = false;
      return result;
    }
    result.category = options.category;
    result.label = last.label ?? null;
    result.requestRevision = revision;
    result.body = body;
    result.provided = true;
    result.range = { ...last.range, start: options.start ?? 0, end: last.range.end };
    if (length !== undefined) result.range = last.range;
    return result;
  }

  private summarizeReadback(object: CollaborationObjectView): Record<string, unknown> {
    return { objectId: object.id, name: object.name, contentRevision: object.contentRevision,
      controlRevision: object.controlRevision, status: object.status, progress: object.progress,
      progressUpdatedAt: object.progressUpdatedAt, blockedReason: object.blockedReason ?? null,
      blockedSince: object.blockedSince ?? null, archived: object.archived, deleted: object.deleted };
  }

  private async progressCommand(stepId: string, text: string, status: string | undefined, blockedReason?: string): Promise<StepWriteResult> {
    await this.ensureWritableSchema();
    const object = await this.getObject(stepId);
    const selected = status === undefined ? undefined : resolveAvailableStatus(object.defaults, status);
    const input = { ...(selected === undefined ? {} : { status: selected.code }), text,
      ...(blockedReason === undefined ? {} : { blockedReason }) };
    const identity = newOperationIdentity();
    const result = await this.sendOperationCommand({ schemaVersion: "collaboration-command-v1", ...identity, kind: "progress",
      target: stepId, expected: { control: object.controlRevision }, input }, identity.operationId);
    const readback = await this.getObject(stepId);
    return { operationId: identity.operationId, result, ...(selected ? { selectedStatus: selected } : {}),
      readback: this.summarizeReadback(readback), warnings: [] };
  }

  private async semanticProgress(stepId: string, textInput: string | { text: string }, semantic: string): Promise<StepWriteResult> {
    const text = requireText(typeof textInput === "string" ? textInput : textInput?.text);
    await this.ensureWritableSchema();
    const object = await this.getObject(stepId);
    const selected = resolveAvailableStatus(object.defaults, semantic);
    const identity = newOperationIdentity();
    const result = await this.sendOperationCommand({ schemaVersion: "collaboration-command-v1", ...identity, kind: "progress",
      target: stepId, expected: { control: object.controlRevision }, input: { status: selected.code, text } }, identity.operationId);
    const readback = await this.getObject(stepId);
    return { operationId: identity.operationId, result, selectedStatus: selected,
      readback: this.summarizeReadback(readback), warnings: [] };
  }

  async stepStart(stepId: string, text: string | { text: string }): Promise<StepWriteResult> {
    return this.semanticProgress(stepId, text, "running");
  }

  async stepComplete(stepId: string, text: string | { text: string }): Promise<StepWriteResult> {
    const actualText = requireText(typeof text === "string" ? text : text?.text);
    await this.ensureWritableSchema();
    const object = await this.getObject(stepId);
    const missing: string[] = [];
    for (const category of categories) {
      try {
        const probe = await this.getSource(stepId, { revision: object.contentRevision, category, start: 0, length: 4 });
        if (probe.range.totalBytes === 0) missing.push(category);
      }
      catch (error) { if (error instanceof XinzhiXiezuoError && error.code === "SOURCE_CATEGORY_NOT_PROVIDED") missing.push(category); else throw error; }
    }
    const selected = resolveAvailableStatus(object.defaults, "completed");
    const identity = newOperationIdentity();
    const result = await this.sendOperationCommand({ schemaVersion: "collaboration-command-v1", ...identity, kind: "progress",
      target: stepId, expected: { control: object.controlRevision }, input: { status: selected.code, text: actualText } }, identity.operationId);
    const readback = await this.getObject(stepId);
    const warnings = missing.length ? [`正文尚未提供：${missing.join("、")}；已按指令继续完成。`] : [];
    return { operationId: identity.operationId, result, selectedStatus: selected,
      readback: this.summarizeReadback(readback), warnings };
  }

  async stepSkip(stepId: string, text: string | { text: string }): Promise<StepWriteResult> {
    return this.semanticProgress(stepId, text, "cancelled");
  }

  async stepProgress(stepId: string, input: { text: string; status?: string; blockedReason?: string } | string): Promise<StepWriteResult> {
    const value = typeof input === "string" ? { text: input } : input ?? { text: "" };
    const text = requireText(value.text);
    return this.progressCommand(stepId, text, value.status, value.blockedReason);
  }

  async stepStatus(stepId: string, input: { status: string; text: string; blockedReason?: string }): Promise<StepWriteResult> {
    const text = requireText(input?.text);
    if (!input?.status) throw new XinzhiXiezuoError("STATUS_REQUIRED", "缺少 --status；可传当前可用状态码或状态语义（如 running/completed/cancelled）。");
    return this.progressCommand(stepId, text, input.status, input.blockedReason);
  }

  private async categoryPayload(stepId: string, object: CollaborationObjectView, provided: readonly ContentCategory[],
    input: Partial<Record<ContentCategory, string>>): Promise<Record<string, { label: string; source: string }>> {
    const payload: Record<string, { label: string; source: string }> = {};
    for (const category of provided) {
      let label = defaultCategoryLabels[category];
      try {
        const page = await this.getSource(stepId, { revision: object.contentRevision, category, start: 0, length: 4 });
        if (page.label) label = page.label;
      } catch (error) {
        if (!(error instanceof XinzhiXiezuoError && error.code === "SOURCE_CATEGORY_NOT_PROVIDED")) throw error;
      }
      payload[category] = { label, source: input[category] as string };
    }
    return payload;
  }

  private async locateStepPlacement(stepId: string, object: CollaborationObjectView, taskId?: string): Promise<
    { taskId: string; workflow: WorkflowView; placement: WorkflowStepView } | null> {
    let targetTask = taskId?.trim() || undefined;
    if (!targetTask) {
      let ownerId = object.ownerObjectId;
      const seen = new Set<string>();
      while (ownerId && !seen.has(ownerId)) {
        seen.add(ownerId);
        const owner = await this.getObject(ownerId);
        if (owner.ownerObjectId === null) { targetTask = owner.id; break; }
        ownerId = owner.ownerObjectId;
      }
    }
    if (!targetTask) return null;
    try {
      const workflow = await this.getWorkflow(targetTask, { limit: 200 });
      const placement = workflow.steps.find(step => step.pin.objectId === stepId);
      return placement ? { taskId: targetTask, workflow, placement } : null;
    } catch { return null; }
  }

  async stepContent(stepId: string, input: Partial<Record<ContentCategory, string>>,
    options: { syncPin?: boolean; taskId?: string } = {}): Promise<StepContentResult> {
    const provided = categories.filter(category => typeof input[category] === "string");
    if (!provided.length) throw new XinzhiXiezuoError("CONTENT_REQUIRED", "至少需要提供 input、process 或 output 中的一类正文。");
    await this.ensureWritableSchema();
    const object = await this.getObject(stepId);
    const categoriesPayload = await this.categoryPayload(stepId, object, provided, input);

    if (options.syncPin) {
      const located = await this.locateStepPlacement(stepId, object, options.taskId);
      if (!located) throw new XinzhiXiezuoError("WORKFLOW_PLACEMENT_NOT_FOUND",
        "找不到该步骤所属的任务流程位置；请传入所属任务 objectId（--task）。");
      let mutation = await this.patchWorkflow(located.taskId, { updateSteps: [{
        placementId: located.placement.placementId, categories: categoriesPayload, expectedContentRevision: object.contentRevision,
      }] });
      let readback = await this.getObject(stepId);
      let placement = mutation.workflow.steps.find(step => step.placementId === located.placement.placementId);
      // Editing content to the revision the source already has is a NO_CHANGE
      // patch. --sync-pin still explicitly adopts that current revision; the
      // same CAS path also covers a race where only the pin remained behind.
      if (placement && placement.pin.contentRevision !== readback.contentRevision) {
        mutation = await this.adoptWorkflowContent(located.taskId, [{
          placementId: located.placement.placementId, contentRevision: readback.contentRevision,
        }], { expectedWorkflowRevision: mutation.workflow.revision });
        readback = await this.getObject(stepId);
        placement = mutation.workflow.steps.find(step => step.placementId === located.placement.placementId);
      }
      const pinBehind = placement ? placement.pin.contentRevision !== readback.contentRevision : null;
      const warnings: string[] = [];
      if (pinBehind && placement) warnings.push(`来源有新修订，当前流程未采用（placement ${placement.placementId}）。请显式运行 xiezuo workflow adopt-content 预览并采纳。`);
      return { operationId: mutation.operationId, result: mutation.result, readback: this.summarizeReadback(readback),
        contentRevision: readback.contentRevision, pinBehind,
        pin: placement ? { taskId: located.taskId, placementId: placement.placementId, contentRevision: placement.pin.contentRevision } : null,
        warnings };
    }

    const identity = newOperationIdentity();
    const result = await this.sendOperationCommand({ schemaVersion: "collaboration-command-v1", ...identity, kind: "workflow",
      target: stepId, expected: { content: object.contentRevision },
      input: { action: "content", categories: categoriesPayload } }, identity.operationId);
    const readback = await this.getObject(stepId);
    let pinBehind: boolean | null = null;
    let pin: { taskId: string; placementId: string; contentRevision: string } | null = null;
    const warnings: string[] = [];
    try {
      const located = await this.locateStepPlacement(stepId, object, options.taskId);
      if (located) {
        const { placement, taskId } = located;
        pinBehind = placement.pin.contentRevision !== readback.contentRevision;
        pin = { taskId, placementId: placement.placementId, contentRevision: placement.pin.contentRevision };
        if (pinBehind) warnings.push(`来源有新修订，当前流程未采用（placement ${placement.placementId}）。请显式运行 xiezuo workflow adopt-content 预览并采纳。`);
      }
    } catch { /* pin is advisory; read-back facts below remain authoritative */ }
    return { operationId: identity.operationId, result, readback: this.summarizeReadback(readback),
      contentRevision: readback.contentRevision, pinBehind, pin, warnings };
  }

  /** Reuse workflow/publish-draft with one generated operation identity and read back the new pins. */
  async createWorkflow(draft: Record<string, unknown>, note = ""): Promise<WorkflowMutationResult> {
    await this.ensureWritableSchema();
    const identity = newOperationIdentity();
    const result = await this.sendOperationCommand({ schemaVersion: "collaboration-command-v1", ...identity, kind: "workflow",
      input: { action: "publish-draft", draft, note } }, identity.operationId);
    if (!result.objectId || !result.workflow?.revision) throw new XinzhiXiezuoError("INVALID_RESPONSE", "publish-draft 回执缺少 objectId 或 workflow revision。");
    const workflow = await this.getWorkflow(result.objectId, { revision: result.workflow.revision, limit: 200 });
    return { operationId: identity.operationId, result, workflow };
  }

  /** Build the exact workflow/patch command with freshly read expected revisions (no write). */
  async prepareWorkflowPatch(taskId: string, patch: Record<string, unknown>): Promise<{
    input: Record<string, unknown>; expected: { control: string }; workflow: WorkflowView;
  }> {
    if (!taskId?.trim()) throw new XinzhiXiezuoError("ARGUMENT_ERROR", "workflow patch 需要任务 objectId。");
    await this.ensureWritableSchema();
    const workflow = await this.getWorkflow(taskId, { limit: 200 });
    const root = await this.getObject(taskId);
    const updates = Array.isArray(patch.updateSteps) ? patch.updateSteps as Record<string, unknown>[] : [];
    const needsContent = updates.filter(update => update.name !== undefined || update.summary !== undefined
      || update.body !== undefined || update.categories !== undefined);
    const filledUpdates = updates.map(update => ({ ...update }));
    if (needsContent.some(update => !update.expectedContentRevision)) {
      const states = await this.getWorkflowProgress(taskId, workflow.revision);
      const byObject = new Map(states.steps.map(state => [state.objectId, state]));
      for (const update of filledUpdates) {
        const contentFields = update.name !== undefined || update.summary !== undefined || update.body !== undefined || update.categories !== undefined;
        if (!contentFields || update.expectedContentRevision !== undefined) continue;
        const placement = workflow.steps.find(step => step.placementId === update.placementId);
        const state = placement ? byObject.get(placement.pin.objectId) : undefined;
        if (!state) throw new XinzhiXiezuoError("EXPECTED_CONTENT_REQUIRED",
          `无法为 ${String(update.placementId)} 读取当前 contentRevision；请在 --file 中提供 expectedContentRevision。`);
        update.expectedContentRevision = state.contentRevision;
      }
    }
    const { taskId: _taskId, target: _target, expectedWorkflowRevision: _expectedWorkflowRevision,
      expected: _expected, action: _action, ...body } = patch;
    if (filledUpdates.length) body.updateSteps = filledUpdates;
    const input = { action: "patch", ...body, expectedWorkflowRevision: workflow.revision };
    return { input, expected: { control: root.controlRevision }, workflow };
  }

  /** Accept caller's semantic patch body (without target/expected); fill fresh workflow/root/content expected revisions. */
  async patchWorkflow(taskId: string, patch: Record<string, unknown>): Promise<WorkflowMutationResult> {
    if (!taskId?.trim()) throw new XinzhiXiezuoError("ARGUMENT_ERROR", "workflow patch 需要任务 objectId。");
    const prepared = await this.prepareWorkflowPatch(taskId, patch);
    const identity = newOperationIdentity();
    const result = await this.sendOperationCommand({ schemaVersion: "collaboration-command-v1", ...identity, kind: "workflow",
      target: taskId, expected: prepared.expected, input: prepared.input }, identity.operationId);
    const revision = result.workflow?.revision;
    if (!revision) {
      if (result.outcome === "NO_CHANGE") {
        // A no-op patch has no new revision. Return the current head so callers
        // such as `step content --sync-pin` can inspect the real pin state.
        const workflow = await this.getWorkflow(taskId, { limit: 200 });
        return { operationId: identity.operationId, result, workflow };
      }
      throw new XinzhiXiezuoError("INVALID_RESPONSE", "workflow/patch 回执缺少新 workflow revision。");
    }
    const view = await this.getWorkflow(taskId, { revision, limit: 200 });
    return { operationId: identity.operationId, result, workflow: view };
  }

  /** Read-only preview data for explicit current-content adoption. */
  async planWorkflowContentAdoption(taskId: string, options: {
    placementIds?: string[]; all?: boolean; expectedWorkflowRevision?: string;
  } = {}): Promise<WorkflowContentAdoptionPlan> {
    if (!taskId?.trim()) throw new XinzhiXiezuoError("ARGUMENT_ERROR", "workflow adopt-content 需要任务 objectId。");
    const requestedPlacementIds = options.placementIds ? [...new Set(options.placementIds)] : undefined;
    if (options.all && requestedPlacementIds?.length) {
      throw new XinzhiXiezuoError("ARGUMENT_ERROR", "--all 与 --placements 不能同时使用。");
    }
    if (!options.all && !requestedPlacementIds?.length) {
      throw new XinzhiXiezuoError("ARGUMENT_ERROR", "请指定 --placements <placementId,...> 或 --all。");
    }
    await this.ensureWritableSchema();
    let workflow: WorkflowView | undefined;
    let state: WorkflowStepStatesView | undefined;
    for (let attempt = 0; attempt < 3; attempt++) {
      workflow = await this.getWorkflow(taskId, { ...(options.expectedWorkflowRevision ? { revision: options.expectedWorkflowRevision } : {}), limit: 200 });
      const loadedWorkflow = workflow;
      const steps: WorkflowStepView[] = [...workflow.steps];
      let page = workflow;
      while (page.nextCursor && page.hasMoreVisible) {
        page = await this.getWorkflow(taskId, { revision: workflow.revision, cursor: page.nextCursor, limit: 200 });
        steps.push(...page.steps);
      }
      state = await this.getWorkflowProgress(taskId, workflow.revision);
      const headMoved = Boolean(state.headRevision && state.headRevision !== workflow.revision);
      if (headMoved && options.expectedWorkflowRevision) {
        throw new XinzhiXiezuoError("WORKFLOW_CONFLICT", "expectedWorkflowRevision 已不是当前 workflow 头；请重新读取后再采纳。", { status: 409 });
      }
      if (headMoved) continue;
      if (!Array.isArray(state.contentAdoptions)) {
        throw new XinzhiXiezuoError("INVALID_RESPONSE", "当前服务端没有返回正文采用状态（contentAdoptions）；请先升级服务端或使用 xiezuo show 核对。");
      }
      if (state.contentAdoptions.some(adoption => typeof adoption.workflowObjectId !== "string" || !adoption.workflowObjectId
        || typeof adoption.workflowRevision !== "string" || !adoption.workflowRevision)) {
        throw new XinzhiXiezuoError("INVALID_RESPONSE", "contentAdoptions 缺少 workflowObjectId/workflowRevision，无法区分嵌套流程的 placement；请先升级服务端。");
      }
      const rootAdoptions = state.contentAdoptions.filter(adoption =>
        adoption.workflowObjectId === loadedWorkflow.objectId && adoption.workflowRevision === loadedWorkflow.revision);
      const order = new Map(steps.map((step, index) => [step.placementId, index]));
      const names = new Map(steps.map(step => [step.placementId, step.content.currentName ?? step.content.name]));
      const choices = options.all
        ? rootAdoptions.filter(adoption => adoption.state === "source-newer")
        : (requestedPlacementIds ?? []).map(id => rootAdoptions.find(adoption => adoption.placementId === id)
            ?? (() => { throw new XinzhiXiezuoError("WORKFLOW_STEP_NOT_FOUND", `找不到流程步骤 ${id}。`); })());
      const selected = choices.map(adoption => ({ ...adoption, name: names.get(adoption.placementId) ?? null }))
        .sort((left, right) => (order.get(left.placementId) ?? Number.MAX_SAFE_INTEGER) - (order.get(right.placementId) ?? Number.MAX_SAFE_INTEGER));
      const root = await this.getObject(taskId);
      return { taskId, expectedWorkflowRevision: loadedWorkflow.revision, headRevision: state.headRevision ?? null,
        expected: { control: root.controlRevision }, selected, contentAdoptions: rootAdoptions };
    }
    throw new XinzhiXiezuoError("WORKFLOW_CONFLICT", "读取期间流程结构连续变化；请稍后重新执行 xiezuo show。", { status: 409 });
  }

  /** Explicitly move selected placement pins to their current source content. */
  async adoptWorkflowContent(taskId: string, targets: WorkflowContentAdoptionTarget[], options: {
    expectedWorkflowRevision?: string; note?: string;
  } = {}): Promise<WorkflowMutationResult> {
    if (!taskId?.trim()) throw new XinzhiXiezuoError("ARGUMENT_ERROR", "workflow adopt-content 需要任务 objectId。");
    if (!targets.length) throw new XinzhiXiezuoError("ARGUMENT_ERROR", "没有要采纳的 placement。");
    await this.ensureWritableSchema();
    const expectedWorkflowRevision = options.expectedWorkflowRevision
      ?? (await this.getWorkflow(taskId, { limit: 200 })).revision;
    const root = await this.getObject(taskId);
    const identity = newOperationIdentity();
    const result = await this.sendOperationCommand({
      schemaVersion: "collaboration-command-v1", ...identity, kind: "workflow",
      target: taskId, expected: { control: root.controlRevision },
      input: { action: "adopt-content", expectedWorkflowRevision,
        placements: targets.map(target => ({ placementId: target.placementId, contentRevision: target.contentRevision })),
        ...(options.note ? { note: options.note } : {}) },
    }, identity.operationId);
    let revision = result.workflow?.revision;
    if (!revision) {
      if (result.outcome !== "NO_CHANGE") throw new XinzhiXiezuoError("INVALID_RESPONSE", "workflow/adopt-content 回执缺少新 workflow revision。");
      const current = await this.getWorkflow(taskId, { limit: 200 });
      return { operationId: identity.operationId, result, workflow: current };
    }
    const view = await this.getWorkflow(taskId, { revision, limit: 200 });
    return { operationId: identity.operationId, result, workflow: view };
  }

  /** Send one standard workflow command with explicit target/input and return its receipt (no readback). */
  async workflowOperation(target: string, input: Record<string, unknown>, expected: { control: string }):
    Promise<{ operationId: string; result: CollaborationResult }> {
    if (!target?.trim()) throw new XinzhiXiezuoError("ARGUMENT_ERROR", "workflow 命令需要任务 objectId。");
    await this.ensureWritableSchema();
    const identity = newOperationIdentity();
    const result = await this.sendOperationCommand({ schemaVersion: "collaboration-command-v1", ...identity, kind: "workflow",
      target, expected, input }, identity.operationId);
    return { operationId: identity.operationId, result };
  }

  /** Low-level namespace matching the documented high-level lifecycle names. */
  readonly step = {
    show: (stepId: string, options: Parameters<XiezuoClient["stepShow"]>[1]) => this.stepShow(stepId, options),
    start: (stepId: string, text: string | { text: string }) => this.stepStart(stepId, text),
    progress: (stepId: string, input: { text: string; status?: string } | string) => this.stepProgress(stepId, input),
    updateContent: (stepId: string, input: Partial<Record<ContentCategory, string>>,
      options: { syncPin?: boolean; taskId?: string } = {}) => this.stepContent(stepId, input, options),
    content: (stepId: string, input: Partial<Record<ContentCategory, string>>,
      options: { syncPin?: boolean; taskId?: string } = {}) => this.stepContent(stepId, input, options),
    complete: (stepId: string, text: string | { text: string }) => this.stepComplete(stepId, text),
    skip: (stepId: string, text: string | { text: string }) => this.stepSkip(stepId, text),
    status: (stepId: string, input: { status: string; text: string }) => this.stepStatus(stepId, input),
  };

  readonly workflow = {
    create: (draft: Record<string, unknown>, note = "") => this.createWorkflow(draft, note),
    patch: (taskId: string, patch: Record<string, unknown>) => this.patchWorkflow(taskId, patch),
    operation: (target: string, input: Record<string, unknown>, expected: { control: string }) => this.workflowOperation(target, input, expected),
  };
}
