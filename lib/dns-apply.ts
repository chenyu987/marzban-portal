// 真的去改节点域名的 A 记录：后台「切到备用机」按钮和自动切换（lib/failover-run.ts）共用。只在服务器端用
import { logAdmin } from "./admin";
import { getRecord, setRecordIp } from "./cloudflare-dns";
import { inZone, switchable, type DnsZoneConfig } from "./dns-switch";
import { roleFor, roleText, type StandbyRole } from "./standby";
import { lineState, standbyConfig, standbyIp } from "./standby-state";

export type SwitchResult =
  | { ok: true; name: string; before: string; standby: { name: string; role: StandbyRole | null } | null }
  // not-switchable：不是这个域名下的灰色云朵 A 记录；same：已经是这个 IP；changed：记录在这期间被别人改了；standby：备用机会同时顶替两个节点
  | { error: "not-switchable" | "same" | "changed" | "standby"; name?: string; detail?: string };

// 现取记录、核对、算备用机角色、改 IP、记操作日志。Cloudflare / Marzban 出错直接抛，调用的地方自己接
// expect：调用方以为它现在指向的 IP（自动切换用），对不上就不改，免得盖掉刚刚有人手动改的结果
export async function switchDnsRecord(
  zone: DnsZoneConfig,
  recordId: string,
  ip: string,
  actor: { id: number | null; email: string },
  opts: { expect?: string; note?: string } = {},
): Promise<SwitchResult> {
  const r = await getRecord(zone, recordId);
  if (!inZone(r.name, zone.zone) || !switchable(r)) return { error: "not-switchable" };
  if (r.content === ip) return { error: "same", name: r.name };
  if (opts.expect !== undefined && r.content !== opts.expect) return { error: "changed", name: r.name, detail: r.content };
  // 新 IP 是备用机：先按「切过去以后」算它该顶替谁，一台备用机同时被两个不同的节点指着就不让切
  let standby: { name: string; role: StandbyRole | null } | null = null;
  const sb = standbyConfig();
  if (!("error" in sb) && sb.standbys.length) {
    const state = await lineState();
    const hit = sb.standbys.find((s) => standbyIp(s.name, state.nodes) === ip);
    if (hit) {
      const after = state.records.map((x) => (x.id === r.id ? { ...x, content: ip } : x));
      const role = roleFor(ip, after, state.hosts, state.inbounds);
      if ("error" in role) return { error: "standby", name: hit.name, detail: role.error };
      standby = { name: hit.name, role: role.role };
    }
  }
  await setRecordIp(zone, recordId, ip);
  await logAdmin(
    actor,
    "dns.switch",
    r.name,
    `${r.content} → ${ip}${standby ? `（备用机 ${standby.name}，${roleText(standby.role)}）` : ""}${opts.note ? `｜${opts.note}` : ""}`,
  );
  return { ok: true, name: r.name, before: r.content, standby };
}
