import { XinzhiXiezuoError } from "./errors.js";

/**
 * A small, dependency-free JSON Schema (draft 2020-12) subset used by
 * `xinzhi-cli api describe` and `xinzhi-cli api call --dry-run`.
 *
 * The server's Zod parsers stay authoritative. This module only makes the
 * published `/schema` useful as a local preflight and never claims to replace
 * server validation. Unsupported assertion keywords are listed by
 * `collectUnsupportedInputSchemaKeywords` so tests can catch schema drift.
 */

export type JsonSchemaObject = { [key: string]: unknown };
export type JsonSchema = boolean | JsonSchemaObject;
export type InputSchemaTransport = "query" | "body" | "none";
export type InputSchemaStatus = "INCLUDED" | "NOT_AVAILABLE";

export interface InputSchemaIssue {
  /** JSON Pointer relative to the validated query map / request body. */
  path: string;
  keyword: string;
  message: string;
}

export interface OperationInputSchemaDescription {
  inputSchemaStatus: InputSchemaStatus;
  inputSchema: JsonSchema | null;
  inputSchemaNote: string;
}

export interface DryRunSchemaValidation {
  schemaValidated: boolean;
  schemaValidation: {
    status: "VALIDATED" | "NOT_AVAILABLE";
    inputSchemaRef: string | null;
    transport: InputSchemaTransport;
    reason: string | null;
    message: string;
  };
}

export interface DryRunRequestSurface {
  query?: Record<string, string>;
  body?: unknown;
}

export interface SchemaOperationShape {
  operationId: string;
  inputSchemaRef: string | null;
  inputTransport: InputSchemaTransport;
}

export const INPUT_SCHEMA_STATUS_NOT_AVAILABLE_NOTE =
  "该操作没有登记 inputSchemaRef：目录不提供逐操作的输入 JSON Schema（未伪造）。请以 inputGuide、example 与服务器当前校验为准。";
export const INPUT_SCHEMA_STATUS_INCLUDED_NOTE =
  "inputSchema 由当前 /schema 的 inputSchemaRef 解析，并内嵌其引用的 $defs 与 $schema，可独立用于本地校验；服务器当前校验仍是最终权威。";
export const DRY_RUN_SCHEMA_NOT_AVAILABLE_NOTE =
  "该操作没有登记 inputSchemaRef：未做本地 JSON Schema 校验，dry-run 仅回显请求；服务器校验仍是权威。";

const MAX_SCHEMA_DEPTH = 128;

/** Assertion keywords evaluated by validateInputSchema. */
export const INPUT_SCHEMA_SUPPORTED_KEYWORDS: ReadonlySet<string> = new Set([
  "$ref", "type", "enum", "const", "anyOf", "oneOf", "allOf", "not",
  "properties", "patternProperties", "additionalProperties", "required", "propertyNames",
  "minProperties", "maxProperties",
  "items", "prefixItems", "minItems", "maxItems", "uniqueItems",
  "minLength", "maxLength", "pattern",
  "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf",
]);

/** Schema-carrying keywords whose children are visited when scanning/collecting. */
const SCHEMA_MAP_KEYWORDS = ["properties", "patternProperties", "$defs", "definitions", "dependentSchemas"] as const;
const SCHEMA_ARRAY_KEYWORDS = ["anyOf", "oneOf", "allOf", "prefixItems"] as const;
const SCHEMA_SINGLE_KEYWORDS = ["additionalProperties", "propertyNames", "not", "contains", "if", "then", "else"] as const;

