"use client";
// The drawings on the Wrapped slides. Flat shapes in the slide's own colours
// (currentColor = ink, var(--acc) = accent), drawn from the person's numbers.
// Seeded, so a replay draws the same picture.
import s from "./wrapped.module.css";

function rng(seed: number) {
  let x = (Math.abs(Math.floor(seed)) % 2147483646) + 1;
  return () => (x = (x * 16807) % 2147483647) / 2147483647;
}

/** A winding trail across the slide with a stop for each place. */
export function RouteArt({ stops, seed }: { stops: number; seed: number }) {
  const r = rng(seed);
  const n = Math.max(3, Math.min(9, stops));
  const pts: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const x = 40 + t * 280 + (i % 2 ? 1 : -1) * (20 + r() * 30) * (i && i < n - 1 ? 1 : 0);
    const y = 360 - t * 300 + (r() - 0.5) * 50;
    pts.push([Math.round(x), Math.round(y)]);
  }
  let d = `M${pts[0][0]} ${pts[0][1]}`;
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
    const my = (y0 + y1) / 2;
    d += ` C${x0} ${my} ${x1} ${my} ${x1} ${y1}`;
  }
  const [ex, ey] = pts[pts.length - 1];
  return (
    <svg viewBox="0 0 360 400" preserveAspectRatio="xMidYMid meet" aria-hidden>
      <path d={d} fill="none" stroke="currentColor" strokeOpacity="0.16" strokeWidth="22" strokeLinecap="round" />
      <path d={d} pathLength={1} className={s.draw} fill="none" stroke="var(--acc)" strokeWidth="6" strokeLinecap="round" strokeDasharray="1" />
      <path d={d} fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray="2 9" strokeLinecap="round" opacity="0.5" />
      {pts.slice(0, -1).map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r={i ? 7 : 10} fill="var(--bg)" stroke="currentColor" strokeWidth="4"
          className={s.pop} style={{ ["--i" as string]: i + 2, transformOrigin: `${x}px ${y}px` }} />
      ))}
      <g className={s.pop} style={{ ["--i" as string]: n + 3, transformOrigin: `${ex}px ${ey}px` }}>
        <image href="/treasure-chest-lg.png" x={ex - 34} y={ey - 52} width="68" height="68" />
      </g>
    </svg>
  );
}

/** A 24-hour dial with their favourite hour lit, sun by day and moon by night. */
export function ClockArt({ hour }: { hour: number }) {
  const cx = 180, cy = 190, R = 132;
  const ang = (h: number) => (h / 24) * Math.PI * 2 - Math.PI / 2;
  const night = hour >= 19 || hour < 6;
  const a0 = ang(hour), a1 = ang(hour + 1);
  const wedge = `M${cx} ${cy} L${cx + R * Math.cos(a0)} ${cy + R * Math.sin(a0)} A${R} ${R} 0 0 1 ${cx + R * Math.cos(a1)} ${cy + R * Math.sin(a1)} Z`;
  const hx = cx + (R - 38) * Math.cos(ang(hour + 0.5)), hy = cy + (R - 38) * Math.sin(ang(hour + 0.5));
  // Sun or moon sits opposite the hand, so they never cross.
  const ix = cx + 62 * Math.cos(ang(hour + 0.5) + Math.PI), iy = cy + 62 * Math.sin(ang(hour + 0.5) + Math.PI);
  return (
    <svg viewBox="0 0 360 380" preserveAspectRatio="xMidYMid meet" aria-hidden>
      <circle cx={cx} cy={cy} r={R + 18} fill="currentColor" opacity="0.08" />
      {/* night half, 6 pm to 6 am, drawn darker */}
      <path d={`M${cx} ${cy - R} A${R} ${R} 0 0 0 ${cx} ${cy + R}`} transform={`rotate(-90 ${cx} ${cy})`} fill="currentColor" opacity="0.1" />
      <path d={wedge} fill="var(--acc)" className={s.pop} style={{ ["--i" as string]: 3, transformOrigin: `${cx}px ${cy}px` }} />
      {Array.from({ length: 24 }, (_, h) => {
        const a = ang(h), big = h % 6 === 0;
        return (
          <line key={h} x1={cx + (R - (big ? 16 : 8)) * Math.cos(a)} y1={cy + (R - (big ? 16 : 8)) * Math.sin(a)}
            x2={cx + R * Math.cos(a)} y2={cy + R * Math.sin(a)} stroke="currentColor" strokeWidth={big ? 4 : 2} strokeLinecap="round" />
        );
      })}
      {[["12am", 0], ["6am", 6], ["12pm", 12], ["6pm", 18]].map(([t, h]) => {
        const a = ang(h as number);
        return <text key={t} x={cx + (R + 34) * Math.cos(a)} y={cy + (R + 34) * Math.sin(a) + 5} textAnchor="middle" fontSize="14" fontWeight="700" fill="currentColor">{t}</text>;
      })}
      <line x1={cx} y1={cy} x2={hx} y2={hy} stroke="currentColor" strokeWidth="6" strokeLinecap="round" />
      <circle cx={cx} cy={cy} r="9" fill="currentColor" />
      {night ? (
        <g className={s.pop} style={{ ["--i" as string]: 5, transformOrigin: `${ix}px ${iy}px` }}><g transform={`translate(${ix} ${iy})`}>
          <circle r="20" fill="currentColor" />
          <circle cx="9" cy="-7" r="17" fill="var(--bg)" />
        </g></g>
      ) : (
        <g className={s.pop} style={{ ["--i" as string]: 5, transformOrigin: `${ix}px ${iy}px` }}><g transform={`translate(${ix} ${iy})`}>
          {Array.from({ length: 8 }, (_, i) => (
            <line key={i} x1="0" y1="-24" x2="0" y2="-31" stroke="currentColor" strokeWidth="4" strokeLinecap="round" transform={`rotate(${i * 45})`} />
          ))}
          <circle r="16" fill="currentColor" />
        </g></g>
      )}
    </svg>
  );
}

