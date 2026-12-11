import { redirect } from "next/navigation";

// 后台首页就是「订阅」页（最常用）。订单在 /admin/orders；以前收藏的 /admin?view=… 订单链接照样带过去
export default async function AdminHome({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  if (sp.view !== undefined) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(sp)) for (const x of [v ?? []].flat()) qs.append(k, x);
    redirect(`/admin/orders?${qs}`);
  }
  redirect("/admin/users");
}
