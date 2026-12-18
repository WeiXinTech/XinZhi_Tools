import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import type { StoredCredential } from "./config.js";
import { defaultResourceFor, normalizeApiBase } from "./config.js";
import { XinzhiXiezuoError } from "./errors.js";

export interface ResourceMetadata {
  resource: string;
  authorization_servers?: string[];
  scopes_supported?: string[];
  [key: string]: unknown;
}

export interface AuthorizationServerMetadata {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  registration_endpoint?: string;
  revocation_endpoint?: string;
  jwks_uri?: string;
  [key: string]: unknown;
}

export interface TokenResponse {
  access_token: string;
  token_type?: string;
  expires_in?: number;
  refresh_token?: string;
  scope?: string;
  [key: string]: unknown;
}

export interface OAuthDiscovery {
  apiBase: string;
  resource: string;
  resourceMetadataUrl: string;
  issuer: string;
  metadata: AuthorizationServerMetadata;
}

function jsonRequest(url: string, init: RequestInit, fetchImpl: typeof fetch): Promise<Response> {
  return fetchImpl(url, { ...init, headers: { accept: "application/json", ...(init.headers ?? {}) } });
}

export async function discoverOAuth(apiBaseInput: string, options: {
  resource?: string;
  fetch?: typeof fetch;
} = {}): Promise<OAuthDiscovery> {
  const fetchImpl = options.fetch ?? fetch;
  const apiBase = normalizeApiBase(apiBaseInput);
  const resource = options.resource?.trim() || defaultResourceFor(apiBase);
  const resourceUrl = new URL(resource);
  const resourceMetadataUrl = `${resourceUrl.origin}/.well-known/oauth-protected-resource${resourceUrl.pathname}`;
  const resourceResponse = await jsonRequest(resourceMetadataUrl, { method: "GET" }, fetchImpl);
  if (!resourceResponse.ok) {
    throw new XinzhiXiezuoError("OAUTH_DISCOVERY_FAILED",
      `无法读取协作资源发现（HTTP ${resourceResponse.status}）：${resourceMetadataUrl}`);
  }
  const resourceMetadata = await resourceResponse.json() as ResourceMetadata;
  if (resourceMetadata.resource !== resource) {
    throw new XinzhiXiezuoError("OAUTH_RESOURCE_MISMATCH", "授权服务器的 resource 与配置的协作资源不一致。");
  }
  const issuer = resourceMetadata.authorization_servers?.[0];
  if (!issuer) throw new XinzhiXiezuoError("OAUTH_DISCOVERY_FAILED", "资源发现未提供 authorization_servers。");
  const issuerUrl = new URL(issuer);
  const metadataUrl = `${issuerUrl.origin}/.well-known/oauth-authorization-server${issuerUrl.pathname.replace(/\/+$/u, "")}`;
  const metadataResponse = await jsonRequest(metadataUrl, { method: "GET" }, fetchImpl);
  if (!metadataResponse.ok) {
    throw new XinzhiXiezuoError("OAUTH_DISCOVERY_FAILED",
      `无法读取授权服务器发现（HTTP ${metadataResponse.status}）：${metadataUrl}`);
  }
  const metadata = await metadataResponse.json() as AuthorizationServerMetadata;
  if (metadata.issuer !== issuer) throw new XinzhiXiezuoError("OAUTH_ISSUER_MISMATCH", "授权服务器发现的 issuer 不一致。");
  if (!metadata.authorization_endpoint || !metadata.token_endpoint) {
    throw new XinzhiXiezuoError("OAUTH_DISCOVERY_FAILED", "授权服务器发现缺少 authorization_endpoint 或 token_endpoint。");
  }
  return { apiBase, resource, resourceMetadataUrl, issuer, metadata };
}

export function createPkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(64).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

