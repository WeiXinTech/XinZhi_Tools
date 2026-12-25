/** Wire-level views consumed by the SDK. Shapes follow the server's generated /schema catalog. */

export type ContentCategory = "input" | "process" | "output";
export type CollaborationStatusSemantic = "done" | "running" | "blocked" | "awaiting_confirmation"
  | "waiting_external" | "queued" | "closed" | "cancelled" | "skipped" | "superseded" | "unknown" | "custom";

export interface FieldHintValues {
  input: string;
  process: string;
  output: string;
}

export interface WorkflowFieldHintsView {
  task: FieldHintValues;
  taskOverride?: Partial<FieldHintValues>;
  step: FieldHintValues;
  stepOverrides: Record<string, Partial<FieldHintValues>>;
}

export interface WritebackGuideView {
  version: string;
  summary: string;
  content: string;
  fieldHints: { task: FieldHintValues; step: FieldHintValues };
  lifecycleHints: { start: string; update: string; complete: string };
}

export interface CollaborationLocalToolsReleaseView {
  product?: "cli" | "skill";
  latest: string;
  minimumCompatible?: string | null;
  files: { name: string; url: string; sha256?: string | null; size?: number | null; integrity?: string | null }[];
  [key: string]: unknown;
}

export interface CollaborationLocalToolsView {
  schemaVersion: string;
  source: string;
  releases: Record<string, CollaborationLocalToolsReleaseView>;
  [key: string]: unknown;
}

export interface CollaborationCapabilities {
  schemaVersion: string;
  commandSchemaVersion: string;
  schemaUrl: string;
  schemaDigest: string;
  writebackGuide: WritebackGuideView;
  actions: string[];
  limits: { defaultPage: number; maxPage: number; maxBodyBytes: number; defaultBodyRangeBytes: number; cursorLifetimeSeconds: number };
  workflowRecords?: Record<string, unknown>;
  userAuthorization?: { versions: number[] };
  /** Independently versioned CLI/Skill release metadata (latest, minimum compatible, files + hashes). */
  localTools?: CollaborationLocalToolsView;
  [key: string]: unknown;
}

export interface CategoryMetadata {
  id: ContentCategory;
  label: string;
  provided: boolean;
  bodyBytes: number;
  hint?: string;
}

export interface ContentMetadata {
  objectId: string;
  contentRevision: string;
  name: string;
  summary?: string | null;
  categories: CategoryMetadata[] | null;
  legacyBodyBytes: number;
  fieldHints?: FieldHintValues;
  currentName?: string;
}

export interface ObjectPin {
  objectId: string;
  contentRevision: string;
  workflowRevision: string | null;
}

export interface WorkflowStepView {
  placementId: string;
  parentPlacementId: string | null;
  pin: ObjectPin;
  content: ContentMetadata;
  actions: string[];
  plan?: Record<string, unknown>;
  fieldHints?: FieldHintValues;
}

export interface WorkflowLinkView {
  id: string;
  fromPlacementId: string;
  toPlacementId: string;
  kind: "DEPENDENCY" | "RETURN" | "REFERENCE";
  label: string;
}

export interface WorkflowView {
  schemaVersion: "collaboration-workflow-read-v1" | "collaboration-workflow-read-v2";
  objectId: string;
  revision: string;
  guideVersion: string;
  fieldHints: WorkflowFieldHintsView;
  version: number;
  role: "TASK" | "TEMPLATE";
  independentTask: boolean;
  root: ContentMetadata;
  rules: Record<string, unknown>;
  adoption: Record<string, unknown> | null;
  rootPlan?: Record<string, unknown>;
  routing?: Record<string, unknown>;
  templatePublication?: Record<string, unknown>;
  steps: WorkflowStepView[];
  links: WorkflowLinkView[];
  nextCursor: string | null;
  hasMoreVisible: boolean;
  capture: { id: string; capturedAt: string; cutoff: string; usageCutoff: string | null };
  coverage: Record<string, unknown>;
}

export interface AvailableStatusView {
  code: string;
  statusCode: string | null;
  semantic: CollaborationStatusSemantic;
  label: string | null;
}

