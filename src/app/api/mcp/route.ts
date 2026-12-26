import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import {
  McpAuthHttpError,
  resolveMcpOwnerContext,
  verifyMcpBearerToken,
} from "@/lib/mcp/auth";
import {
  assertNoPartnerLeak,
  PrivacyLeakDetectedError,
} from "@/lib/mcp/privacy";
import { createBenlichMcpServer } from "@/lib/mcp/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store",
} as const;

function jsonErrorResponse(
  status: number,
  message: string,
  extraHeaders?: Record<string, string>
): Response {
  return new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      error: {
        code: status === 401 ? -32001 : -32603,
        message,
      },
      id: null,
    }),
    {
      status,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        ...NO_STORE_HEADERS,
        ...extraHeaders,
      },
    }
  );
}

/**
 * WebStandardStreamableHTTPServerTransport は enableJsonResponse=true でも
 * Accept ヘッダーに application/json と text/event-stream の両方を含めることを要求するため、
 * 単純な JSON クライアント（Invoke-RestMethod 等）からのリクエストでも 406 にならないよう補完する。
 */
function ensureStreamableAcceptHeader(
  request: Request,
  rawBody: string
): Request {
  const accept = request.headers.get("accept") ?? "";
  const hasJson = accept.toLowerCase().includes("application/json");
  const hasSse = accept.toLowerCase().includes("text/event-stream");
  if (hasJson && hasSse) {
    return new Request(request.url, {
      method: request.method,
      headers: request.headers,
      body: rawBody,
    });
  }

  const headers = new Headers(request.headers);
  headers.set("accept", "application/json, text/event-stream");
  return new Request(request.url, {
    method: request.method,
    headers,
    body: rawBody,
  });
}

export async function POST(request: Request): Promise<Response> {
  if (!verifyMcpBearerToken(request)) {
    return jsonErrorResponse(401, "Unauthorized");
  }

  let ctx;
  try {
    ctx = await resolveMcpOwnerContext();
  } catch (err) {
    if (err instanceof McpAuthHttpError) {
      return jsonErrorResponse(err.status, err.message);
    }
    return jsonErrorResponse(500, "Internal Server Error");
  }

  let rawBody: string;
  try {
    rawBody = await request.text();
  } catch {
    return jsonErrorResponse(400, "Failed to read request body");
  }

  const normalizedRequest = ensureStreamableAcceptHeader(request, rawBody);

  // ステートレス構成：リクエストごとに新規生成（グローバル共有しない）
  const server = createBenlichMcpServer(ctx);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  try {
    await server.connect(transport);
    const transportResponse = await transport.handleRequest(normalizedRequest);
    const responseBody = await transportResponse.text();

    // 最終プライバシー境界検査：パートナーの id・email・display_name が含まれていれば即遮断
    assertNoPartnerLeak(responseBody, ctx.forbiddenTokens);

    const outHeaders = new Headers(transportResponse.headers);
    outHeaders.set("Cache-Control", "private, no-store");

    return new Response(
      transportResponse.status === 204 ? null : responseBody,
      {
        status: transportResponse.status,
        headers: outHeaders,
      }
    );
  } catch (err) {
    if (err instanceof PrivacyLeakDetectedError) {
      return jsonErrorResponse(500, "Response blocked by privacy guard");
    }
    return jsonErrorResponse(500, "MCP request handling failed");
  } finally {
    await server.close().catch(() => {});
  }
}

export async function GET(request: Request): Promise<Response> {
  if (!verifyMcpBearerToken(request)) {
    return jsonErrorResponse(401, "Unauthorized");
  }
  return jsonErrorResponse(
    405,
    "Method Not Allowed: stateless MCP server supports POST only",
    { Allow: "POST" }
  );
}

export async function DELETE(request: Request): Promise<Response> {
  if (!verifyMcpBearerToken(request)) {
    return jsonErrorResponse(401, "Unauthorized");
  }
  return jsonErrorResponse(
    405,
    "Method Not Allowed: stateless MCP server does not use sessions",
    { Allow: "POST" }
  );
}
