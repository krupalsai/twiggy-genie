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
  | "OUTSIDE_DELIVERY_AREA"
  | "CART_EMPTY"
  | "CONFIRMATION_INVALID"
  | "CONFIRMATION_EXPIRED"
  | "PREVIEW_STALE"
  | "RECONFIRMATION_REQUIRED"
  | "BUDGET_EXCEEDED"
  | "RATE_LIMITED"
  | "ORDER_NOT_CANCELLABLE"
  | "USER_CONFIRMATION_REQUIRED"
  | "MODEL_ERROR"
  | "CONFIG";

const HTTP_STATUS: Record<ErrorCode, number> = {
  UNAUTHORIZED: 401,
  VALIDATION: 400,
  NOT_FOUND: 404,
  RESTAURANT_CLOSED: 409,
  ALLERGEN_BLOCKED: 409,
  DIET_BLOCKED: 409,
  CART_RESTAURANT_MISMATCH: 409,
  OUTSIDE_DELIVERY_AREA: 409,
  CART_EMPTY: 409,
  CONFIRMATION_INVALID: 409,
  CONFIRMATION_EXPIRED: 410,
  PREVIEW_STALE: 409,
  RECONFIRMATION_REQUIRED: 409,
  BUDGET_EXCEEDED: 409,
  RATE_LIMITED: 429,
  ORDER_NOT_CANCELLABLE: 409,
  USER_CONFIRMATION_REQUIRED: 409,
  MODEL_ERROR: 502,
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

/** Map Postgres RPC exceptions from migrations 0002–0004 to stable API errors. */
export function mapRpcError(message: string): Error {
  if (
    message.includes("cart changed after preview") ||
    message.includes("restaurant changed after preview")
  ) {
    return new TwiggyError("PREVIEW_STALE", "Your cart or restaurant changed after the preview. Preview again.");
  }
  if (message.includes("preview expired") || message.includes("preview is expired")) {
    return new TwiggyError("CONFIRMATION_EXPIRED", "This preview expired. Preview again.");
  }
  if (
    message.includes("preview not found") ||
    message.includes("preview belongs to another profile") ||
    message.includes("preview already used without an order") ||
    message.includes("preview is ")
  ) {
    return new TwiggyError("CONFIRMATION_INVALID", "This confirmation is invalid or already used.");
  }
  if (message.includes("restaurant closed")) {
    return new TwiggyError("RESTAURANT_CLOSED", "This restaurant is closed and cannot take orders.");
  }
  if (message.includes("restaurant not found")) {
    return new TwiggyError("NOT_FOUND", "Restaurant not found.");
  }
  if (message.includes("invalid order transition")) {
    return new TwiggyError("VALIDATION", "Invalid order transition.");
  }
  return new Error(`Supabase: ${message}`);
}
