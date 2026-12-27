/** Connection credentials and the MCP endpoint must belong to the same
 * deployment. Derive the URL from the browser's current trusted origin. */
export function mcpEndpoint(origin: string): string {
  const url = new URL("/mcp", origin);
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("A web origin is required");
  return url.href;
}
