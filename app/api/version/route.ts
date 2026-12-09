// 线上当前部署的版本号。后台页面隔一阵问一次，和自己打开时的版本号对比，不一样就提示更新
export const dynamic = "force-dynamic";

export function GET() {
  return Response.json({ v: process.env.BUILD_ID ?? "" }, { headers: { "cache-control": "no-store" } });
}
