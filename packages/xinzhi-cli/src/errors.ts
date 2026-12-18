export interface XinzhiErrorOptions {
  status?: number;
  details?: unknown;
  requestId?: string | null;
  operationId?: string;
  cause?: unknown;
  body?: unknown;
}

export class XinzhiXiezuoError extends Error {
  readonly code: string;
  readonly status?: number;
  readonly details?: unknown;
  readonly requestId?: string | null;
  readonly operationId?: string;
  readonly body?: unknown;

  constructor(code: string, message: string, options: XinzhiErrorOptions = {}) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "XinzhiXiezuoError";
    this.code = code;
    this.status = options.status;
    this.details = options.details;
    this.requestId = options.requestId;
    this.operationId = options.operationId;
    this.body = options.body;
  }
}

export function isXinzhiXiezuoError(value: unknown): value is XinzhiXiezuoError {
  return value instanceof XinzhiXiezuoError;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