/** The chest, with a G$ coin for each find (up to 18) bursting out. */
export function TreasureArt({ coins, seed }: { coins: number; seed: number }) {
  const r = rng(seed);
  const n = Math.max(3, Math.min(18, coins));
  const list = Array.from({ length: n }, (_, i) => {
    const a = -Math.PI / 2 + (r() - 0.5) * Math.PI * 1.25;
    const d = 95 + r() * 85;
    return { x: 180 + Math.cos(a) * d, y: 230 + Math.sin(a) * d * 0.9, sz: 26 + r() * 22, rot: (r() - 0.5) * 50, i };
  });
  return (
    <svg viewBox="0 0 360 360" preserveAspectRatio="xMidYMid meet" aria-hidden>
      <ellipse cx="180" cy="318" rx="120" ry="16" fill="currentColor" opacity="0.12" />
      {list.map((c) => (
        <g key={c.i} className={s.pop} style={{ ["--i" as string]: 3 + (c.i % 8), transformOrigin: `${c.x}px ${c.y}px` }}>
          <image href="/gdollartoken-logo.svg" x={c.x - c.sz / 2} y={c.y - c.sz / 2} width={c.sz} height={c.sz} transform={`rotate(${c.rot} ${c.x} ${c.y})`} />
        </g>
      ))}
      <g className={s.pop} style={{ ["--i" as string]: 1, transformOrigin: "180px 250px" }}>
        <image href="/treasure-chest-lg.png" x="90" y="160" width="180" height="180" />
      </g>
    </svg>
  );
}

