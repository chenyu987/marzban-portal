import Link from "next/link";
import CustomerNav from "../../CustomerNav";
import ContactSupport from "../../ContactSupport";
import { requireCustomer } from "@/lib/session";
import { getT } from "@/lib/lang";
import { site } from "@/site.config";

// 注册美区 Apple ID：iPhone 装 Hiddify / Shadowrocket 都要（国区 App Store 搜不到）。
// 走的是「只在 App Store 里登录」的路子：iCloud（照片、通讯录、备份）留在原来的账号上，不受影响。
// 账号在网页上注册（account.apple.com，手机、电脑都行；开着 VPN 会 502，维护人 2026-12-02 试过）：在 iPhone 上新建，地区默认跟着当前的 App Store（国区），选不了美国（维护人 2026-12-02 指出）。
// 网页注册好再到 iPhone 的 App Store 登录，直接就能搜 Hiddify 下载，不用补全信息、不用绑卡（维护人 2026-12-02 试过）。截图是维护人 2026-12-02 在 iPhone 上截的网页注册页，Apple 的界面和叫法隔一两个大版本会变（iOS 18 起 Apple ID 改叫 Apple 账户），变了改这里。
// 要登录才能看，和安装教程一样

function Steps({ children }: { children: React.ReactNode }) {
  return <ol className="list-decimal space-y-4 pl-5">{children}</ol>;
}

const APPLE_ACCOUNT = "https://account.apple.com/";

function Ext({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="link link-primary">
      {children}
    </a>
  );
}

// 截图在 public/site/tutorial/ 下（本站专属，不同步到公开仓库），和安装教程一样 site.tutorialShots 关掉就不显示
function Shot({ name, alt }: { name: string; alt: string }) {
  if (!site.tutorialShots) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={`/site/tutorial/${name}.webp`} alt={alt} loading="lazy" className="mt-2 w-full max-w-xs rounded-box border border-base-300" />
  );
}

function Tip({ children }: { children: React.ReactNode }) {
  return <div className="mt-1 text-sm text-base-content/70">{children}</div>;
}

