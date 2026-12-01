// 按套餐在 Marzban 上新开或续期一个用户，并且在出错时说清楚「Marzban 到底改没改」。
// 网页兑换码和命令行记账共用。不直接调 Marzban，由调用方传入 ops（网页用 lib/marzban.ts，脚本用自己的 fetch），
// 这样也方便单元测试（provision.test.ts）。
//
// 为什么要这样：写 Marzban 的请求可能「其实成功了，但响应没回来」。这时如果当成失败、把兑换码放回去，
// 客人再试一次就会多开一个用户、或者多续一次期。所以写请求一旦发出去：
//   - 能确认没改 → retry：调用方可以放回兑换码，让客人重试
//   - 能确认改了 → done：照常记账
//   - 确认不了   → stuck：兑换码不放回，交给管理员核对
import type { Plan } from "../site.config.example";
// 带 .ts 后缀：命令行脚本用 node 直接跑这个文件
import { changePlanBody, newUserBody, renewUserBody } from "./plans.ts";
import type { InboundPlan } from "./tiers.ts";

export type ProvisionUser = {
  username: string;
  expire: number | null;
  note?: string | null;
  inbounds?: Record<string, string[]>;
};

export type ProvisionOps = {
  // 查不到返回 null；网络或别的错误直接抛出
  findUser: (username: string) => Promise<ProvisionUser | null>;
  createUser: (body: ReturnType<typeof newUserBody>) => Promise<ProvisionUser>;
  modifyUser: (username: string, body: ReturnType<typeof renewUserBody> | ReturnType<typeof changePlanBody>) => Promise<ProvisionUser>;
  resetUsage: (username: string) => Promise<unknown>;
  // 分档用：这次该勾哪些入站、送不送加速试用（lib/tiers.ts 的 makeInboundPlanner）。不传或返回 undefined 就不分档，入站不动。
  // current 是续期 / 升级前的用户，新开时 null
  inbounds?: (plan: Plan, current: ProvisionUser | null) => Promise<InboundPlan | undefined>;
};

// 这个套餐该勾的入站（不分档时 undefined）。在写 Marzban 之前算，出错时 Marzban 还没动过
async function inboundsFor(ops: ProvisionOps, plan: Plan, current: ProvisionUser | null): Promise<InboundPlan | undefined> {
  return ops.inbounds ? ops.inbounds(plan, current) : undefined;
}

// 送了加速试用时带上，调用方记进 marzban_users（到期由定时任务去掉）
const trialOf = (p: InboundPlan | undefined) => (p?.trial.length && p.trialUntil ? { trial: { tags: p.trial, until: p.trialUntil, campaign: p.trialCampaign ?? 0 } } : {});

export type ProvisionResult =
  // Marzban 已经开通/续期好了。warning：主要的改动成功了，但有附带的步骤没做成（比如流量清零），要告诉管理员
  | { kind: "done"; username: string; expire: number | null; warning?: string; trial?: { tags: string[]; until: number; campaign: number } }
  // Marzban 什么都没改，可以放回兑换码让客人重试
  | { kind: "retry"; reason: string }
  // Marzban 可能已经改了，不能放回兑换码，要管理员核对
  | { kind: "stuck"; username: string; reason: string };

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

// 新开一个用户。username 由调用方挑好（要确认 Marzban 上没有同名用户）
export async function provisionNew(ops: ProvisionOps, username: string, plan: Plan, now: number): Promise<ProvisionResult> {
  let ib: InboundPlan | undefined;
  try {
    ib = await inboundsFor(ops, plan, null);
  } catch (e) {
    return { kind: "retry", reason: `查 Marzban 入站失败，还没新建 ${username}：${errText(e)}` };
  }
  try {
    const u = await ops.createUser(newUserBody(username, plan, now, ib?.vless));
    // 用户建出来了但一个入站都没勾，客人导入后看不到节点。不能当成功，也不能放回兑换码（用户已经建了）
    if (u.inbounds && !u.inbounds.vless?.length) {
      return { kind: "stuck", username, reason: `新建的 ${username} 没有勾上任何 VLESS 入站，客人连不上。去面板给它勾上全部入站` };
    }
    return { kind: "done", username, expire: u.expire, ...trialOf(ib) };
  } catch (e) {
    // 请求可能其实成功了：查一下这个用户在不在
    let existing: ProvisionUser | null;
    try {
      existing = await ops.findUser(username);
    } catch (e2) {
      return { kind: "stuck", username, reason: `新建 ${username} 出错（${errText(e)}），之后也查不到它在不在（${errText(e2)}）` };
    }
    if (existing) return { kind: "done", username, expire: existing.expire, ...trialOf(ib) };
    return { kind: "retry", reason: `新建 ${username} 失败：${errText(e)}` };
  }
}