/** A postage stamp for the first find: the chest and the date. */
export function StampArt({ day, city }: { day: string; city: string | null }) {
  const holes = Array.from({ length: 11 }, (_, i) => i);
  return (
    <svg viewBox="0 0 360 380" preserveAspectRatio="xMidYMid meet" aria-hidden>
      <g className={s.pop} style={{ ["--i" as string]: 2, transformOrigin: "180px 190px" }}><g transform="rotate(-6 180 190)">
        <rect x="60" y="40" width="240" height="300" rx="6" fill="var(--paper, #fff)" />
        {holes.map((i) => (
          <g key={i} fill="var(--bg)">
            <circle cx={60 + i * 24} cy="40" r="7" />
            <circle cx={60 + i * 24} cy="340" r="7" />
          </g>
        ))}
        {holes.slice(0, 13).map((i) => (
          <g key={`v${i}`} fill="var(--bg)">
            <circle cx="60" cy={40 + i * 30} r="7" />
            <circle cx="300" cy={40 + i * 30} r="7" />
          </g>
        ))}
        <rect x="80" y="62" width="200" height="190" rx="4" fill="var(--acc)" />
        <image href="/treasure-chest-lg.png" x="110" y="80" width="140" height="140" />
        <text x="180" y="290" textAnchor="middle" fontSize="28" fontWeight="700" fill="#160f3a" letterSpacing="-1">{day}</text>
        {city && <text x="180" y="318" textAnchor="middle" fontSize="16" fontWeight="600" fill="#160f3a" opacity="0.7">{city}</text>}
      </g></g>
      <g className={s.pop} style={{ ["--i" as string]: 5, transformOrigin: "292px 342px" }}><g transform="translate(292 342) rotate(-14)">
        <circle r="44" fill="none" stroke="currentColor" strokeWidth="4" />
        <circle r="34" fill="none" stroke="currentColor" strokeWidth="2" />
        <text y="-2" textAnchor="middle" fontSize="13" fontWeight="700" fill="currentColor">FIRST</text>
        <text y="14" textAnchor="middle" fontSize="13" fontWeight="700" fill="currentColor">FIND</text>
      </g></g>
    </svg>
  );
}

