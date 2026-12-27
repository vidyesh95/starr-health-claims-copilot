export type SoapErrorCode =
  | "SESSION_EXPIRED"
  | "POLICY_NOT_FOUND"
  | "INVALID_REQUEST"
  | "SYSTEM_BUSY"
  | "AUTH_FAILED"
  | "TIMEOUT"
  | "NETWORK"
  | "HTTP"
  | "PROTOCOL"
  | "FAULT"
  | "CONFIG";

export class SoapError extends Error {
  readonly code: SoapErrorCode;
  /** True when the same call may succeed later (the outcome may also be unknown). */
  readonly retryable: boolean;
  /** Redacted envelopes of the failing exchange, when there was one. */
  requestXml?: string;
  responseXml?: string;

  constructor(code: SoapErrorCode, message: string, retryable = false, options?: ErrorOptions) {
    super(message, options);
    this.name = new.target.name;
    this.code = code;
    this.retryable = retryable;
  }
}

export class SessionExpiredError extends SoapError {
  constructor(message: string) {
    super("SESSION_EXPIRED", message, true);
  }
}
export class PolicyNotFoundError extends SoapError {
  constructor(message: string) {
    super("POLICY_NOT_FOUND", message);
  }
}
export class InvalidRequestError extends SoapError {
  constructor(message: string) {
    super("INVALID_REQUEST", message);
  }
}
export class SystemBusyError extends SoapError {
  constructor(message: string) {
    super("SYSTEM_BUSY", message, true);
  }
}
export class AuthFailedError extends SoapError {
  constructor(message: string) {
    super("AUTH_FAILED", message);
  }
}
export class SoapFaultError extends SoapError {
  readonly faultCode: string;
  constructor(faultCode: string, message: string) {
    super("FAULT", `${faultCode}: ${message}`);
    this.faultCode = faultCode;
  }
}
export class SoapTimeoutError extends SoapError {
  constructor(timeoutMs: number, cause: unknown) {
    super("TIMEOUT", `SOAP call timed out after ${timeoutMs} ms`, true, { cause });
  }
}
export class SoapNetworkError extends SoapError {
  constructor(cause: unknown) {
    super("NETWORK", `SOAP network error: ${cause instanceof Error ? cause.message : String(cause)}`, true, { cause });
  }
}
export class SoapHttpError extends SoapError {
  readonly status: number;
  constructor(status: number) {
    super("HTTP", `SOAP endpoint returned HTTP ${status}`, status >= 500);
    this.status = status;
  }
}
export class SoapProtocolError extends SoapError {
  constructor(message: string, cause?: unknown) {
    super("PROTOCOL", message, false, { cause });
  }
}
export class SoapConfigError extends SoapError {
  constructor(message: string) {
    super("CONFIG", message);
  }
}

export function faultError(code: string, message: string): SoapError {
  switch (code) {
    case "SESSION_EXPIRED":
      return new SessionExpiredError(message);
    case "POLICY_NOT_FOUND":
      return new PolicyNotFoundError(message);
    case "INVALID_REQUEST":
      return new InvalidRequestError(message);
    case "SYSTEM_BUSY":
      return new SystemBusyError(message);
    case "AUTH_FAILED":
      return new AuthFailedError(message);
    default:
      return new SoapFaultError(code, message);
  }
}