/** Non-assertion keywords (annotations or structural metadata) ignored by validation. */
export const INPUT_SCHEMA_ANNOTATION_KEYWORDS: ReadonlySet<string> = new Set([
  "$schema", "$id", "$anchor", "$dynamicAnchor", "$comment", "$defs", "definitions",
  "title", "description", "default", "examples", "deprecated", "readOnly", "writeOnly",
  "format", "contentEncoding", "contentMediaType",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function escapePointerSegment(segment: string): string {
  return segment.replace(/~/gu, "~0").replace(/\//gu, "~1");
}

function joinPointer(base: string, key: string): string {
  return `${base}/${escapePointerSegment(key)}`;
}

function decodePointerSegment(segment: string): string {
  return segment.replace(/~1/gu, "/").replace(/~0/gu, "~");
}

/** Resolve an RFC 6901 JSON Pointer inside a document. Throws a stable CLI error. */
export function resolveJsonPointer(document: unknown, pointer: string): unknown {
  if (pointer === "") return document;
  if (!pointer.startsWith("/")) {
    throw new XinzhiXiezuoError("INPUT_SCHEMA_REF_INVALID", `JSON Pointer 必须以 / 开头：${pointer}`);
  }
  let current: unknown = document;
  for (const rawSegment of pointer.slice(1).split("/")) {
    const key = decodePointerSegment(rawSegment);
    if (Array.isArray(current)) {
      if (!/^(?:0|[1-9][0-9]*)$/u.test(key) || Number(key) >= current.length) {
        throw new XinzhiXiezuoError("INPUT_SCHEMA_REF_UNRESOLVED", `JSON Pointer 无法解析：${pointer}`);
      }
      current = current[Number(key)];
    } else if (isRecord(current) && Object.prototype.hasOwnProperty.call(current, key)) {
      current = current[key];
    } else {
      throw new XinzhiXiezuoError("INPUT_SCHEMA_REF_UNRESOLVED", `JSON Pointer 无法解析：${pointer}`);
    }
  }
  return current;
}

function decodeUriFragment(fragment: string, context: string): string {
  try {
    return decodeURIComponent(fragment);
  } catch (error) {
    throw new XinzhiXiezuoError("INPUT_SCHEMA_REF_INVALID", `${context} 含有无效的 URI 编码。`, { cause: error });
  }
}

function assertSchemaNode(value: unknown, context: string): asserts value is JsonSchema {
  if (typeof value === "boolean") return;
  if (!isRecord(value)) {
    throw new XinzhiXiezuoError("INPUT_SCHEMA_REF_INVALID", `${context} 没有解析为 JSON Schema 对象或布尔值。`);
  }
}

/**
 * Resolve a catalog `inputSchemaRef` (for example `/schema#/queries/workflowDirectory`)
 * to the JSON Schema node stored in the current `/schema` response.
 */
export function resolveInputSchemaRef(schemaDocument: unknown, inputSchemaRef: string): JsonSchema {
  if (typeof inputSchemaRef !== "string" || !inputSchemaRef.startsWith("/schema#")) {
    throw new XinzhiXiezuoError("INPUT_SCHEMA_REF_INVALID",
      `inputSchemaRef 必须形如 /schema#/...：${String(inputSchemaRef)}`);
  }
  const fragment = decodeUriFragment(inputSchemaRef.slice(inputSchemaRef.indexOf("#") + 1), "inputSchemaRef");
  if (!fragment.startsWith("/")) {
    throw new XinzhiXiezuoError("INPUT_SCHEMA_REF_INVALID", `inputSchemaRef 缺少 JSON Pointer：${inputSchemaRef}`);
  }
  let resolved: unknown;
  try {
    resolved = resolveJsonPointer(schemaDocument, fragment);
  } catch (error) {
    if (error instanceof XinzhiXiezuoError) {
      throw new XinzhiXiezuoError("INPUT_SCHEMA_REF_UNRESOLVED",
        `inputSchemaRef 无法解析：${inputSchemaRef}（${error.message}）`, { cause: error });
    }
    throw error;
  }
  assertSchemaNode(resolved, `inputSchemaRef ${inputSchemaRef}`);
  return resolved;
}

function localRefTarget(root: unknown, ref: string): { ok: true; schema: unknown } | { ok: false; message: string } {
  if (!ref.startsWith("#")) {
    return { ok: false, message: `仅支持文档内 #/... 本地 $ref，不解析外部引用：${ref}` };
  }
  let fragment: string;
  try {
    fragment = decodeURIComponent(ref.slice(1));
  } catch {
    return { ok: false, message: `$ref 含无效 URI 编码：${ref}` };
  }
  if (fragment !== "" && !fragment.startsWith("/")) {
    return { ok: false, message: `不支持的本地 $ref（需要 JSON Pointer）：${ref}` };
  }
  try {
    return { ok: true, schema: resolveJsonPointer(root, fragment) };
  } catch (error) {
    return { ok: false, message: `无法解析 $ref：${ref}（${error instanceof Error ? error.message : String(error)}）` };
  }
}

function forEachSubschema(schema: Record<string, unknown>, visit: (child: unknown) => void): void {
  for (const keyword of SCHEMA_MAP_KEYWORDS) {
    const value = schema[keyword];
    if (isRecord(value)) for (const child of Object.values(value)) visit(child);
  }
  for (const keyword of SCHEMA_ARRAY_KEYWORDS) {
    const value = schema[keyword];
    if (Array.isArray(value)) for (const child of value) visit(child);
  }
  for (const keyword of SCHEMA_SINGLE_KEYWORDS) {
    const value = schema[keyword];
    if (value !== undefined) visit(value);
  }
  const items = schema.items;
  if (Array.isArray(items)) for (const child of items) visit(child);
  else if (items !== undefined) visit(items);
}

/**
 * List local `$ref` strings reachable from a schema (including ones inside
 * `$defs`). Used by the catalog coverage gate and by schema bundling.
 */
export function collectInputSchemaReferences(schema: unknown): string[] {
  const refs = new Set<string>();
  const seen = new Set<object>();
  const pending: unknown[] = [schema];
  while (pending.length) {
    const node = pending.pop();
    if (node === null || typeof node !== "object" || seen.has(node)) continue;
    seen.add(node);
    if (Array.isArray(node)) {
      pending.push(...node);
      continue;
    }
    if (!isRecord(node)) continue;
    if (typeof node.$ref === "string") refs.add(node.$ref);
    forEachSubschema(node, child => pending.push(child));
  }
  return [...refs];
}

/**
 * Report assertion keywords this module cannot evaluate. Unknown annotation
 * keywords are also reported so future Zod output cannot silently weaken
 * dry-run validation.
 */
export function collectUnsupportedInputSchemaKeywords(schema: unknown): Array<{ path: string; keyword: string }> {
  const unsupported: Array<{ path: string; keyword: string }> = [];
  const seen = new Set<object>();
  const visit = (node: unknown, path: string): void => {
    if (node === null || typeof node !== "object" || seen.has(node)) return;
    seen.add(node);
    if (Array.isArray(node)) {
      node.forEach((child, index) => visit(child, joinPointer(path, String(index))));
      return;
    }
    if (!isRecord(node)) return;
    for (const keyword of Object.keys(node)) {
      if (!INPUT_SCHEMA_SUPPORTED_KEYWORDS.has(keyword) && !INPUT_SCHEMA_ANNOTATION_KEYWORDS.has(keyword)) {
        unsupported.push({ path, keyword });
      }
    }
    for (const keyword of SCHEMA_MAP_KEYWORDS) {
      const value = node[keyword];
      if (!isRecord(value)) continue;
      for (const [name, child] of Object.entries(value)) visit(child, joinPointer(joinPointer(path, keyword), name));
    }
    for (const keyword of SCHEMA_ARRAY_KEYWORDS) {
      const value = node[keyword];
      if (!Array.isArray(value)) continue;
      value.forEach((child, index) => visit(child, joinPointer(joinPointer(path, keyword), String(index))));
    }
    for (const keyword of SCHEMA_SINGLE_KEYWORDS) {
      const value = node[keyword];
      if (value !== undefined) visit(value, joinPointer(path, keyword));
    }
    const items = node.items;
    if (Array.isArray(items)) items.forEach((child, index) => visit(child, joinPointer(joinPointer(path, "items"), String(index))));
    else if (items !== undefined) visit(items, joinPointer(path, "items"));
  };
  visit(schema, "");
  return unsupported;
}

function jsonEqual(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((item, index) => jsonEqual(item, right[index]));
  }
  if (isRecord(left) && isRecord(right)) {
    const leftKeys = Object.keys(left);
    const rightKeys = Object.keys(right);
    return leftKeys.length === rightKeys.length
      && leftKeys.every(key => Object.prototype.hasOwnProperty.call(right, key) && jsonEqual(left[key], right[key]));
  }
  return false;
}

function describeType(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "number" && !Number.isInteger(value)) return "number";
  return typeof value;
}

/**
 * Pick the branch that best explains why a oneOf/anyOf failed. A mismatch on a
 * const/enum discriminator (for example `kind`) is weighted before the raw
 * issue count so tagged unions report the branch matching the chosen tag.
 */
function closestBranch(branches: readonly InputSchemaIssue[][]): InputSchemaIssue[] {
  const score = (issues: InputSchemaIssue[]): [number, number] => [
    issues.filter(issue => issue.keyword === "const" || issue.keyword === "enum").length,
    issues.length,
  ];
  let best: InputSchemaIssue[] = [];
  let bestScore: [number, number] | undefined;
  for (const branch of branches) {
    const candidate = score(branch);
    if (bestScore === undefined
      || candidate[0] < bestScore[0]
      || (candidate[0] === bestScore[0] && candidate[1] < bestScore[1])) {
      best = branch;
      bestScore = candidate;
    }
  }
  return best;
}

function preview(value: unknown): string {
  let text: string;
  try {
    text = JSON.stringify(value) ?? String(value);
  } catch {
    text = String(value);
  }
  return text.length > 120 ? `${text.slice(0, 117)}...` : text;
}

function typeMatches(value: unknown, type: unknown): boolean {
  switch (type) {
    case "null": return value === null;
    case "boolean": return typeof value === "boolean";
    case "object": return isRecord(value);
    case "array": return Array.isArray(value);
    case "string": return typeof value === "string";
    case "number": return typeof value === "number" && Number.isFinite(value);
    case "integer": return typeof value === "number" && Number.isInteger(value);
    default: return false;
  }
}

function validateNode(
  root: unknown,
  schema: unknown,
  value: unknown,
  path: string,
  depth: number,
  activeRefs: readonly string[],
): InputSchemaIssue[] {
  if (depth > MAX_SCHEMA_DEPTH) {
    return [{ path, keyword: "$ref", message: `schema 嵌套过深（>${MAX_SCHEMA_DEPTH}），已停止本地校验` }];
  }
  if (schema === true) return [];
  if (schema === false) return [{ path, keyword: "false", message: "该位置不接受任何值" }];
  if (!isRecord(schema)) return [{ path, keyword: "schema", message: "schema 节点必须是对象或布尔值" }];
  const issues: InputSchemaIssue[] = [];

  const ref = schema.$ref;
  if (typeof ref === "string") {
    const marker = `${ref}@${path}`;
    if (!activeRefs.includes(marker)) {
      const target = localRefTarget(root, ref);
      if (!target.ok) issues.push({ path, keyword: "$ref", message: target.message });
      else issues.push(...validateNode(root, target.schema, value, path, depth + 1, [...activeRefs, marker]));
    }
  } else if (ref !== undefined) {
    issues.push({ path, keyword: "$ref", message: "$ref 必须是字符串" });
  }

  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    const known = ["null", "boolean", "object", "array", "string", "number", "integer"];
    const unknownType = types.find(type => typeof type !== "string" || !known.includes(type));
    if (unknownType !== undefined) {
      issues.push({ path, keyword: "type", message: `schema 含有未知 type：${String(unknownType)}` });
    } else if (!types.some(type => typeMatches(value, type))) {
      issues.push({ path, keyword: "type", message: `期望 ${types.join(" 或 ")}，实际为 ${describeType(value)}` });
    }
  }
  if (Object.prototype.hasOwnProperty.call(schema, "const") && !jsonEqual(schema.const, value)) {
    issues.push({ path, keyword: "const", message: `必须等于 ${preview(schema.const)}` });
  }
  if (Array.isArray(schema.enum) && !schema.enum.some(candidate => jsonEqual(candidate, value))) {
    issues.push({ path, keyword: "enum", message: `必须是以下值之一：${preview(schema.enum)}` });
  }

  if (Array.isArray(schema.anyOf)) {
    const branches = schema.anyOf.map(branch => validateNode(root, branch, value, path, depth + 1, activeRefs));
    if (!branches.some(branch => branch.length === 0)) {
      const closest = closestBranch(branches);
      const hint = closest[0] ? `；最接近的分支问题：${closest[0].path || "/"}（${closest[0].keyword}）${closest[0].message}` : "";
      issues.push({ path, keyword: "anyOf", message: `不符合任一分支持${hint}` });
      issues.push(...closest);
    }
  }
  if (Array.isArray(schema.oneOf)) {
    const branches = schema.oneOf.map(branch => validateNode(root, branch, value, path, depth + 1, activeRefs));
    const matches = branches.filter(branch => branch.length === 0).length;
    if (matches === 0) {
      const closest = closestBranch(branches);
      const hint = closest[0] ? `；最接近的分支问题：${closest[0].path || "/"}（${closest[0].keyword}）${closest[0].message}` : "";
      issues.push({ path, keyword: "oneOf", message: `不符合任何一个 oneOf 分支${hint}` });
      issues.push(...closest);
    } else if (matches > 1) {
      issues.push({ path, keyword: "oneOf", message: `匹配了 ${matches} 个 oneOf 分支，但必须恰好匹配 1 个` });
    }
  }
  if (Array.isArray(schema.allOf)) {
    for (const branch of schema.allOf) issues.push(...validateNode(root, branch, value, path, depth + 1, activeRefs));
  }
  if (schema.not !== undefined) {
    const branch = validateNode(root, schema.not, value, path, depth + 1, activeRefs);
    if (branch.length === 0) issues.push({ path, keyword: "not", message: "命中了 schema 禁止的 not 条件" });
  }

  if (typeof value === "string") {
    const length = [...value].length;
    if (typeof schema.minLength === "number" && length < schema.minLength) {
      issues.push({ path, keyword: "minLength", message: `长度至少为 ${schema.minLength}（实际 ${length}）` });
    }
    if (typeof schema.maxLength === "number" && length > schema.maxLength) {
      issues.push({ path, keyword: "maxLength", message: `长度至多为 ${schema.maxLength}（实际 ${length}）` });
    }
    if (typeof schema.pattern === "string") {
      try {
        if (!new RegExp(schema.pattern, "u").test(value)) {
          issues.push({ path, keyword: "pattern", message: `不匹配正则 ${preview(schema.pattern)}` });
        }
      } catch {
        issues.push({ path, keyword: "pattern", message: `schema 中的 pattern 不是合法正则：${preview(schema.pattern)}` });
      }
    }
  }

  if (typeof value === "number") {
    if (typeof schema.minimum === "number" && value < schema.minimum) {
      issues.push({ path, keyword: "minimum", message: `必须 ≥ ${schema.minimum}（实际 ${value}）` });
    }
    if (typeof schema.maximum === "number" && value > schema.maximum) {
      issues.push({ path, keyword: "maximum", message: `必须 ≤ ${schema.maximum}（实际 ${value}）` });
    }
    if (typeof schema.exclusiveMinimum === "number" && value <= schema.exclusiveMinimum) {
      issues.push({ path, keyword: "exclusiveMinimum", message: `必须 > ${schema.exclusiveMinimum}（实际 ${value}）` });
    }
    if (typeof schema.exclusiveMaximum === "number" && value >= schema.exclusiveMaximum) {
      issues.push({ path, keyword: "exclusiveMaximum", message: `必须 < ${schema.exclusiveMaximum}（实际 ${value}）` });
    }
    if (typeof schema.multipleOf === "number" && schema.multipleOf > 0) {
      const quotient = value / schema.multipleOf;
      if (Math.abs(quotient - Math.round(quotient)) > Number.EPSILON * Math.max(1, Math.abs(quotient)) * 8) {
        issues.push({ path, keyword: "multipleOf", message: `必须是 ${schema.multipleOf} 的整数倍` });
      }
    }
  }

  if (Array.isArray(value)) {
    if (typeof schema.minItems === "number" && value.length < schema.minItems) {
      issues.push({ path, keyword: "minItems", message: `至少需要 ${schema.minItems} 项（实际 ${value.length}）` });
    }
    if (typeof schema.maxItems === "number" && value.length > schema.maxItems) {
      issues.push({ path, keyword: "maxItems", message: `至多允许 ${schema.maxItems} 项（实际 ${value.length}）` });
    }
    if (schema.uniqueItems === true) {
      outer: for (let left = 0; left < value.length; left++) {
        for (let right = left + 1; right < value.length; right++) {
          if (jsonEqual(value[left], value[right])) {
            issues.push({ path, keyword: "uniqueItems", message: `数组项必须唯一（索引 ${left} 与 ${right} 重复）` });
            break outer;
          }
        }
      }
    }
    const prefixItems = Array.isArray(schema.prefixItems) ? schema.prefixItems
      : (Array.isArray(schema.items) ? schema.items : []);
    prefixItems.forEach((child, index) => {
      if (index < value.length) issues.push(...validateNode(root, child, value[index], joinPointer(path, String(index)), depth + 1, activeRefs));
    });
    if (schema.items !== undefined && !Array.isArray(schema.items)) {
      const start = Array.isArray(schema.prefixItems) ? schema.prefixItems.length : 0;
      for (let index = start; index < value.length; index++) {
        issues.push(...validateNode(root, schema.items, value[index], joinPointer(path, String(index)), depth + 1, activeRefs));
      }
    }
  }

  if (isRecord(value)) {
    const keys = Object.keys(value);
    if (typeof schema.minProperties === "number" && keys.length < schema.minProperties) {
      issues.push({ path, keyword: "minProperties", message: `至少需要 ${schema.minProperties} 个字段（实际 ${keys.length}）` });
    }
    if (typeof schema.maxProperties === "number" && keys.length > schema.maxProperties) {
      issues.push({ path, keyword: "maxProperties", message: `至多允许 ${schema.maxProperties} 个字段（实际 ${keys.length}）` });
    }
    if (Array.isArray(schema.required)) {
      for (const name of schema.required) {
        if (typeof name === "string" && !Object.prototype.hasOwnProperty.call(value, name)) {
          issues.push({ path: joinPointer(path, name), keyword: "required", message: `缺少必填字段 "${name}"` });
        }
      }
    }
    const properties = isRecord(schema.properties) ? schema.properties : {};
    const patternProperties = isRecord(schema.patternProperties) ? schema.patternProperties : {};
    const matched = new Set<string>();
    for (const [name, child] of Object.entries(properties)) {
      if (!Object.prototype.hasOwnProperty.call(value, name)) continue;
      matched.add(name);
      issues.push(...validateNode(root, child, value[name], joinPointer(path, name), depth + 1, activeRefs));
    }
    for (const [pattern, child] of Object.entries(patternProperties)) {
      let regex: RegExp;
      try {
        regex = new RegExp(pattern, "u");
      } catch {
        issues.push({ path, keyword: "patternProperties", message: `schema 中的 patternProperties 正则无效：${preview(pattern)}` });
        continue;
      }
      for (const name of keys) {
        if (!regex.test(name)) continue;
        matched.add(name);
        issues.push(...validateNode(root, child, value[name], joinPointer(path, name), depth + 1, activeRefs));
      }
    }
    if (schema.additionalProperties !== undefined && schema.additionalProperties !== true) {
      for (const name of keys) {
        if (matched.has(name)) continue;
        if (schema.additionalProperties === false) {
          issues.push({ path: joinPointer(path, name), keyword: "additionalProperties", message: `不允许的字段 "${name}"` });
        } else {
          issues.push(...validateNode(root, schema.additionalProperties, value[name], joinPointer(path, name), depth + 1, activeRefs));
        }
      }
    }
    if (schema.propertyNames !== undefined) {
      for (const name of keys) {
        issues.push(...validateNode(root, schema.propertyNames, name, joinPointer(path, name), depth + 1, activeRefs));
      }
    }
  }

  return issues;
}

