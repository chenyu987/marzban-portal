import type { TierId } from "@/lib/tiers";

// 「分档」页各组件共用：节点（入站 tag 和后台显示的城市名）、档位（名字、对应的套餐、现在多少个订阅）
export type NodeInfo = { tag: string; label: string | null };
export type TierInfo = { id: TierId; label: string; plans: string; users: number };
// 推送页的订阅列表：档位（没记套餐是 null）、套餐名、是谁（微信号或邮箱）、状态、现在勾着的节点
// trial：加速试用送的节点和到期时间（显示用的文字），没有就是 null
export type SubRow = { username: string; tier: TierId | null; plan: string | null; who: string | null; status: string; statusText: string; vless: string[]; trial: { tags: string[]; until: string } | null };
// 加速试用能送的节点（微林中转）：名字、试用版建到哪一步、试用版在客户端里的名字、
// 哪些档本来就有它（显示用的档位名）、中转落到哪个节点（名字）以及哪些档没有那个落地节点（试用会连不上）
export type TrialNode = {
  tag: string;
  label: string;
  copy: "none" | "pending" | "ready" | "off"; // off：活动结束、没人在试用，Host 停用了
  copyLabel: string;
  has: string[];
  landing: string | null;
  landingMissing: string[];
};
