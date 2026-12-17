// 常见问题的答案：首页和安装教程底部共用。有 steps 的一步一段文字，下面跟要复制的内容和截图
import CopyText from "./CopyText";

type Step = { text: string; img?: string; copy?: string };

export default function FaqAnswer({ a, steps, shots }: { a: string; steps?: Step[]; shots: boolean }) {
  if (!steps?.length) return <>{a}</>;
  return (
    <div className="flex flex-col gap-3">
      <p>{a}</p>
      {steps.map((s, i) => (
        <div key={i}>
          <p>{s.text}</p>
          {s.copy && <CopyText text={s.copy} />}
          {shots && s.img && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={`/site/tutorial/${s.img}.webp`}
              alt={s.text}
              loading="lazy"
              className="mt-2 w-full max-w-60 rounded-box border border-base-300"
            />
          )}
        </div>
      ))}
    </div>
  );
}