/** Pins on a grid: one per drop they hid, filled when someone found it. */
export function PinsArt({ hid, found }: { hid: number; found: number }) {
  const n = Math.max(1, Math.min(24, hid));
  const shownFound = Math.round((Math.min(found, hid) / Math.max(1, hid)) * n);
  const cols = n <= 4 ? n : n <= 9 ? 3 : n <= 16 ? 4 : 6;
  const rows = Math.ceil(n / cols);
  const cw = 300 / cols, ch = Math.min(110, 320 / rows);
  const sz = Math.min(cw, ch) * 0.7;
  return (
    <svg viewBox="0 0 360 360" preserveAspectRatio="xMidYMid meet" aria-hidden>
      {Array.from({ length: n }, (_, i) => {
        const x = 30 + (i % cols) * cw + cw / 2, y = 20 + Math.floor(i / cols) * ch + ch / 2;
        const on = i < shownFound;
        return (
          <g key={i} className={s.pop} style={{ ["--i" as string]: 2 + (i % 10), transformOrigin: `${x}px ${y}px` }}><g
            transform={`translate(${x - sz / 2} ${y - sz / 2}) scale(${sz / 24})`}>
            <path d="M12 2C7.6 2 4 5.5 4 9.9 4 15.6 12 22 12 22s8-6.4 8-12.1C20 5.5 16.4 2 12 2Z"
              fill={on ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" />
            <circle cx="12" cy="10" r="3" fill={on ? "var(--acc)" : "currentColor"} />
          </g></g>
        );
      })}
    </svg>
  );
}

/** A shop receipt with their top place on it. */
export function ReceiptArt({ top, visits, places }: { top: string | null; visits: number; places: number }) {
  const zig = Array.from({ length: 13 }, (_, i) => `${70 + i * 18.33} ${i % 2 ? 330 : 342}`).join(" L");
  const name = (top ?? "GoodSpot").slice(0, 20);
  return (
    <svg viewBox="0 0 360 370" preserveAspectRatio="xMidYMid meet" aria-hidden>
      <g className={s.pop} style={{ ["--i" as string]: 2, transformOrigin: "180px 180px" }}><g transform="rotate(4 180 180)">
        <path d={`M70 30 L290 30 L290 336 L${zig} Z`} fill="var(--paper, #fff)" />
        <text x="180" y="78" textAnchor="middle" fontSize="20" fontWeight="700" fill="#160f3a">{name}</text>
        <line x1="92" y1="98" x2="268" y2="98" stroke="#160f3a" strokeWidth="2" strokeDasharray="4 5" />
        {[["Visits", String(visits)], ["Places", String(places)], ["Paid in", "G$"]].map(([k, v], i) => (
          <g key={k} fontSize="17" fontWeight="600" fill="#160f3a">
            <text x="92" y={136 + i * 36}>{k}</text>
            <text x="268" y={136 + i * 36} textAnchor="end" fontWeight="700">{v}</text>
          </g>
        ))}
        <line x1="92" y1="234" x2="268" y2="234" stroke="#160f3a" strokeWidth="2" strokeDasharray="4 5" />
        <text x="180" y="270" textAnchor="middle" fontSize="16" fontWeight="700" fill="#160f3a">THANK YOU</text>
        <g transform="translate(110 290)">
          {Array.from({ length: 22 }, (_, i) => (
            <rect key={i} x={i * 6.4} y="0" width={i % 3 ? 2.4 : 4} height="22" fill="#160f3a" />
          ))}
        </g>
      </g></g>
    </svg>
  );
}

/** A bank alert landing: the naira they cashed out this year. */
export function BankArt({ naira, count }: { naira: number; count: number }) {
  const amount = `₦${Math.round(naira).toLocaleString("en-US")}`;
  return (
    <svg viewBox="0 0 360 300" preserveAspectRatio="xMidYMid meet" aria-hidden>
      {count > 1 && (
        <g className={s.in} style={{ ["--i" as string]: 3 }}>
          <rect x="44" y="46" width="272" height="96" rx="22" fill="var(--paper, #fff)" opacity=".35" />
          <rect x="32" y="70" width="296" height="104" rx="24" fill="var(--paper, #fff)" opacity=".6" />
        </g>
      )}
      <g className={s.pop} style={{ ["--i" as string]: 4, transformOrigin: "180px 170px" }}>
        <rect x="20" y="96" width="320" height="132" rx="26" fill="var(--paper, #fff)" />
        <circle cx="66" cy="142" r="22" fill="var(--acc)" />
        <path d="M56 142 l7 7 l13 -14" stroke="#0B3D27" strokeWidth="4.2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        <text x="102" y="134" fontSize="17" fontWeight="600" fill="#5b5b73">Credit alert</text>
        <text x="102" y="164" fontSize="28" fontWeight="700" fill="#160f3a">{amount}</text>
        <text x="40" y="208" fontSize="15" fontWeight="600" fill="#5b5b73">From your GoodDrops wallet</text>
      </g>
    </svg>
  );
}

/** Bars rising: their spot among everyone who found a drop this year. */
export function PodiumArt({ topPercent }: { topPercent: number }) {
  const heights = [62, 90, 120, 160, 210, 270];
  const lit = topPercent <= 5 ? 5 : topPercent <= 10 ? 4 : topPercent <= 25 ? 3 : topPercent <= 50 ? 2 : 1;
  return (
    <svg viewBox="0 0 360 320" preserveAspectRatio="xMidYMax meet" aria-hidden>
      {heights.map((h, i) => (
        <rect key={i} x={18 + i * 56} y={300 - h} width="44" height={h} rx="8"
          fill={i === lit ? "var(--acc)" : "currentColor"} opacity={i === lit ? 1 : 0.18}
          className={s.in} style={{ ["--i" as string]: i + 2 }} />
      ))}
      <g className={s.pop} style={{ ["--i" as string]: 9, transformOrigin: `${40 + lit * 56}px ${270 - heights[lit]}px` }}>
        <circle cx={40 + lit * 56} cy={276 - heights[lit]} r="16" fill="currentColor" />
        <path d={`M${33 + lit * 56} ${276 - heights[lit]} l5 5 l9 -10`} stroke="var(--bg)" strokeWidth="3.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      </g>
    </svg>
  );
}

export type MotifKind = "rays" | "contours" | "rings" | "zigzag" | "stripes" | "dots" | "grid" | "confetti";

/** The card's background pattern, drawn a shade off its colour. */
export function Motif({ kind, seed = 3 }: { kind: MotifKind; seed?: number }) {
  let art: React.ReactNode = null;
  switch (kind) {
    case "rays": {
      const n = 28;
      art = (
        <svg viewBox="0 0 400 700" preserveAspectRatio="xMidYMid slice" aria-hidden>
          <g className={s.spin} style={{ transformOrigin: "200px 470px" }}>
            {Array.from({ length: n }, (_, i) => {
              const a0 = (i / n) * Math.PI * 2, a1 = ((i + 0.5) / n) * Math.PI * 2, R = 900;
              return <path key={i} d={`M200 470 L${200 + R * Math.cos(a0)} ${470 + R * Math.sin(a0)} L${200 + R * Math.cos(a1)} ${470 + R * Math.sin(a1)} Z`} fill="currentColor" />;
            })}
          </g>
        </svg>
      );
      break;
    }
    case "contours": {
      const r = rng(seed);
      art = (
        <svg viewBox="0 0 400 700" preserveAspectRatio="xMidYMid slice" aria-hidden>
          {Array.from({ length: 14 }, (_, i) => {
            const rad = 40 + i * 34, cx = 300, cy = 520;
            const pts = Array.from({ length: 24 }, (_, k) => {
              const a = (k / 24) * Math.PI * 2, w = rad + Math.sin(a * 3 + i * 0.7) * 14 + (r() - 0.5) * 8;
              return `${(cx + w * Math.cos(a)).toFixed(1)},${(cy + w * 0.8 * Math.sin(a)).toFixed(1)}`;
            });
            return <polygon key={i} points={pts.join(" ")} fill="none" stroke="currentColor" strokeWidth="3" strokeLinejoin="round" />;
          })}
        </svg>
      );
      break;
    }
    case "rings":
      art = (
        <svg viewBox="0 0 400 700" preserveAspectRatio="xMidYMid slice" aria-hidden>
          {Array.from({ length: 12 }, (_, i) => <circle key={i} cx="200" cy="460" r={30 + i * 42} fill="none" stroke="currentColor" strokeWidth={i % 2 ? 4 : 14} />)}
        </svg>
      );
      break;
    case "zigzag":
      art = (
        <svg viewBox="0 0 400 700" preserveAspectRatio="xMidYMid slice" aria-hidden>
          {Array.from({ length: 12 }, (_, i) => (
            <polyline key={i} fill="none" stroke="currentColor" strokeWidth="12" strokeLinejoin="round"
              points={Array.from({ length: 12 }, (_, k) => `${-20 + k * 40},${40 + i * 62 + (k % 2 ? 22 : 0)}`).join(" ")} />
          ))}
        </svg>
      );
      break;
    case "stripes":
      art = (
        <svg viewBox="0 0 400 700" preserveAspectRatio="xMidYMid slice" aria-hidden>
          {Array.from({ length: 22 }, (_, i) => <rect key={i} x={-400 + i * 52} y="-100" width="20" height="1000" fill="currentColor" transform="rotate(30 200 350)" />)}
        </svg>
      );
      break;
    case "dots":
      art = (
        <svg viewBox="0 0 400 700" preserveAspectRatio="xMidYMid slice" aria-hidden>
          {Array.from({ length: 11 * 19 }, (_, i) => <circle key={i} cx={20 + (i % 11) * 36 + (Math.floor(i / 11) % 2) * 18} cy={20 + Math.floor(i / 11) * 36} r="5" fill="currentColor" />)}
        </svg>
      );
      break;
    case "grid":
      art = (
        <svg viewBox="0 0 400 700" preserveAspectRatio="xMidYMid slice" aria-hidden>
          {Array.from({ length: 22 }, (_, i) => <line key={`h${i}`} x1="0" x2="400" y1={i * 34} y2={i * 34} stroke="currentColor" strokeWidth="2" />)}
          <line x1="44" x2="44" y1="0" y2="700" stroke="currentColor" strokeWidth="4" />
        </svg>
      );
      break;
    case "confetti": {
      const r = rng(seed + 11);
      art = (
        <svg viewBox="0 0 400 700" preserveAspectRatio="xMidYMid slice" aria-hidden>
          {Array.from({ length: 46 }, (_, i) => {
            const x = r() * 400, y = r() * 700, k = i % 3, rot = r() * 180;
            return k === 0 ? <circle key={i} cx={x} cy={y} r={5 + r() * 6} fill="currentColor" />
              : k === 1 ? <rect key={i} x={x} y={y} width="22" height="8" rx="4" fill="currentColor" transform={`rotate(${rot} ${x} ${y})`} />
              : <path key={i} d={`M${x} ${y} l10 -16 l10 16 Z`} fill="currentColor" transform={`rotate(${rot} ${x} ${y})`} />;
          })}
        </svg>
      );
      break;
    }
  }
  return <div className={s.motif} aria-hidden>{art}</div>;
}
