// 各客户端的一键导入链接，前后端都能用。格式都还没在真机上验证过。
// 这个文件会进浏览器的 JS，不要 import site.config（会把整个配置打包进去）；要用站点信息就当参数传进来。
// name：导入后客户端里这条订阅叫什么（site.importName，没配就用品牌名）

// Shadowrocket：shadowrocket://add/sub://<订阅链接的 base64>?remark=<名字>
export function shadowrocketImport(url: string, name: string): string {
  return `shadowrocket://add/sub://${btoa(url)}?remark=${encodeURIComponent(name)}`;
}

// Shadowrocket 扫码：sub://<订阅链接的 base64>#<名字>。扫裸订阅链接会拿域名当名字。
// 2026-11-03 真机验证过；在订阅链接后面直接加 #名字 不行（名字有了，链接坏了）。Hiddify 不认这个格式，它扫 hiddifyImport 的链接
export function shadowrocketQr(url: string, name: string): string {
  return `sub://${btoa(url)}#${encodeURIComponent(name)}`;
}

// 续期后订阅链接不变，不刷新节点也照样能连（Marzban 到期时订阅照样下发同样的节点）；客户端里显示的到期时间要刷新订阅才更新
export const RENEW_REFRESH_HINT = {
  zh: "已经导入过的不用重新导入，打开客户端点击刷新按钮，到期时间就会更新",
  en: "No need to import again: open your app and tap the refresh button to see the new expiry date",
};

// Clash Verge Rev 注册了 clash:// 协议
export function clashVergeImport(url: string, name: string): string {
  return `clash://install-config?url=${encodeURIComponent(url)}&name=${encodeURIComponent(name)}`;
}

// Hiddify：hiddify://import/<订阅链接>#<名字>。也拿来生成给 Hiddify 扫的二维码（2026-11-03 真机验证过）
export function hiddifyImport(url: string, name: string): string {
  return `hiddify://import/${url}#${encodeURIComponent(name)}`;
}

// 分流规则：主流海外 AI 固定走节点，国内 AI、Steam 下载、局域网和国内网站直连，其余走节点。
// 面板的 Clash 模板（ops/scripts/clash-default.yml）里是同一份，改的时候两边一起改。
// 这里的 CLASH_RULES 给「下载 Clash 配置文件」用，也是教程里「自己加规则」复制的那份。
// Steam 下游戏的 CDN 直连（2026-11-18 客人反馈，一个游戏几十 G，走节点太费流量）。商店、登录、好友照常走节点
// 组名必须和 Marzban 默认 Clash 模板（app/templates/clash/default.yml）里的一字不差，
// 注意 ♻ 后面有一个看不见的 U+FE0F。面板换的自定义模板也保留了这个组
export const AUTO_GROUP = "♻️ Automatic";

