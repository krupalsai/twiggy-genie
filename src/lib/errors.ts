// Stable machine-readable error codes. REST returns them as
// { error: { code, message } }; MCP tools return the same codes so an agent
// can react programmatically instead of parsing prose.

export type ErrorCode =
  | "UNAUTHORIZED"
  | "VALIDATION"
  | "NOT_FOUND"
  | "RESTAURANT_CLOSED"
  | "ALLERGEN_BLOCKED"
  | "DIET_BLOCKED"
  | "CART_RESTAURANT_MISMATCH"
  | "CART_EMPTY"
  | "CONFIRMATION_INVALID"
  | "CONFIRMATION_EXPIRED"
  | "PREVIEW_STALE"
  | "RECONFIRMATION_REQUIRED"
  | "BUDGET_EXCEEDED"
  | "RATE_LIMITED"
  | "ORDER_NOT_CANCELLABLE"
  | "USER_CONFIRMATION_REQUIRED"
  | "CONFIG";

const HTTP_STATUS: Record<ErrorCode, number> = {
  UNAUTHORIZED: 401,
  VALIDATION: 400,
  NOT_FOUND: 404,
  RESTAURANT_CLOSED: 409,
  ALLERGEN_BLOCKED: 409,
  DIET_BLOCKED: 409,
  CART_RESTAURANT_MISMATCH: 409,
  CART_EMPTY: 409,
  CONFIRMATION_INVALID: 409,
  CONFIRMATION_EXPIRED: 410,
  PREVIEW_STALE: 409,
  RECONFIRMATION_REQUIRED: 409,
  BUDGET_EXCEEDED: 409,
  RATE_LIMITED: 429,
  ORDER_NOT_CANCELLABLE: 409,
  USER_CONFIRMATION_REQUIRED: 409,
  CONFIG: 503,
};

export class TwiggyError extends Error {
  code: ErrorCode;
  httpStatus: number;
  constructor(code: ErrorCode, message: string) {
    super(message);
    this.code = code;
    this.httpStatus = HTTP_STATUS[code];
  }
}
