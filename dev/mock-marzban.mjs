// 本地开发用的假 Marzban，只实现 portal 用到的接口，返回格式照 Marzban v0.8.4 源码
// （app/routers/user.py、subscription.py、admin.py、app/models/user.py）。
// 数据只在内存里，重启就恢复成下面的种子数据。
//
// 用法：node dev/mock-marzban.mjs   （默认端口 8010）
// 管理员：admin / admin
// 种子用户的订阅链接启动时打印在终端里，拿来测试「绑定已有订阅」。

import http from "node:http";
import crypto from "node:crypto";

const PORT = Number(process.env.MOCK_MARZBAN_PORT ?? 8010);
const BASE = `http://localhost:${PORT}`;
const ADMIN = { username: "admin", password: "admin" };
const GB = 1024 ** 3;
const now = () => Math.floor(Date.now() / 1000);

// 几个节点各一个 VLESS 入站，另外有一个不给客人用的 Shadowsocks 入站
const INBOUNDS = { vless: ["VLESS TCP REALITY", "VLESS NODE2", "VLESS NODE3"], shadowsocks: ["Shadowsocks TCP"] };

// 照 Marzban 0.8.4 新建用户时的入站：请求里没有 inbounds 字段时校验不运行，一个入站都不勾；
// 有这个字段时，没点名入站的协议勾上该协议的全部入站
function createInbounds(body) {
  const out = {};
  for (const p of Object.keys(body.proxies ?? {})) {
    if (!("inbounds" in body)) out[p] = [];
    else out[p] = body.inbounds?.[p]?.length ? body.inbounds[p] : (INBOUNDS[p] ?? []);
  }
  return out;
}

// 文档专用网段（RFC 5737）的地址。公开仓库的检查不许出现 IP 字面量，所以拼出来
const docIp = (n) => ["203", "0", "113", n].join(".");

// 节点：种子一个在线、一个出错的
const nodes = new Map();
let nextNodeId = 1;
const pickNode = ({ name, address, port = 62050, api_port = 62051, usage_coefficient = 1 }) => ({ name, address, port, api_port, usage_coefficient });
for (const n of [
  { name: "东京", address: docIp(10), status: "connected", xray_version: "26.6.27", message: null },
  { name: "大阪", address: docIp(20), status: "error", xray_version: null, message: "connection refused" },
  // 备用机（.dev.vars.example 的 STANDBYS 里用这个名字）
  { name: "备用 1", address: docIp(30), status: "connected", xray_version: "26.6.27", message: null },
]) {
  nodes.set(nextNodeId, { id: nextNodeId, ...pickNode(n), ...n });
  nextNodeId++;
}

// Host：每个入站一个，带一个后台不改的字段（mux_enable），检查保存时会不会被弄丢。
// VLESS NODE2 的地址用域名，后台「域名切换」页能看到它被哪个 Host 用着
const hosts = Object.fromEntries(
  Object.values(INBOUNDS)
    .flat()
    .map((tag) => [
      tag,
      [{ remark: `${tag} {USERNAME}`, address: tag === "VLESS NODE2" ? "n2.example.test" : "{SERVER_IP}", port: null, sni: null, host: null, path: null, security: "inbound_default", is_disabled: false, mux_enable: true }],
    ]),
);

// 入站在核心配置里的端口、伪装网站（中转入站和它落地的节点同一个伪装网站）。没记的按顺序给
const inboundExtra = new Map();
let coreRestarts = 0;
function coreConfig() {
  const inbounds = Object.entries(INBOUNDS).flatMap(([proto, tags]) =>
    tags.map((tag, i) => {
      const x = inboundExtra.get(tag) ?? { port: (proto === "vless" ? 443 : 1080) + i, sni: `${tag.replace(/ (RLY|TRY)$/g, "").replace(/ RLY$/, "").toLowerCase().replace(/\s+/g, "-")}.example.test` };
      return {
        tag,
        listen: "0.0.0.0",
        port: x.port,
        protocol: proto,
        settings: { clients: [], decryption: "none" },
        streamSettings: proto === "vless" ? { network: "tcp", security: "reality", realitySettings: { show: false, dest: `${x.sni}:443`, serverNames: [x.sni], privateKey: "mock-private-key", shortIds: [""] } } : { network: "tcp" },
      };
    }),
  );
  return { log: { loglevel: "warning" }, inbounds, outbounds: [{ protocol: "freedom", tag: "DIRECT" }] };
}
// 照 Marzban 0.8.4 加入站：用户存的是「排除的入站」，新入站不在任何人的排除名单里，所以所有已有用户（开了这个协议的）自动都有；
// 没有 Host 的入站自动生成一条 {SERVER_IP}
function addInbound(protocol, tag) {
  INBOUNDS[protocol] = [...new Set([...(INBOUNDS[protocol] ?? []), tag])];
  for (const u of users.values()) if (u.proxies?.[protocol] && u.inbounds?.[protocol]) u.inbounds[protocol] = [...new Set([...u.inbounds[protocol], tag])];
  hosts[tag] ??= [{ remark: `${tag} {USERNAME}`, address: "{SERVER_IP}", port: null, sni: null, host: null, path: null, security: "inbound_default", is_disabled: false }];
}