export interface WorkflowStepStateView {
  objectId: string;
  name: string;
  status: string | null;
  statusRaw: string | null;
  statusCode: string | null;
  semantic: CollaborationStatusSemantic;
  statusLabel: string | null;
  availableStatuses: AvailableStatusView[];
  controlRevision: string;
  contentRevision: string;
  categories: CategoryMetadata[] | null;
  legacyBodyBytes: number;
  progressUpdatedAt: string | null;
  progress: string;
  blockedReason?: string | null;
  blockedSince?: string | null;
  archived: boolean;
  deleted: boolean;
}

export interface WorkflowStepStatesView {
  schemaVersion: "collaboration-workflow-progress-v2";
  objectId: string;
  revision: string;
  /** Current workflow head at capture; lets show restart on a structural change. */
  headRevision?: string | null;
  capturedAt: string;
  steps: WorkflowStepStateView[];
  /** Placement-level source content adoption state (newer servers). */
  contentAdoptions?: WorkflowContentAdoptionView[];
}

export type WorkflowContentAdoptionField = "name" | "summary" | "body" | ContentCategory;

export interface WorkflowContentAdoptionView {
  workflowObjectId: string;
  workflowRevision: string;
  placementId: string;
  objectId: string;
  adoptedContentRevision: string;
  currentContentRevision: string;
  state: "adopted" | "source-newer";
  changedFields: WorkflowContentAdoptionField[];
}

export interface CollaborationObjectView {
  id: string;
  organizationId: string;
  ownerUserId: string;
  ownerObjectId: string | null;
  format: string;
  name: string;
  summary?: string | null;
  contentRevision: string;
  controlRevision: string;
  baseline: string;
  frozen: boolean;
  archived: boolean;
  deleted: boolean;
  status: string | null;
  defaults?: {
    statuses: string[];
    timezone: string;
    multiParent: boolean;
    statusSemantics?: Record<string, string>;
    statusNames?: Record<string, string>;
  };
  progress: string;
  bodyUpdatedAt: string;
  progressUpdatedAt: string | null;
  actions: string[];
  body?: string;
  bodyBytes?: number;
  [key: string]: unknown;
}

export interface CollaborationSourceRangeView {
  schemaVersion: "collaboration-source-range-v1";
  objectId: string;
  revision: string;
  body: string;
  category?: ContentCategory;
  label?: string;
  range: { start: number; end: number; totalBytes: number; nextStart: number | null; complete: boolean };
}

export interface CollaborationResult {
  schemaVersion: "collaboration-result-v1";
  operationId: string;
  outcome: "APPLIED" | "NO_CHANGE" | "CANDIDATE" | "PENDING" | "REJECTED" | string;
  code: string;
  objectId?: string;
  contentRevision?: string;
  controlRevision?: string;
  baseline?: string;
  reference?: string;
  workflow?: { revision: string; version: number; role: "TASK" | "TEMPLATE"; templateAdoptionRevision: string | null };
  draftPublication?: { rootContentRevision: string; placements: { placementId: string; objectId: string; contentRevision: string }[] };
  createdSteps?: { placementId: string; objectId: string; contentRevision: string }[];
  createdObjects?: { sourceObjectId: string; objectId: string; contentRevision: string }[];
  taskBriefReview?: { taskObjectIds: string[] };
  warnings?: { code: string; objectId?: string; placementId?: string; message: string }[];
  adoptionPreview?: {
    structureMode: "KEEP" | "APPLY"; wouldCreateSteps?: number;
    warnings?: { code: string; objectId?: string; placementId?: string; message: string }[];
    previewToken: string; previewDigest: string; [key: string]: unknown;
  };
  ownershipRepairPreview?: {
    schemaVersion: string; expectedWorkflowRevision: string; workflowVersionAfter: number;
    placements: { placementId: string; oldObjectId: string; ownerObjectId: string; [key: string]: unknown }[];
    previewToken: string; previewDigest: string; [key: string]: unknown;
  };
  ownershipRepair?: {
    schemaVersion: string; workflowRevisionAfter: string;
    placements: { placementId: string; oldObjectId: string; newObjectId: string; ownerObjectId: string; [key: string]: unknown }[];
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface CollaborationOrganizationView {
  id: string;
  name: string;
  status?: string;
}

export interface CollaborationOrganizationsView {
  schemaVersion: string;
  items: CollaborationOrganizationView[];
  [key: string]: unknown;
}