/**
 * Validate a value against a JSON Schema (draft 2020-12 subset) with local
 * `$ref` resolution. Returns all issues found; an empty array means valid.
 */
export function validateInputSchema(schema: unknown, value: unknown): InputSchemaIssue[] {
  return validateNode(schema, schema, value, "", 0, []);
}

/**
 * Turn the pointed-at schema into a standalone document by embedding the
 * `$defs` it (transitively) references. The source `/schema` keeps one shared
 * `$defs`; describe callers get a self-contained schema without pulling the
 * entire catalog.
 */
function standaloneInputSchema(schemaDocument: unknown, inputSchemaRef: string): JsonSchema {
  const target = resolveInputSchemaRef(schemaDocument, inputSchemaRef);
  if (typeof target === "boolean") return target;
  const document = isRecord(schemaDocument) ? schemaDocument : {};
  const rootDefs = isRecord(document.$defs) ? document.$defs : {};
  const collected = new Map<string, unknown>();
  const visited = new Set<object>();
  const queue: unknown[] = [target];
  while (queue.length) {
    const node = queue.pop();
    if (node === null || typeof node !== "object" || visited.has(node)) continue;
    visited.add(node);
    if (Array.isArray(node)) {
      queue.push(...node);
      continue;
    }
    if (!isRecord(node)) continue;
    if (typeof node.$ref === "string") {
      if (!node.$ref.startsWith("#/$defs/")) {
        throw new XinzhiXiezuoError("INPUT_SCHEMA_REF_INVALID",
          `inputSchemaRef ${inputSchemaRef} 含无法内嵌的 $ref：${node.$ref}（仅支持 #/$defs/...）`);
      }
      const name = decodePointerSegment(node.$ref.slice("#/$defs/".length));
      if (name.includes("/") || !Object.prototype.hasOwnProperty.call(rootDefs, name)) {
        throw new XinzhiXiezuoError("INPUT_SCHEMA_REF_UNRESOLVED",
          `inputSchemaRef ${inputSchemaRef} 引用的 $defs 不存在：${node.$ref}`);
      }
      if (!collected.has(name)) {
        collected.set(name, rootDefs[name]);
        queue.push(rootDefs[name]);
      }
    }
    forEachSubschema(node, child => queue.push(child));
  }
  const ownDefs = isRecord(target.$defs) ? target.$defs : {};
  for (const name of Object.keys(ownDefs)) {
    if (collected.has(name) && !jsonEqual(collected.get(name), ownDefs[name])) {
      throw new XinzhiXiezuoError("INPUT_SCHEMA_REF_INVALID",
        `inputSchemaRef ${inputSchemaRef} 的 $defs 与 /schema 同名冲突：${name}`);
    }
  }
  const mergedDefs: Record<string, unknown> = { ...Object.fromEntries(collected), ...ownDefs };
  const standalone: Record<string, unknown> = { ...target };
  if (standalone.$schema === undefined && typeof document.$schema === "string") standalone.$schema = document.$schema;
  if (Object.keys(mergedDefs).length) standalone.$defs = mergedDefs;
  return standalone;
}