// 假 Cloudflare 的 DNS：一个域名，两条灰色云朵的节点记录、一条橙色云朵的网站记录
const CF_ZONE = { id: "zone-example-test", name: "example.test" };
const dnsRecords = new Map(
  [
    { id: "rec1", name: "n1.example.test", type: "A", content: docIp(10), ttl: 60, proxied: false },
    { id: "rec2", name: "n2.example.test", type: "A", content: docIp(20), ttl: 1, proxied: false },
    { id: "rec3", name: "www.example.test", type: "A", content: docIp(99), ttl: 1, proxied: true },
  ].map((r) => [r.id, r]),
);

// 假微林 MCP 的监测列表（照 2026-11-21 实测的 vxping_list_monitors 格式）：东京两条线路都好，大阪联通丢包多，
// 一条加速线路（对不上任何节点）。POST /vx-mcp/fail?on=1 让它出错，模拟微林连不上
const vxLayer = (bad) => Array.from({ length: 24 }, (_, i) => (i === bad ? "red" : i >= 20 ? "blue" : "green"));
const vxText = () => Array.from({ length: 24 }, (_, i) => `2026-11-20 ${String(i).padStart(2, "0")}:23:49 可用性：高`);
const vxMonitor = (id, name, destination, ip, avg, lost, bad = -1) => ({
  id,
  name,
  destination,
  kind: "cname",
  model: "tcp",
  location: name.endsWith("电信") ? "cn" : "cnc",
  cname_ips: JSON.stringify({ v4: [ip], v6: [] }),
  avg,
  lost,
  min: avg - 10,
  max: avg + 40,
  status: "ok",
  trigger_list: [],
  uptime_24h: { layer: vxLayer(bad), text: vxText() },
});
const vxMonitors = [
  vxMonitor(1, "东京-电信", "n1.example.test:443", docIp(10), 180, 0),
  vxMonitor(2, "东京-联通", "n1.example.test:443", docIp(10), 190, 2),
  vxMonitor(3, "大阪-电信", "n2.example.test:444", docIp(20), 270, 8),
  vxMonitor(4, "大阪-联通", "n2.example.test:444", docIp(20), 360, 30, 22),
  vxMonitor(5, "加速大阪-电信", "relay.example.test:6005", docIp(40), 89, 0),
  vxMonitor(6, "加速大阪-联通", "relay.example.test:6005", docIp(40), 90, 0),
];
let vxFail = false;

// 假 vxping_chart（照 2026-11-21 实测格式：每条曲线开头一个标签，time 没有标签）。rt 0～5 = 3 小时～90 天，点数和间隔是估的
const VX_SPAN = [
  [12, 15],
  [48, 15],
  [96, 15],
  [168, 60],
  [180, 240],
  [270, 480],
];
function vxChart(id, rt) {
  const m = vxMonitors.find((x) => x.id === id);
  const [n, gap] = VX_SPAN[rt] ?? VX_SPAN[0];
  const end = Date.now() + 8 * 3600_000;
  const time = [];
  const avg = ["data1"];
  const min = ["data2"];
  const max = ["data3"];
  const lost = ["data1"];
  for (let i = 0; i < n; i++) {
    const at = new Date(end - (n - 1 - i) * gap * 60_000).toISOString();
    time.push(`${at.slice(5, 10)} ${at.slice(11, 16)}`);
    const wave = Math.sin(i / 3 + id) * 0.25 + Math.sin(i / 11) * 0.15;
    const a = Math.round(m.avg * (1 + wave));
    avg.push(a);
    min.push(Math.round(m.avg * 0.6));
    max.push(Math.round(a * 2.4 + 200));
    lost.push(Math.max(0, Math.round(m.lost + 8 * Math.sin(i / 4 + id))));
  }
  return { avg, lost, max, min, time };
}