export function authorizationUrl(discovery: OAuthDiscovery, input: {
  clientId: string;
  redirectUri: string;
  scope: string;
  state: string;
  codeChallenge: string;
}): string {
  const url = new URL(discovery.metadata.authorization_endpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("resource", discovery.resource);
  url.searchParams.set("scope", input.scope);
  url.searchParams.set("state", input.state);
  url.searchParams.set("code_challenge", input.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  if (input.scope.split(/\s+/u).includes("offline_access")) url.searchParams.set("prompt", "consent");
  return url.toString();
}

async function tokenRequest(tokenEndpoint: string, fields: Record<string, string>, fetchImpl: typeof fetch): Promise<TokenResponse> {
  const response = await fetchImpl(tokenEndpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams(fields).toString(),
  });
  let body: unknown = null;
  try { body = await response.json(); } catch { /* keep null for diagnostics */ }
  if (!response.ok) {
    const errorCode = body && typeof body === "object" && "error" in body ? String((body as { error: unknown }).error) : undefined;
    throw new XinzhiXiezuoError(errorCode === "invalid_grant" ? "OAUTH_REAUTH_REQUIRED" : "OAUTH_TOKEN_FAILED",
      errorCode === "invalid_grant" ? "OAuth 授权已失效，需要重新运行 xinzhi-cli login。"
        : `OAuth 令牌请求失败（HTTP ${response.status}${errorCode ? `，${errorCode}` : ""}）。`, { status: response.status, body });
  }
  const tokens = body as TokenResponse;
  if (!tokens?.access_token) throw new XinzhiXiezuoError("OAUTH_TOKEN_FAILED", "授权服务器响应缺少 access_token。");
  return tokens;
}

function credentialFromTokens(discovery: OAuthDiscovery, tokens: TokenResponse, input: {
  clientId: string; scope: string; previousRefreshToken?: string;
}): StoredCredential {
  return {
    apiBase: discovery.apiBase,
    accessToken: tokens.access_token,
    tokenType: tokens.token_type ?? "Bearer",
    ...(tokens.refresh_token || input.previousRefreshToken
      ? { refreshToken: tokens.refresh_token ?? input.previousRefreshToken } : {}),
    ...(typeof tokens.expires_in === "number" ? { expiresAt: Date.now() + tokens.expires_in * 1000 } : {}),
    tokenEndpoint: discovery.metadata.token_endpoint,
    authorizationEndpoint: discovery.metadata.authorization_endpoint,
    issuer: discovery.issuer,
    clientId: input.clientId,
    resource: discovery.resource,
    ...(tokens.scope ?? input.scope ? { scope: tokens.scope ?? input.scope } : {}),
  };
}

export async function exchangeAuthorizationCode(discovery: OAuthDiscovery, input: {
  clientId: string; redirectUri: string; code: string; codeVerifier: string; scope: string; fetch?: typeof fetch;
}): Promise<StoredCredential> {
  const tokens = await tokenRequest(discovery.metadata.token_endpoint, {
    grant_type: "authorization_code", client_id: input.clientId, redirect_uri: input.redirectUri,
    code: input.code, code_verifier: input.codeVerifier, resource: discovery.resource,
  }, input.fetch ?? fetch);
  return credentialFromTokens(discovery, tokens, { clientId: input.clientId, scope: input.scope });
}

export async function refreshCredential(credential: StoredCredential, fetchImpl: typeof fetch = fetch): Promise<StoredCredential> {
  if (!credential.refreshToken || !credential.tokenEndpoint) {
    throw new XinzhiXiezuoError("OAUTH_REAUTH_REQUIRED", "没有 refresh_token，需要重新运行 xinzhi-cli login。");
  }
  const tokens = await tokenRequest(credential.tokenEndpoint, {
    grant_type: "refresh_token", client_id: credential.clientId,
    refresh_token: credential.refreshToken, resource: credential.resource,
  }, fetchImpl);
  const updated: StoredCredential = {
    ...credential,
    accessToken: tokens.access_token,
    tokenType: tokens.token_type ?? credential.tokenType ?? "Bearer",
    refreshToken: tokens.refresh_token ?? credential.refreshToken,
    ...(typeof tokens.expires_in === "number" ? { expiresAt: Date.now() + tokens.expires_in * 1000 } : {}),
    ...(tokens.scope ? { scope: tokens.scope } : {}),
  };
  return updated;
}

function openBrowser(url: string) {
  try {
    const [command, args] = process.platform === "darwin" ? ["open", [url]]
      : process.platform === "win32" ? ["cmd", ["/c", "start", "", url]]
        : ["xdg-open", [url]];
    const child = spawn(command, args as string[], { detached: true, stdio: "ignore" });
    child.unref();
  } catch { /* the URL is still printed for manual opening */ }
}

export async function loginWithBrowser(input: {
  apiBase: string; clientId: string; redirectUri: string; scope: string;
  resource?: string; fetch?: typeof fetch; noBrowser?: boolean; timeoutMs?: number;
  announce?: (url: string) => void;
}): Promise<StoredCredential> {
  const fetchImpl = input.fetch ?? fetch;
  const discovery = await discoverOAuth(input.apiBase, { resource: input.resource, fetch: fetchImpl });
  const redirect = new URL(input.redirectUri);
  if (redirect.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(redirect.hostname)) {
    throw new XinzhiXiezuoError("OAUTH_REDIRECT_INVALID", "本机回调地址必须是 http://127.0.0.1:<port>/callback。");
  }
  const { verifier, challenge } = createPkce();
  const state = randomUUID();
  const url = authorizationUrl(discovery, { clientId: input.clientId, redirectUri: input.redirectUri,
    scope: input.scope, state, codeChallenge: challenge });
  const port = Number(redirect.port || 80);
  let settle: (result: { code: string }) => void, fail: (error: unknown) => void;
  const callback = new Promise<{ code: string }>((resolve, reject) => { settle = resolve; fail = reject; });
  const server = createServer((request, response) => {
    const requestUrl = new URL(request.url ?? "/", `${redirect.protocol}//${redirect.host}`);
    if (requestUrl.pathname !== redirect.pathname) { response.writeHead(404).end("Not found"); return; }
    const error = requestUrl.searchParams.get("error");
    const returnedState = requestUrl.searchParams.get("state");
    const code = requestUrl.searchParams.get("code");
    response.setHeader("content-type", "text/html; charset=utf-8");
    if (error) {
      response.end("<h1>授权未完成</h1><p>可以关闭此页面并回到终端。</p>");
      fail(new XinzhiXiezuoError("OAUTH_AUTHORIZATION_FAILED", `授权未完成：${error}`)); return;
    }
    if (returnedState !== state || !code) {
      response.end("<h1>登录校验失败</h1><p>可以关闭此页面并回到终端。</p>");
      fail(new XinzhiXiezuoError("OAUTH_STATE_MISMATCH", "OAuth 回调的 state 或 code 无效。")); return;
    }
    response.end("<h1>登录完成</h1><p>可以关闭此页面并回到终端。</p>");
    settle({ code });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, redirect.hostname === "localhost" ? "127.0.0.1" : redirect.hostname.replace(/^\[|\]$/gu, ""), resolve);
  });
  try {
    (input.announce ?? (value => process.stdout.write(`请在浏览器完成授权：\n${value}\n`)))(url);
    if (!input.noBrowser) openBrowser(url);
    const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new XinzhiXiezuoError("OAUTH_TIMEOUT", "等待浏览器授权超时。")), input.timeoutMs ?? 300_000).unref());
    const { code } = await Promise.race([callback, timeout]);
    return await exchangeAuthorizationCode(discovery, { clientId: input.clientId, redirectUri: input.redirectUri,
      code, codeVerifier: verifier, scope: input.scope, fetch: fetchImpl });
  } finally {
    server.close();
  }
}
