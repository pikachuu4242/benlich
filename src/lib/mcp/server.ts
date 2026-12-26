import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { McpOwnerContext } from "@/lib/mcp/auth";
import { registerReadTools } from "@/lib/mcp/tools-read";
import { registerWriteTools } from "@/lib/mcp/tools-write";

/**
 * ステートレス実行のため、リクエストごとに新規 McpServer インスタンスを生成する。
 */
export function createBenlichMcpServer(ctx: McpOwnerContext): McpServer {
  const server = new McpServer({
    name: "benlich-mcp",
    version: "1.0.0",
  });

  registerReadTools(server, ctx);
  registerWriteTools(server, ctx);

  return server;
}
