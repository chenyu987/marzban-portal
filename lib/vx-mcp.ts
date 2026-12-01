// 调微林（VX.link）MCP 的工具：取监测列表（lib/vx-store.ts 的定时任务）和单个监测的图表（节点页点线路标签，app/admin/nodes/vx-actions.ts）。
//   VX_MCP_TOKEN  微林控制台「MCP → 令牌」建的令牌（Worker secret）。没配就不取，节点页不显示微林监测
//   VX_MCP_URL    可选，默认 https://mesh.vx.link/mcp/；本地开发指向假 Marzban 里的假微林（dev/mock-marzban.mjs）
// 这个令牌等于整个微林账户的权限（能删转发、花代币），所以这里只放行下面列的只读工具，别的一律不调
import "server-only";
import { env } from "./env";

const ALLOWED = ["vxping_list_monitors", "vxping_chart"] as const;
type Tool = (typeof ALLOWED)[number];

type VxEnv = { VX_MCP_TOKEN?: string; VX_MCP_URL?: string };
const vxEnv = () => env() as unknown as VxEnv;

export const vxMcpToken = () => (vxEnv().VX_MCP_TOKEN ?? "").trim() || null;
const vxMcpUrl = () => (vxEnv().VX_MCP_URL ?? "").trim() || "https://mesh.vx.link/mcp/";

// MCP 的 HTTP 传输：JSON-RPC，回的可能是 JSON，也可能是 SSE（data: 一行一条）
function pick(text: string, contentType: string | null, id: number) {
  if (contentType?.includes("event-stream")) {
    for (const l of text.split("\n")) {
      if (!l.startsWith("data:")) continue;
      const m = JSON.parse(l.slice(5)) as { id?: number };
      if (m.id === id) return m as { result?: unknown; error?: { message?: string } };
    }
    return null;
  }
  return JSON.parse(text) as { result?: unknown; error?: { message?: string } };
}

// 调一个工具，返回它的结果（微林把结果写成 JSON 文本放在 content[0].text 里，这里解开）
export async function vxMcpCall(tool: Tool, args: Record<string, unknown> = {}): Promise<unknown> {
  if (!(ALLOWED as readonly string[]).includes(tool)) throw new Error(`不允许调用 ${tool}`);
  const token = vxMcpToken();
  if (!token) throw new Error("没配 VX_MCP_TOKEN");
  const url = vxMcpUrl();
  let session: string | null = null;
  let id = 0;
  const rpc = async (method: string, params?: object, notify = false) => {
    const body = { jsonrpc: "2.0", method, ...(params ? { params } : {}), ...(notify ? {} : { id: ++id }) };
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${token}`,
        ...(session ? { "mcp-session-id": session } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    session = res.headers.get("mcp-session-id") ?? session;
    const text = await res.text();
    if (!res.ok) throw new Error(`微林 ${method} 返回 ${res.status}：${text.slice(0, 120)}`);
    if (notify) return null;
    const msg = pick(text, res.headers.get("content-type"), body.id as number);
    if (!msg) throw new Error(`微林 ${method} 没有回结果`);
    if (msg.error) throw new Error(`微林 ${method} 出错：${msg.error.message ?? JSON.stringify(msg.error).slice(0, 120)}`);
    return msg.result;
  };
  await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "marzban-portal", version: "1" } });
  await rpc("notifications/initialized", undefined, true);
  const r = (await rpc("tools/call", { name: tool, arguments: args })) as { content?: { type?: string; text?: string }[]; isError?: boolean } | null;
  const text = (r?.content ?? []).map((c) => c.text ?? "").join("");
  if (r?.isError) throw new Error(`微林 ${tool} 出错：${text.slice(0, 120)}`);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`微林 ${tool} 回的不是 JSON：${text.slice(0, 120)}`);
  }
}
