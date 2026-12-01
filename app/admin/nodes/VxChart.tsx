"use client";

// 微林监测图表弹窗：上面选时间（3 小时～90 天），下面两张图：延迟（平均 / 最低 / 最高）和丢包率。
// 和微林后台的图表一样的数据（vxping_chart），点开或换时间时现取。图是手画的 SVG，鼠标移上去看那个时间点的数
import { useEffect, useRef, useState } from "react";
import { niceMax, VX_RANGES, type VxChart, type VxMon } from "@/lib/vx-monitor";
import { useT } from "../../LangContext";
import { adminVxChart } from "./vx-actions";

const PAD = { l: 44, r: 12, t: 20, b: 22 };

type Series = { key: string; label: string; color: string; dash?: boolean; values: (number | null)[] };

// top：纵轴上限（几栏一起比的时候用同一个），不给就按自己的数算
function LineChart({ time, series, unit, floor, top: fixedTop, hover, setHover, testid }: { time: string[]; series: Series[]; unit: string; floor: number; top?: number; hover: number | null; setHover: (i: number | null) => void; testid: string }) {
  // 按实际显示宽度画（手机上字不会跟着缩小），宽度变了重画
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(640);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(240, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const H = W < 480 ? 150 : 180;
  const n = time.length;
  const top = fixedTop ?? niceMax(series.flatMap((s) => s.values), floor);
  const x = (i: number) => PAD.l + (n <= 1 ? 0 : (i / (n - 1)) * (W - PAD.l - PAD.r));
  const y = (v: number) => PAD.t + (1 - v / top) * (H - PAD.t - PAD.b);
  const path = (vals: (number | null)[]) => {
    let d = "";
    let pen = false;
    vals.forEach((v, i) => {
      if (v === null) return void (pen = false);
      d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  };
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((k) => top * k);
  const tick = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));
  // 横轴标几个时间看宽度（每个大约占 110 像素），最多 5 个
  const step = Math.max(1, Math.ceil(n / Math.min(5, Math.max(2, Math.floor(W / 110)))));
  const xLabels = time.map((t, i) => ({ t, i })).filter(({ i }) => i % step === 0);
  const svg = useRef<SVGSVGElement>(null);
  const onMove = (e: React.PointerEvent) => {
    const r = svg.current?.getBoundingClientRect();
    if (!r || n === 0) return;
    const px = ((e.clientX - r.left) / r.width) * W;
    const i = Math.round(((px - PAD.l) / (W - PAD.l - PAD.r)) * (n - 1));
    setHover(Math.min(n - 1, Math.max(0, i)));
  };
  return (
    <div ref={box} className="w-full">
    <svg ref={svg} width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="block touch-none select-none" onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setHover(null)} data-testid={testid} role="img">
      {ticks.map((v) => (
        <g key={v}>
          <line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} stroke="currentColor" strokeOpacity={0.1} strokeDasharray={v ? "3 3" : undefined} />
          <text x={PAD.l - 6} y={y(v) + 3.5} textAnchor="end" fontSize={10} fill="currentColor" fillOpacity={0.55}>
            {tick(v)}
          </text>
        </g>
      ))}
      <text x={PAD.l - 6} y={10} textAnchor="end" fontSize={10} fill="currentColor" fillOpacity={0.55}>
        {unit}
      </text>
      {xLabels.map(({ t, i }) => (
        <text key={i} x={x(i)} y={H - 6} textAnchor={i === 0 ? "start" : "middle"} fontSize={10} fill="currentColor" fillOpacity={0.55}>
          {t}
        </text>
      ))}
      {series.map((s) => (
        <path key={s.key} d={path(s.values)} fill="none" stroke={s.color} strokeWidth={s.dash ? 1.5 : 2} strokeDasharray={s.dash ? "5 4" : undefined} strokeLinejoin="round" strokeLinecap="round" />
      ))}
      {hover !== null && hover < n && (
        <g>
          <line x1={x(hover)} x2={x(hover)} y1={PAD.t} y2={H - PAD.b} stroke="currentColor" strokeOpacity={0.3} />
          {series.map((s) => (s.values[hover] === null ? null : <circle key={s.key} cx={x(hover)} cy={y(s.values[hover] as number)} r={3} fill={s.color} />))}
        </g>
      )}
    </svg>
    </div>
  );
}

function Legend({ series, hover, unit }: { series: Series[]; hover: number | null; unit: string }) {
  return (
    <div className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs">
      {series.map((s) => {
        const v = hover === null ? null : s.values[hover];
        return (
          <span key={s.key} className="flex items-center gap-1.5">
            <svg width="18" height="6" aria-hidden>
              <line x1="0" x2="18" y1="3" y2="3" stroke={s.color} strokeWidth="2" strokeDasharray={s.dash ? "4 3" : undefined} />
            </svg>
            {s.label}
            {hover !== null && <b>{v === null || v === undefined ? "-" : `${Math.round(v)}${unit}`}</b>}
          </span>
        );
      })}
    </div>
  );
}