// 主流海外 AI：ChatGPT、Claude、Gemini、Copilot、Grok、Perplexity、Meta AI、Mistral、Poe、Character.AI、Cursor、Hugging Face、Midjourney、Suno、ElevenLabs、Runway
export const AI_RULES = [
  "DOMAIN-SUFFIX,openai.com",
  "DOMAIN-SUFFIX,chatgpt.com",
  "DOMAIN-SUFFIX,oaistatic.com",
  "DOMAIN-SUFFIX,oaiusercontent.com",
  "DOMAIN-SUFFIX,sora.com",
  "DOMAIN-SUFFIX,anthropic.com",
  "DOMAIN-SUFFIX,claude.ai",
  "DOMAIN-SUFFIX,claude.com",
  "DOMAIN-SUFFIX,claudeusercontent.com",
  "DOMAIN-SUFFIX,gemini.google.com",
  "DOMAIN-SUFFIX,aistudio.google.com",
  "DOMAIN-SUFFIX,generativelanguage.googleapis.com",
  "DOMAIN-SUFFIX,notebooklm.google",
  "DOMAIN-SUFFIX,notebooklm.google.com",
  "DOMAIN-SUFFIX,deepmind.google",
  "DOMAIN-SUFFIX,deepmind.com",
  "DOMAIN-SUFFIX,copilot.microsoft.com",
  "DOMAIN,sydney.bing.com",
  "DOMAIN-SUFFIX,githubcopilot.com",
  "DOMAIN-SUFFIX,x.ai",
  "DOMAIN-SUFFIX,grok.com",
  "DOMAIN-SUFFIX,perplexity.ai",
  "DOMAIN-SUFFIX,pplx.ai",
  "DOMAIN-SUFFIX,meta.ai",
  "DOMAIN-SUFFIX,mistral.ai",
  "DOMAIN-SUFFIX,poe.com",
  "DOMAIN-SUFFIX,character.ai",
  "DOMAIN-SUFFIX,cursor.com",
  "DOMAIN-SUFFIX,cursor.sh",
  "DOMAIN-SUFFIX,huggingface.co",
  "DOMAIN-SUFFIX,midjourney.com",
  "DOMAIN-SUFFIX,suno.com",
  "DOMAIN-SUFFIX,elevenlabs.io",
  "DOMAIN-SUFFIX,runwayml.com",
];
// 国内 AI（DeepSeek、Kimi、豆包、通义、文心）和 Steam 下载：直连
export const DIRECT_RULES = [
  "DOMAIN-SUFFIX,deepseek.com",
  "DOMAIN-SUFFIX,kimi.com",
  "DOMAIN-SUFFIX,moonshot.cn",
  "DOMAIN-SUFFIX,doubao.com",
  "DOMAIN-SUFFIX,tongyi.aliyun.com",
  "DOMAIN-SUFFIX,yiyan.baidu.com",
  "DOMAIN-SUFFIX,steamcontent.com",
  "DOMAIN-SUFFIX,steampipe.akamaized.net",
  "DOMAIN,dl.steam.clngaa.com",
  "DOMAIN,st.dl.eccdnx.com",
  "DOMAIN,xz.pphimalayanrt.com",
];

export const CLASH_RULES = `rules:
${[
  ...AI_RULES.map((r) => `${r},${AUTO_GROUP}`),
  ...DIRECT_RULES.map((r) => `${r},DIRECT`),
  "IP-CIDR,127.0.0.0/8,DIRECT,no-resolve",
  "IP-CIDR,10.0.0.0/8,DIRECT,no-resolve",
  "IP-CIDR,172.16.0.0/12,DIRECT,no-resolve",
  "IP-CIDR,192.168.0.0/16,DIRECT,no-resolve",
  "GEOIP,CN,DIRECT",
  `MATCH,${AUTO_GROUP}`,
]
  .map((r) => `  - ${r}`)
  .join("\n")}
`;

// Shadowrocket 的订阅只带节点不带规则：常见问题里教客人建一个叫 AI 的分组，
// 再在配置文件「编辑纯文本」里把这段贴到 [Rule] 下面一行。和 Clash 用同一份 AI 名单
export const SHADOWROCKET_AI_GROUP = "AI";
export const SHADOWROCKET_AI_RULES = AI_RULES.map((r) => `${r},${SHADOWROCKET_AI_GROUP}`).join("\n");


export type Platform = "ios" | "mac" | "windows" | "android";

// 订阅页上那个大的「一键导入」按钮给哪个 App：和安装教程一致，iPhone 用 Shadowrocket，Mac 和 Windows 用 Clash Verge，
// 安卓用 Hiddify。看不出是什么设备（比如 Linux）就给 Shadowrocket（大部分客人用 iPhone）
export type ImportApp = "shadowrocket" | "clash" | "hiddify";
export function primaryApp(platform: Platform | null): ImportApp {
  if (platform === "mac" || platform === "windows") return "clash";
  if (platform === "android") return "hiddify";
  return "shadowrocket";
}

export function detectPlatform(ua: string): Platform | null {
  if (/iPhone|iPad|iPod/.test(ua)) return "ios";
  if (/Android/.test(ua)) return "android";
  if (/Windows/.test(ua)) return "windows";
  if (/Macintosh/.test(ua)) return "mac";
  return null;
}
