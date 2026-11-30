/**
 * Graphiques SVG rendus côté serveur, sans bibliothèque (pages légères sur 3G).
 * Couleurs : palette catégorielle validée (bleu #257de0, orange #f47230) ; textes en encre de texte.
 */

export const SERIES_COLORS = ["#257de0", "#f47230"] as const;

type Point = { label: string; title: string; values: number[] };

/** Pas de graduation « rond » (1, 2, 5 × 10^n) pour 4 intervalles entiers. */
function niceStep(max: number) {
  const raw = Math.max(1, max / 4);
  const pow = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 5, 10].map((m) => m * pow).find((m) => m >= raw) ?? 10 * pow;
  return Math.ceil(step);
}

/** Colonnes groupées (2 séries au plus) : une info-bulle par groupe au survol. */
export function GroupedColumns({ points, series, height = 220 }: { points: Point[]; series: string[]; height?: number }) {
  const width = 900;
  const pad = { l: 36, r: 8, t: 12, b: 28 };
  const step = niceStep(Math.max(1, ...points.flatMap((p) => p.values)));
  const max = step * 4;
  const ticks = [0, step, 2 * step, 3 * step, max];
  const plotW = width - pad.l - pad.r;
  const plotH = height - pad.t - pad.b;
  const slot = plotW / points.length;
  const barW = Math.min(24, Math.max(3, (slot - 6) / series.length - 2));
  const y = (v: number) => pad.t + plotH - (v / max) * plotH;
  const labelEvery = Math.ceil(points.length / 10);

  const bar = (x: number, v: number, color: string) => {
    if (v <= 0) return null;
    const top = y(v);
    const h = pad.t + plotH - top;
    const r = Math.min(4, barW / 2, h);
    // Extrémité arrondie (4 px) côté donnée, base carrée sur l'axe.
    return (
      <path
        d={`M${x},${top + h} V${top + r} Q${x},${top} ${x + r},${top} H${x + barW - r} Q${x + barW},${top} ${x + barW},${top + r} V${top + h} Z`}
        fill={color}
      />
    );
  };

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full" role="img">
      {ticks.map((tk) => (
        <g key={tk}>
          <line x1={pad.l} x2={width - pad.r} y1={y(tk)} y2={y(tk)} stroke="#e2e8f0" strokeWidth={1} />
          <text x={pad.l - 6} y={y(tk) + 4} textAnchor="end" fontSize={11} fill="#64748b">
            {tk}
          </text>
        </g>
      ))}
      {points.map((p, i) => {
        const groupW = series.length * barW + (series.length - 1) * 2;
        const x0 = pad.l + i * slot + (slot - groupW) / 2;
        return (
          <g key={p.label}>
            <title>{p.title}</title>
            {/* zone de survol plus large que les barres */}
            <rect x={pad.l + i * slot} y={pad.t} width={slot} height={plotH} fill="transparent" />
            {p.values.map((v, k) => (
              <g key={k}>{bar(x0 + k * (barW + 2), v, SERIES_COLORS[k])}</g>
            ))}
            {i % labelEvery === 0 ? (
              <text x={pad.l + i * slot + slot / 2} y={height - 8} textAnchor="middle" fontSize={11} fill="#64748b">
                {p.label}
              </text>
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}

/** Barres horizontales à une série, valeur en bout de barre. */
export function HorizontalBars({ rows }: { rows: { label: string; value: number }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="flex flex-col gap-2 text-sm">
      {rows.map((r) => (
        <li key={r.label} className="grid grid-cols-[140px_1fr_auto] items-center gap-3">
          <span className="truncate text-slate-700" title={r.label}>
            {r.label}
          </span>
          <span className="h-3 rounded-r" style={{ width: `${Math.max(2, (r.value / max) * 100)}%`, background: SERIES_COLORS[0] }} />
          <span className="font-medium tabular-nums text-slate-900">{r.value}</span>
        </li>
      ))}
    </ul>
  );
}