export default async function AppleIdPage() {
  await requireCustomer();
  const { t, lang } = await getT();
  const zh = lang === "zh";

  return (
    <div className="mx-auto max-w-2xl px-4 pb-16">
      <CustomerNav />

      <div className="mt-4 text-sm">
        <Link href="/tutorial" className="link link-primary">
          {t("← 回到安装教程", "← Back to setup guide")}
        </Link>
      </div>
      <h1 className="mt-2 mb-4 text-2xl font-bold">{t("注册美区 Apple ID", "Create a US Apple ID")}</h1>

      <div className="card bg-base-100 shadow-sm">
        <div className="card-body">
          <h2 className="card-title">{t("开始前准备", "Before you start")}</h2>
          <ul className="list-disc space-y-2 pl-5">
            <li>
              {t(
                "一个没注册过 Apple ID 的邮箱（QQ 邮箱、163、Gmail 都行）。已经绑过国区 Apple ID 的邮箱不能再用。",
                "An email address that has never been used for an Apple ID.",
              )}
            </li>
            <li>{t("你自己的手机号（国内 +86 的号码就行），用来收验证码。", "Your phone number, to receive a verification code.")}</li>
            <li>{t("一个浏览器（手机的 Safari、电脑都行）和你的 iPhone。", "A web browser (Safari on your phone or a computer) and your iPhone.")}</li>
            <li>{t("大约 10 分钟。全程免费，不用绑银行卡。", "About 10 minutes. It's free and needs no bank card.")}</li>
          </ul>
          <div className="mt-2 rounded-box bg-base-200 p-3 text-sm">
            {zh ? (
              <>
                <b>放心</b>：美区账号<b>只登录在 App Store</b> 里，「设置」最上面的 Apple 账户（iCloud）不用动，照片、通讯录、微信聊天备份都还在原来的账号上，不会丢。
              </>
            ) : (
              <>
                <b>Don&apos;t worry</b>: you only sign in to the <b>App Store</b> with the new account. Your iCloud account at the top of Settings
                stays as it is, with your photos and contacts.
              </>
            )}
          </div>
        </div>
      </div>

      <div className="card mt-4 bg-base-100 shadow-sm">
        <div className="card-body">
          <h2 className="card-title">{t("第一步：在网页上注册", "Part 1: Sign up on the web")}</h2>
          <p className="text-sm text-base-content/70">
            {t(
              "要在网页上注册：在 iPhone 上新建账号，地区会默认跟着你现在的 App Store（国区），选不了美国。手机的 Safari、电脑的浏览器都行。已经开着 VPN 的先关掉，开着 VPN 打开会报错（502 Bad Gateway）。",
              "Sign up on the web: an account created on the iPhone uses your current App Store region, so you can't pick the US there. Safari on your phone or any computer browser works. Turn off any VPN first: with a VPN on, the page shows an error (502 Bad Gateway).",
            )}
          </p>
          <Steps>
            <li>
              {zh ? (
                <>
                  <b>打开注册页</b>：用浏览器打开 <Ext href={APPLE_ACCOUNT}>account.apple.com</Ext>，点「创建你的 Apple 账户」（英文页面是 Create Your Apple Account）。
                </>
              ) : (
                <>
                  <b>Open the sign-up page</b>: go to <Ext href={APPLE_ACCOUNT}>account.apple.com</Ext> and click Create Your Apple Account.
                </>
              )}
            </li>
            <li>
              {zh ? (
                <>
                  <b>名字、地区、生日</b>：名字用拼音（First Name 填名，Last Name 填姓）。<b>Country/Region（国家或地区）一定要选 United States（美国）</b>，这一步最要紧，选错了就是国区账号，要重新注册。生日（Birthday）填真实的，要满 18 岁。
                </>
              ) : (
                <>
                  <b>Name, region, birthday</b>: enter your name. <b>Country/Region must be United States</b>: this is the key step, get it
                  wrong and you&apos;ll have to start over. Enter your real birthday (you must be 18 or older).
                </>
              )}
              <Shot name="appleid-country" alt={t("Country/Region 选 United States", "Country/Region set to United States")} />
            </li>
            <li>
              {zh ? (
                <>
                  <b>邮箱、密码</b>：邮箱填没注册过 Apple ID 的那个，Password 和 Confirm Password 填同一个密码。
                </>
              ) : (
                <>
                  <b>Email and password</b>: use an email that has never been used for an Apple ID, and enter the same password twice.
                </>
              )}
              <Tip>
                {t(
                  "密码要 8 位以上，有大写字母、小写字母和数字。邮箱和密码记下来，等会儿在 iPhone 上登录、以后更新 App 都要用。",
                  "The password needs 8+ characters with upper and lower case letters and a number. Write the email and password down: you'll need them on your iPhone and to update apps.",
                )}
              </Tip>
            </li>
            <li>
              {zh ? (
                <>
                  <b>手机号</b>：<b>用中国大陆的手机号就行</b>，美国账号不需要美国号码。Country Options 选 <b>+86 (China mainland)</b>，再在 Phone Number 填你的号码，用来收验证码。
                </>
              ) : (
                <>
                  <b>Phone number</b>: your own number is fine; a US account doesn&apos;t need a US number. Choose your country code under Country
                  Options and enter your number.
                </>
              )}
              <Shot name="appleid-phone" alt={t("手机号区号选 +86 中国大陆", "Phone country code set to +86 China mainland")} />
              <Tip>
                {t(
                  "下面 Announcements 等几个勾是订阅 Apple 的推广邮件，可以取消，不影响注册。填完点最下面的 Continue。",
                  "The checkboxes below (Announcements and so on) are Apple marketing emails; you can untick them. Then tap Continue at the bottom.",
                )}
              </Tip>
            </li>
            <li>
              {zh ? (
                <>
                  <b>验证</b>：填上 Apple 发到邮箱和手机的两个验证码，注册就完成了。
                </>
              ) : (
                <>
                  <b>Verify</b>: enter the codes Apple sends to your email and phone. Your account is ready.
                </>
              )}
              <Tip>{t("收不到邮件就看看垃圾箱。", "Check your spam folder if the email doesn't arrive.")}</Tip>
            </li>
          </Steps>
        </div>
      </div>

      <div className="card mt-4 bg-base-100 shadow-sm">
        <div className="card-body">
          <h2 className="card-title">{t("第二步：在 iPhone 的 App Store 登录", "Part 2: Sign in to the App Store on your iPhone")}</h2>
          <Steps>
            <li>
              {zh ? (
                <>
                  <b>退出 App Store 里的账号</b>：打开「设置」→ 点最上面你的名字 →「媒体与购买项目」→「退出登录」。
                </>
              ) : (
                <>
                  <b>Sign out of the App Store</b>: open Settings → tap your name at the top → Media &amp; Purchases → Sign Out.
                </>
              )}
              <Tip>
                {t(
                  "只退出「媒体与购买项目」，千万不要点页面最下面那个红色的「退出登录」，那个会退出 iCloud。",
                  "Only sign out of Media & Purchases. Don't tap the red Sign Out at the bottom of the page: that signs you out of iCloud.",
                )}
              </Tip>
            </li>
            <li>
              {zh ? (
                <>
                  <b>登录美区账号</b>：打开 App Store → 点右上角的头像 → 用刚注册的邮箱和密码登录。
                </>
              ) : (
                <>
                  <b>Sign in with the US account</b>: open the App Store → tap the profile icon in the top-right → sign in with the email and
                  password you just created.
                </>
              )}
            </li>
            <li>
              {zh ? (
                <>
                  <b>下载 App</b>：在 App Store 搜索「Hiddify」，点「获取」安装。然后回到 <Link href="/tutorial" className="link link-primary">安装教程</Link> 接着导入订阅。
                </>
              ) : (
                <>
                  <b>Get the app</b>: search the App Store for &quot;Hiddify&quot; and tap Get. Then go back to the{" "}
                  <Link href="/tutorial" className="link link-primary">
                    setup guide
                  </Link>{" "}
                  to import your subscription.
                </>
              )}
            </li>
          </Steps>
        </div>
      </div>

      <div className="card mt-4 bg-base-100 shadow-sm">
        <div className="card-body">
          <h2 className="card-title">{t("装好以后", "After installing")}</h2>
          <ul className="list-disc space-y-2 pl-5">
            <li>
              {t(
                "想换回国区账号也可以（同样在「媒体与购买项目」里退出、再登录国区账号）。已经装好的 Hiddify 照常能用，只是更新它时要换回美区账号。",
                "You can switch back to your usual App Store account the same way. Hiddify keeps working; you only need the US account to update it.",
              )}
            </li>
            <li>
              {t(
                "不要拿美区账号登录「设置」最上面的 iCloud，也不要开「家人共享」。",
                "Don't use the US account for iCloud at the top of Settings or for Family Sharing.",
              )}
            </li>
            <li>
              {t(
                "为什么装 Hiddify 不装小火箭：小火箭要花 $2.99 买，美区账号想付钱必须先绑定信用卡、提交审核，通过了才能买，又慢又不一定能过。Hiddify 免费，不用绑卡，用起来一样。",
                "Why Hiddify and not Shadowrocket: Shadowrocket costs $2.99, and paying with a US Apple ID means adding a credit card and waiting for a review, which is slow and may not be approved. Hiddify is free, needs no card, and works just as well.",
              )}
            </li>
          </ul>
        </div>
      </div>

      <div className="card mt-4 bg-base-100 shadow-sm">
        <div className="card-body">
          <h2 className="card-title">{t("卡住了？", "Stuck?")}</h2>
          <p className="text-sm text-base-content/70">
            {t(
              "网页显示「502 Bad Gateway」：关掉 VPN 再打开。提示「无法创建账户」：换个浏览器或换个时间再试。别的步骤对不上，就联系客服帮你。",
              "If the website shows 502 Bad Gateway, turn off your VPN and reload. If it says the account can't be created, try another browser or try again later. If a step doesn't match, contact support.",
            )}
          </p>
          <ContactSupport className="mt-2" />
        </div>
      </div>
    </div>
  );
}