/**
 * Build the extra fields `api describe` returns. Operations without an
 * `inputSchemaRef` never get an invented schema.
 */
export function describeOperationInputSchema<T extends { inputSchemaRef: string | null }>(
  operation: T,
  schemaDocument?: unknown,
): T & OperationInputSchemaDescription {
  if (operation.inputSchemaRef === null) {
    return {
      ...operation,
      inputSchemaStatus: "NOT_AVAILABLE",
      inputSchema: null,
      inputSchemaNote: INPUT_SCHEMA_STATUS_NOT_AVAILABLE_NOTE,
    };
  }
  if (schemaDocument === undefined) {
    throw new XinzhiXiezuoError("INPUT_SCHEMA_UNAVAILABLE",
      `操作 ${(operation as { operationId?: string }).operationId ?? ""} 声明了 inputSchemaRef，但没有可用的 /schema 响应。`);
  }
  return {
    ...operation,
    inputSchemaStatus: "INCLUDED",
    inputSchema: standaloneInputSchema(schemaDocument, operation.inputSchemaRef),
    inputSchemaNote: INPUT_SCHEMA_STATUS_INCLUDED_NOTE,
  };
}

/**
 * Local dry-run preflight. Throws `DRY_RUN_SCHEMA_INVALID` (with issues in
 * details) when the outgoing query/body violates the published schema.
 */