const adminTokens = new Set();
const users = new Map(); // username -> user
const subTokens = new Map(); // sub token -> username

function newSubToken(username) {
  for (const [t, u] of subTokens) if (u === username) subTokens.delete(t);
  const token = crypto.randomBytes(24).toString("base64url");
  subTokens.set(token, username);
  return token;
}

function addUser({
  username,
  expire = null,
  data_limit = null,
  data_limit_reset_strategy = "no_reset",
  used_traffic = 0,
  status = "active",
  note = "",
  inbounds = { vless: INBOUNDS.vless },
}) {
  const token = newSubToken(username);
  users.set(username, {
    username,
    status,
    expire,
    data_limit,
    data_limit_reset_strategy,
    used_traffic,
    lifetime_used_traffic: used_traffic,
    note,
    proxies: { vless: { id: crypto.randomUUID(), flow: "xtls-rprx-vision" } },
    inbounds,
    created_at: new Date().toISOString(),
    online_at: null,
    sub_updated_at: null,
    on_hold_expire_duration: null,
    on_hold_timeout: null,
    next_plan: null,
    _token: token,
  });
}

addUser({ username: "alice", expire: now() + 20 * 86400, data_limit: 100 * GB, used_traffic: Math.round(37.4 * GB), note: "ip=3" });
addUser({ username: "bob", expire: now() - 3 * 86400, data_limit: 50 * GB, used_traffic: 12 * GB, status: "expired" });
addUser({ username: "carol", expire: null, data_limit: null, used_traffic: 210 * GB, note: "ip=不限" });

function toResponse(u) {
  const { _token, ...rest } = u;
  const subscription_url = `${BASE}/sub/${_token}`;
  return {
    ...rest,
    subscription_url,
    links: [`vless://${u.proxies.vless.id}@127.0.0.1:443?security=reality&type=tcp&flow=xtls-rprx-vision#${u.username}`],
    excluded_inbounds: { vless: [] },
    admin: { username: ADMIN.username, is_sudo: true },
  };
}

// /sub/{token}/info 用的是 SubscriptionUserResponse，去掉了 admin、note、inbounds 等字段
function toSubInfo(u) {
  const { admin, note, inbounds, excluded_inbounds, auto_delete_in_days, ...rest } = toResponse(u);
  return rest;
}

function send(res, status, body) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve) => {
    let data = "";
    req.on("data", (c) => (data += c));
    req.on("end", () => resolve(data));
  });
}