// 一条线路（电信 / 联通）的一栏：标题、延迟图、丢包图。鼠标位置各栏自己管
// tops：几栏共用的纵轴上限（延迟、丢包），电信和联通放一起比才看得准
function LinePanel({ title, result, loading, tops }: { title: string; result?: { chart?: VxChart; error?: string }; loading: boolean; tops: { delay: number; loss: number } }) {
  const t = useT();
  const [hover, setHover] = useState<number | null>(null);
  const c = loading ? undefined : result?.chart;
  useEffect(() => setHover(null), [c]);
  const delay: Series[] = c
    ? [
        { key: "avg", label: t("平均", "Avg"), color: "var(--color-info)", values: c.avg },
        { key: "min", label: t("最低", "Min"), color: "var(--color-success)", dash: true, values: c.min },
        { key: "max", label: t("最高", "Max"), color: "var(--color-warning)", dash: true, values: c.max },
      ]
    : [];
  const loss: Series[] = c ? [{ key: "lost", label: t("丢包", "Loss"), color: "var(--color-error)", values: c.lost }] : [];
  return (
    <section className="flex min-w-0 flex-col gap-2 rounded-box border border-base-200 p-3" data-testid="vx-line">
      <div className="flex items-baseline justify-between gap-2">
        <h4 className="font-bold">{title}</h4>
        {hover !== null && c && <span className="text-xs text-base-content/60">{c.time[hover]}</span>}
      </div>
      {loading ? (
        <div className="flex h-72 items-center justify-center">
          <span className="loading loading-spinner" />
        </div>
      ) : result?.error ? (
        <div role="alert" className="alert alert-error alert-soft text-sm">
          {result.error}
        </div>
      ) : c && c.time.length === 0 ? (
        <p className="py-16 text-center text-sm text-base-content/60">{t("这段时间没有数据", "No data for this period")}</p>
      ) : c ? (
        <>
          <div className="text-sm text-base-content/70">{t("延迟", "Latency")}</div>
          <LineChart time={c.time} series={delay} unit="ms" floor={100} top={tops.delay} hover={hover} setHover={setHover} testid="vx-chart-delay" />
          <Legend series={delay} hover={hover} unit="ms" />
          <div className="mt-2 text-sm text-base-content/70">{t("丢包率", "Packet loss")}</div>
          <LineChart time={c.time} series={loss} unit="%" floor={10} top={tops.loss} hover={hover} setHover={setHover} testid="vx-chart-loss" />
          <Legend series={loss} hover={hover} unit="%" />
        </>
      ) : null}
    </section>
  );
}

// mons：这个节点（或这条加速线路）的几条监测（电信、联通…），每条一栏分开画：电脑上并排，手机上上下排
export function VxChartDialog({ mons, onClose }: { mons: VxMon[]; onClose: () => void }) {
  const t = useT();
  const lineName = (m: VxMon) => (m.line === m.name ? m.name : t(m.line, ({ 电信: "Telecom", 联通: "Unicom", 移动: "Mobile" } as Record<string, string>)[m.line] ?? m.line));
  const [rt, setRt] = useState(2);
  // 每条线路各取各的，哪条先回来先画哪条
  const [data, setData] = useState<{ rt: number; by: Record<number, { chart?: VxChart; error?: string }> }>({ rt: -1, by: {} });
  const dialog = useRef<HTMLDialogElement>(null);
  const ids = mons.map((m) => m.id).join(",");

  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  useEffect(() => {
    let live = true;
    setData({ rt, by: {} });
    for (const m of mons) {
      adminVxChart(m.id, rt)
        .then((r) => r)
        .catch((e) => ({ error: String(e) }))
        .then((r) => live && setData((d) => (d.rt === rt ? { rt, by: { ...d.by, [m.id]: r } } : d)));
    }
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids, rt]);

  const charts = Object.values(data.by).flatMap((r) => (r.chart ? [r.chart] : []));
  const tops = {
    delay: niceMax(charts.flatMap((c) => [...c.avg, ...c.min, ...c.max]), 100),
    loss: niceMax(charts.flatMap((c) => c.lost), 10),
  };
  const first = mons[0];
  const two = mons.length > 1;
  return (
    <dialog ref={dialog} className="modal modal-bottom sm:modal-middle" onClose={onClose} data-testid="vx-chart">
      <div className={`modal-box ${two ? "max-w-6xl" : "max-w-3xl"}`}>
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-lg font-bold">{t(`监测图表 · ${first.group}`, `Monitor chart · ${first.group}`)}</h3>
            <p className="text-xs text-base-content/50">
              {first.host}
              {first.port ? `:${first.port}` : ""}
              {t(" · 数据来自微林，北京时间", " · data from VX.link, Beijing time")}
            </p>
          </div>
          <form method="dialog">
            <button className="btn btn-sm btn-circle btn-ghost" aria-label={t("关闭", "Close")}>
              ✕
            </button>
          </form>
        </div>

        <div role="tablist" className="tabs tabs-box tabs-sm mt-3 w-fit">
          {VX_RANGES.map((r) => (
            <button key={r.rt} role="tab" className={`tab ${rt === r.rt ? "tab-active" : ""}`} onClick={() => setRt(r.rt)} data-testid={`vx-rt-${r.rt}`}>
              {t(r.zh, r.en)}
            </button>
          ))}
        </div>

        <div className={`mt-4 grid gap-3 ${two ? "lg:grid-cols-2" : ""}`}>
          {mons.map((m) => (
            <LinePanel key={m.id} title={lineName(m)} result={data.by[m.id]} loading={data.rt !== rt || !data.by[m.id]} tops={tops} />
          ))}
        </div>
      </div>
      <form method="dialog" className="modal-backdrop">
        <button>{t("关闭", "Close")}</button>
      </form>
    </dialog>
  );
}