export function validateDryRunRequest(
  operation: SchemaOperationShape,
  request: DryRunRequestSurface,
  schemaDocument?: unknown,
): DryRunSchemaValidation {
  const transport = operation.inputTransport;
  if (operation.inputSchemaRef === null) {
    return {
      schemaValidated: false,
      schemaValidation: {
        status: "NOT_AVAILABLE", inputSchemaRef: null, transport, reason: "NO_INPUT_SCHEMA_REF",
        message: DRY_RUN_SCHEMA_NOT_AVAILABLE_NOTE,
      },
    };
  }
  if (transport === "none") {
    return {
      schemaValidated: false,
      schemaValidation: {
        status: "NOT_AVAILABLE", inputSchemaRef: operation.inputSchemaRef, transport, reason: "INPUT_TRANSPORT_NONE",
        message: "该操作不通过 query 或 body 传输入，未执行本地 JSON Schema 校验。",
      },
    };
  }
  if (schemaDocument === undefined) {
    throw new XinzhiXiezuoError("INPUT_SCHEMA_UNAVAILABLE",
      `操作 ${operation.operationId} 声明了 inputSchemaRef，但没有可用的 /schema 响应。`);
  }
  const inputSchema = standaloneInputSchema(schemaDocument, operation.inputSchemaRef);
  const value = transport === "query" ? (request.query ?? {}) : (request.body ?? {});
  const issues = validateInputSchema(inputSchema, value);
  if (issues.length) {
    const shown = issues.slice(0, 5).map(issue =>
      `${issue.path || "/"}（${issue.keyword}）${issue.message}`).join("；");
    const extra = issues.length > 5 ? `；另有 ${issues.length - 5} 处` : "";
    throw new XinzhiXiezuoError("DRY_RUN_SCHEMA_INVALID",
      `dry-run 输入未通过 JSON Schema 校验（${operation.inputSchemaRef}，${transport}）：${shown}${extra}。未发送请求。`,
      { details: { operationId: operation.operationId, inputSchemaRef: operation.inputSchemaRef, transport, issues } });
  }
  return {
    schemaValidated: true,
    schemaValidation: {
      status: "VALIDATED", inputSchemaRef: operation.inputSchemaRef, transport, reason: null,
      message: `已按当前 /schema 的 ${operation.inputSchemaRef} 在本地校验 ${transport}；服务器校验仍是最终权威。`,
    },
  };
}
