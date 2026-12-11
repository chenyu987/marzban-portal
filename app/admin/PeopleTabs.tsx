import { getT } from "@/lib/lang";
import { Tabs } from "./ui";

// 「订阅」和「客人」合在导航的同一个入口里：订阅 = Marzban 用户（能连节点的账号，老客人只有这个），
// 客人 = 网站账号（余额、订单、推荐）。两页顶上都放这排标签，互相一点就切过去
export default async function PeopleTabs({ active }: { active: "subs" | "customers" }) {
  const { t } = await getT();
  return (
    <Tabs
      tabs={[
        { href: "/admin/users", label: t("订阅（能连节点的账号）", "Subscriptions (proxy accounts)"), active: active === "subs" },
        { href: "/admin/customers", label: t("客人（网站账号）", "Customers (site accounts)"), active: active === "customers" },
      ]}
    />
  );
}