// 续期已有用户。current 是续期前从 Marzban 查到的用户（续期从它的到期时间往后加）
export async function provisionRenew(
  ops: ProvisionOps,
  current: ProvisionUser,
  plan: Plan,
  now: number,
): Promise<ProvisionResult> {
  const { username } = current;
  let ib: InboundPlan | undefined;
  try {
    ib = await inboundsFor(ops, plan, current);
  } catch (e) {
    return { kind: "retry", reason: `查 Marzban 入站失败，还没续期 ${username}：${errText(e)}` };
  }
  const body = renewUserBody(current, plan, now, ib?.vless);
  let expire: number | null;
  try {
    expire = (await ops.modifyUser(username, body)).expire;
  } catch (e) {
    // 请求可能其实成功了：再查一次，看到期时间变没变
    let after: ProvisionUser | null;
    try {
      after = await ops.findUser(username);
    } catch (e2) {
      return { kind: "stuck", username, reason: `续期 ${username} 出错（${errText(e)}），之后也查不到它现在的状态（${errText(e2)}）` };
    }
    if (after && after.expire === body.expire) {
      expire = after.expire;
    } else if (after && after.expire === current.expire) {
      return { kind: "retry", reason: `续期 ${username} 失败：${errText(e)}` };
    } else {
      return { kind: "stuck", username, reason: `续期 ${username} 出错（${errText(e)}），之后到期时间对不上，需要人工核对` };
    }
  }

  // 到期时间已经续上了，流量清零失败也不能再放回兑换码，只提醒管理员补一下
  try {
    await ops.resetUsage(username);
    return { kind: "done", username, expire, ...trialOf(ib) };
  } catch (e) {
    return { kind: "done", username, expire, warning: `已续期，但已用流量没能清零：${errText(e)}`, ...trialOf(ib) };
  }
}

// 升级套餐：到期时间不变，只按新套餐改流量、设备数（备注 ip=N）和入站。
// 改套餐重复做一遍结果一样，所以出错时只要看备注：已经是新的 → 当成功；还是原来的 → 没改，可以重试；都不是 → 交给管理员
export async function provisionUpgrade(ops: ProvisionOps, current: ProvisionUser, plan: Plan): Promise<ProvisionResult> {
  const { username } = current;
  let ib: InboundPlan | undefined;
  try {
    ib = await inboundsFor(ops, plan, current);
  } catch (e) {
    return { kind: "retry", reason: `查 Marzban 入站失败，还没升级 ${username}：${errText(e)}` };
  }
  const body = changePlanBody(current, plan, ib?.vless);
  try {
    await ops.modifyUser(username, body);
    return { kind: "done", username, expire: current.expire, ...trialOf(ib) };
  } catch (e) {
    let after: ProvisionUser | null;
    try {
      after = await ops.findUser(username);
    } catch (e2) {
      return { kind: "stuck", username, reason: `升级 ${username} 出错（${errText(e)}），之后也查不到它现在的状态（${errText(e2)}）` };
    }
    if (after && (after.note ?? "") === body.note) return { kind: "done", username, expire: after.expire, ...trialOf(ib) };
    if (after && (after.note ?? "") === (current.note ?? "")) return { kind: "retry", reason: `升级 ${username} 失败：${errText(e)}` };
    return { kind: "stuck", username, reason: `升级 ${username} 出错（${errText(e)}），之后备注对不上，需要人工核对` };
  }
}