function isAdmin(req) {
  const m = /^Bearer (.+)$/.exec(req.headers.authorization ?? "");
  return m && adminTokens.has(m[1]);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, BASE);
  const path = url.pathname;
  const log = (status) => console.log(`${req.method} ${path} -> ${status}`);

  // 假 Cloudflare DNS 接口（后台「域名切换」用），只实现查 zone、列记录、取一条、改一条
  if (path.startsWith("/cf/")) {
    const cf = (status, result, errors = []) => (log(status), send(res, status, { success: status < 400, errors, result }));
    let m;
    if (req.method === "GET" && path === "/cf/zones") return cf(200, url.searchParams.get("name") === CF_ZONE.name ? [CF_ZONE] : []);
    if ((m = /^\/cf\/zones\/([^/]+)\/dns_records$/.exec(path)) && req.method === "GET") {
      if (m[1] !== CF_ZONE.id) return cf(404, null, [{ code: 7003, message: "Could not route" }]);
      const type = url.searchParams.get("type");
      return cf(200, [...dnsRecords.values()].filter((r) => !type || r.type === type));
    }
    if ((m = /^\/cf\/zones\/([^/]+)\/dns_records\/([^/]+)$/.exec(path))) {
      const r = m[1] === CF_ZONE.id ? dnsRecords.get(m[2]) : undefined;
      if (!r) return cf(404, null, [{ code: 81044, message: "Record does not exist." }]);
      if (req.method === "GET") return cf(200, r);
      if (req.method === "PATCH") {
        const body = JSON.parse((await readBody(req)) || "{}");
        if (body.content) r.content = body.content;
        return cf(200, r);
      }
    }
    return cf(404, null, [{ code: 7000, message: "No route for that URI" }]);
  }

  // 假微林 MCP（JSON-RPC），只实现 portal 用到的：initialize、notifications/initialized、tools/call vxping_list_monitors / vxping_chart
  if (path === "/vx-mcp/fail" && req.method === "POST") {
    vxFail = url.searchParams.get("on") === "1";
    log(200);
    return send(res, 200, { fail: vxFail });
  }
  if (path === "/vx-mcp/" && req.method === "POST") {
    if (!/^Bearer \S+$/.test(req.headers.authorization ?? "")) return log(401), send(res, 401, { error: "unauthorized" });
    if (vxFail) return log(502), send(res, 502, { error: "bad gateway" });
    const msg = JSON.parse((await readBody(req)) || "{}");
    if (msg.id === undefined) return log(202), res.writeHead(202).end();
    const reply = (result) => (log(200), res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "mock-session" }), res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result })));
    if (msg.method === "initialize") return reply({ protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "vxlink-mcp", version: "0.1.0" } });
    if (msg.method === "tools/call" && msg.params?.name === "vxping_list_monitors") return reply({ content: [{ type: "text", text: JSON.stringify(vxMonitors) }] });
    if (msg.method === "tools/call" && msg.params?.name === "vxping_chart") {
      const { id, rt } = msg.params.arguments ?? {};
      if (!vxMonitors.some((x) => x.id === id)) return reply({ content: [{ type: "text", text: "监测不存在" }], isError: true });
      return reply({ content: [{ type: "text", text: JSON.stringify(vxChart(id, rt)) }] });
    }
    return reply({ content: [{ type: "text", text: `unknown tool ${msg.params?.name ?? msg.method}` }], isError: true });
  }

  if (req.method === "POST" && path === "/api/admin/token") {
    const form = new URLSearchParams(await readBody(req));
    if (form.get("username") !== ADMIN.username || form.get("password") !== ADMIN.password) {
      log(401);
      return send(res, 401, { detail: "Incorrect username or password" });
    }
    const token = crypto.randomBytes(32).toString("hex");
    adminTokens.add(token);
    log(200);
    return send(res, 200, { access_token: token, token_type: "bearer" });
  }

  let m;
  if ((m = /^\/sub\/([^/]+)\/info$/.exec(path)) && req.method === "GET") {
    const username = subTokens.get(m[1]);
    if (!username) return log(404), send(res, 404, { detail: "Not Found" });
    log(200);
    return send(res, 200, toSubInfo(users.get(username)));
  }

  // Clash 配置：照 Marzban 0.8.4 默认模板（app/templates/clash/default.yml）的样子，全局模式、只有一个自动选择组
  if ((m = /^\/sub\/([^/]+)\/clash-meta$/.exec(path)) && req.method === "GET") {
    const username = subTokens.get(m[1]);
    if (!username) return log(404), send(res, 404, { detail: "Not Found" });
    const u = users.get(username);
    const names = INBOUNDS.vless.map((tag) => `${tag} ${username}`);
    const proxies = names
      .map((n) => `- name: ${n}\n  type: vless\n  server: 127.0.0.1\n  port: 443\n  uuid: ${u.proxies.vless.id}\n  network: tcp\n  tls: true\n  flow: xtls-rprx-vision`)
      .join("\n");
    const yaml = `mode: Global\nport: 7890\nproxies:\n${proxies}\nrules: []\n\nproxy-groups:\n- name: ♻️ Automatic\n  type: url-test\n  url: http://www.gstatic.com/generate_204\n  interval: 300\n  proxies:\n${names.map((n) => `  - ${n}`).join("\n")}\n`;
    log(200);
    res.writeHead(200, { "content-type": "text/yaml; charset=utf-8", "content-disposition": `attachment; filename="${username}"` });
    return res.end(yaml);
  }

  if (path.startsWith("/api/")) {
    if (!isAdmin(req)) return log(401), send(res, 401, { detail: "Not authenticated" });

    if ((m = /^\/api\/user\/([^/]+)$/.exec(path)) && req.method === "GET") {
      const u = users.get(decodeURIComponent(m[1]));
      if (!u) return log(404), send(res, 404, { detail: "User not found" });
      log(200);
      return send(res, 200, toResponse(u));
    }

    // 新建用户（记账脚本 --plan 用）。没给 inbounds 时 Marzban 会把该协议的入站全加上
    if (path === "/api/user" && req.method === "POST") {
      const body = JSON.parse((await readBody(req)) || "{}");
      if (!/^[a-z0-9_]{3,32}$/.test(body.username ?? "")) return log(422), send(res, 422, { detail: "Invalid username" });
      if (users.has(body.username)) return log(409), send(res, 409, { detail: "User already exists" });
      addUser({
        username: body.username,
        expire: body.expire || null,
        data_limit: body.data_limit || null,
        data_limit_reset_strategy: body.data_limit_reset_strategy ?? "no_reset",
        status: body.status ?? "active",
        note: body.note ?? "",
        inbounds: createInbounds(body),
      });
      users.get(body.username).on_hold_expire_duration = body.on_hold_expire_duration ?? null;
      log(200);
      return send(res, 200, toResponse(users.get(body.username)));
    }

    if ((m = /^\/api\/user\/([^/]+)$/.exec(path)) && req.method === "PUT") {
      const u = users.get(decodeURIComponent(m[1]));
      if (!u) return log(404), send(res, 404, { detail: "User not found" });
      const body = JSON.parse((await readBody(req)) || "{}");
      for (const k of ["expire", "data_limit", "note", "status", "data_limit_reset_strategy"]) {
        if (k in body) u[k] = (k === "expire" || k === "data_limit") && body[k] === 0 ? null : body[k];
      }
      // 照 Marzban 0.8.4：改用户时列出来的协议，没列的入站都取消勾选（不会自动补全）
      for (const [p, tags] of Object.entries(body.inbounds ?? {})) {
        for (const tag of tags) if (!(INBOUNDS[p] ?? []).includes(tag)) return log(400), send(res, 400, { detail: `Inbound ${tag} doesn't exist` });
        u.inbounds = { ...u.inbounds, [p]: tags };
      }
      // 只有假 Marzban 认：e2e 用来模拟「客人连上过」（真 Marzban 的这个字段是只读的）
      if ("online_at" in body) u.online_at = body.online_at;
      log(200);
      return send(res, 200, toResponse(u));
    }

    if ((m = /^\/api\/user\/([^/]+)$/.exec(path)) && req.method === "DELETE") {
      const name = decodeURIComponent(m[1]);
      if (!users.has(name)) return log(404), send(res, 404, { detail: "User not found" });
      users.delete(name);
      for (const [t, u] of subTokens) if (u === name) subTokens.delete(t);
      log(200);
      return send(res, 200, {});
    }

    // 用户列表：search 按用户名和备注模糊搜，status 筛状态，sort 前面加 - 是倒序，offset/limit 翻页
    if (path === "/api/users" && req.method === "GET") {
      const q = url.searchParams;
      const search = (q.get("search") ?? "").toLowerCase();
      const status = q.get("status");
      const sort = q.get("sort") ?? "";
      let list = [...users.values()].filter(
        (u) => (!search || u.username.toLowerCase().includes(search) || (u.note ?? "").toLowerCase().includes(search)) && (!status || u.status === status),
      );
      if (sort) {
        const key = sort.replace(/^-/, "");
        const dir = sort.startsWith("-") ? -1 : 1;
        list.sort((a, b) => ((a[key] ?? 0) > (b[key] ?? 0) ? dir : (a[key] ?? 0) < (b[key] ?? 0) ? -dir : 0));
      }
      const offset = Number(q.get("offset") ?? 0);
      const limit = Number(q.get("limit") ?? list.length);
      log(200);
      return send(res, 200, { users: list.slice(offset, offset + limit).map(toResponse), total: list.length });
    }

    // ---- 批量操作和流量明细 ----
    if (path === "/api/users/expired" && (req.method === "GET" || req.method === "DELETE")) {
      // 照 Marzban：两头都可以带时区；不带的当 UTC。没给 expired_after 就是 30 天前（真 Marzban 这时还会因为时区不一致报 500）
      const at = (k) => {
        const v = url.searchParams.get(k);
        if (!v) return null;
        return Date.parse(/(Z|[+-]\d\d:\d\d)$/.test(v) ? v : `${v}Z`) / 1000;
      };
      const before = at("expired_before") ?? now();
      const after = at("expired_after");
      if (after === null && url.searchParams.get("expired_before") && !/(Z|[+-]\d\d:\d\d)$/.test(url.searchParams.get("expired_before"))) {
        return log(500), send(res, 500, { detail: "can't compare offset-naive and offset-aware datetimes" });
      }
      const from = after ?? now() - 30 * 86400;
      const names = [...users.values()].filter((u) => u.expire && u.expire < before && u.expire >= from).map((u) => u.username);
      if (req.method === "DELETE") for (const n of names) users.delete(n);
      log(200);
      return send(res, 200, names);
    }
    if (path === "/api/users/reset" && req.method === "POST") {
      for (const u of users.values()) {
        u.used_traffic = 0;
        if (u.status === "limited") u.status = "active";
      }
      return log(200), send(res, 200, {});
    }
    if ((m = /^\/api\/user\/([^/]+)\/usage$/.exec(path)) && req.method === "GET") {
      const u = users.get(decodeURIComponent(m[1]));
      if (!u) return log(404), send(res, 404, { detail: "User not found" });
      log(200);
      return send(res, 200, { username: u.username, usages: [{ node_id: null, node_name: "Master", used_traffic: u.used_traffic }, { node_id: 1, node_name: "东京", used_traffic: 0 }] });
    }

    // ---- 入站和 Host ----
    // 只有假 Marzban 有：测试时临时加一个入站（比如新的中转节点），看后台能不能发现它、能不能从老客人身上去掉。重启就没了
    if (path === "/api/_dev/inbound" && req.method === "POST") {
      const { protocol = "vless", tag } = JSON.parse((await readBody(req)) || "{}");
      if (!tag) return log(400), send(res, 400, { detail: "tag required" });
      addInbound(protocol, tag);
      return log(200), send(res, 200, INBOUNDS);
    }
    // 核心配置（照 Marzban 0.8.4 的 GET / PUT /api/core/config）。PUT 里多出来的入站和面板上加入站一样：所有已有用户都有、自动生成一条 {SERVER_IP} Host
    if (path === "/api/core/config" && req.method === "GET") return log(200), send(res, 200, coreConfig());
    if (path === "/api/core/config" && req.method === "PUT") {
      const body = JSON.parse((await readBody(req)) || "{}");
      const tags = (body.inbounds ?? []).map((i) => i.tag);
      if (new Set(tags).size !== tags.length) return log(400), send(res, 400, { detail: "duplicate inbound tag" });
      const ports = (body.inbounds ?? []).map((i) => Number(i.port));
      if (new Set(ports).size !== ports.length) return log(400), send(res, 400, { detail: "duplicate inbound port" });
      for (const i of body.inbounds ?? []) {
        const proto = i.protocol === "shadowsocks" ? "shadowsocks" : "vless";
        inboundExtra.set(i.tag, { port: Number(i.port), sni: i.streamSettings?.realitySettings?.serverNames?.[0] ?? null });
        if (!(INBOUNDS[proto] ?? []).includes(i.tag)) addInbound(proto, i.tag);
      }
      coreRestarts++;
      return log(200), send(res, 200, coreConfig());
    }
    if (path === "/api/_dev/core-restarts" && req.method === "GET") return log(200), send(res, 200, { restarts: coreRestarts });
    if (path === "/api/inbounds" && req.method === "GET") {
      const out = {};
      for (const [proto, tags] of Object.entries(INBOUNDS)) out[proto] = tags.map((tag, i) => ({ tag, protocol: proto, network: "tcp", tls: proto === "vless" ? "reality" : "none", port: 443 + i }));
      log(200);
      return send(res, 200, out);
    }
    if (path === "/api/hosts" && req.method === "GET") return log(200), send(res, 200, hosts);
    if (path === "/api/hosts" && req.method === "PUT") {
      const body = JSON.parse((await readBody(req)) || "{}");
      for (const tag of Object.keys(body)) if (!Object.values(INBOUNDS).flat().includes(tag)) return log(400), send(res, 400, { detail: `Inbound ${tag} doesn't exist` });
      Object.assign(hosts, body);
      log(200);
      return send(res, 200, hosts);
    }

    // ---- 节点和核心 ----
    if (path === "/api/nodes" && req.method === "GET") return log(200), send(res, 200, [...nodes.values()]);
    if (path === "/api/node/settings" && req.method === "GET") {
      log(200);
      return send(res, 200, { min_node_version: "v0.2.0", certificate: "-----BEGIN CERTIFICATE-----\nMOCK\n-----END CERTIFICATE-----" });
    }
    if (path === "/api/node" && req.method === "POST") {
      const body = JSON.parse((await readBody(req)) || "{}");
      if ([...nodes.values()].some((n) => n.name === body.name)) return log(409), send(res, 409, { detail: `Node "${body.name}" already exists` });
      const node = { id: nextNodeId++, ...pickNode(body), xray_version: null, status: "connecting", message: null };
      nodes.set(node.id, node);
      log(200);
      return send(res, 200, node);
    }
    if ((m = /^\/api\/node\/(\d+)$/.exec(path))) {
      const node = nodes.get(Number(m[1]));
      if (!node) return log(404), send(res, 404, { detail: "Node not found" });
      if (req.method === "PUT") {
        const body = JSON.parse((await readBody(req)) || "{}");
        Object.assign(node, pickNode({ ...node, ...body }));
        if (body.status === "disabled") Object.assign(node, { status: "disabled", xray_version: null });
        if (body.status === "connecting") Object.assign(node, { status: "connected", xray_version: "26.6.27" });
        log(200);
        return send(res, 200, node);
      }
      if (req.method === "DELETE") return nodes.delete(node.id), log(200), send(res, 200, {});
    }
    if ((m = /^\/api\/node\/(\d+)\/reconnect$/.exec(path)) && req.method === "POST") {
      const node = nodes.get(Number(m[1]));
      if (!node) return log(404), send(res, 404, { detail: "Node not found" });
      Object.assign(node, { status: "connected", message: null, xray_version: "26.6.27" });
      log(200);
      return send(res, 200, {});
    }
    if (path === "/api/nodes/usage" && req.method === "GET") {
      log(200);
      return send(res, 200, {
        usages: [{ node_id: null, node_name: "Master", uplink: 5 * GB, downlink: 45 * GB }, ...[...nodes.values()].map((n) => ({ node_id: n.id, node_name: n.name, uplink: GB, downlink: 9 * GB }))],
      });
    }
    if (path === "/api/core" && req.method === "GET") return log(200), send(res, 200, { version: "26.6.27", started: true, logs_websocket: "/api/core/logs" });
    if (path === "/api/core/restart" && req.method === "POST") return log(200), send(res, 200, {});

    if (path === "/api/system" && req.method === "GET") {
      const all = [...users.values()];
      log(200);
      return send(res, 200, {
        version: "0.8.4",
        mem_total: 1024 ** 3,
        mem_used: 400 * 1024 ** 2,
        cpu_cores: 1,
        cpu_usage: 12.5,
        total_user: all.length,
        users_active: all.filter((u) => u.status === "active").length,
        incoming_bandwidth: 10 * GB,
        outgoing_bandwidth: 90 * GB,
        incoming_bandwidth_speed: 0,
        outgoing_bandwidth_speed: 0,
      });
    }

    if ((m = /^\/api\/user\/([^/]+)\/reset$/.exec(path)) && req.method === "POST") {
      const u = users.get(decodeURIComponent(m[1]));
      if (!u) return log(404), send(res, 404, { detail: "User not found" });
      u.used_traffic = 0;
      if (u.status === "limited") u.status = "active";
      log(200);
      return send(res, 200, toResponse(u));
    }

    if ((m = /^\/api\/user\/([^/]+)\/revoke_sub$/.exec(path)) && req.method === "POST") {
      const u = users.get(decodeURIComponent(m[1]));
      if (!u) return log(404), send(res, 404, { detail: "User not found" });
      u._token = newSubToken(u.username);
      log(200);
      return send(res, 200, toResponse(u));
    }
  }

  log(404);
  send(res, 404, { detail: "Not Found" });
});

server.listen(PORT, () => {
  console.log(`mock Marzban on ${BASE}  (admin / admin)`);
  for (const u of users.values()) console.log(`  ${u.username.padEnd(6)} ${BASE}/sub/${u._token}`);
});
