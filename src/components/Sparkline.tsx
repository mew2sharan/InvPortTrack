import { SparkPoint } from '../types/portfolio';

interface SparklineProps {
  points: SparkPoint[];
  positive: boolean;
  width?: number;
  height?: number;
}

export function Sparkline({ points, positive, width = 88, height = 28 }: SparklineProps) {
  if (!points || points.length < 2) {
    return (
      <div
        style={{ width, height }}
        className="flex items-center justify-center text-xs text-slate-400 dark:text-slate-600"
        aria-label="No intraday trend data"
      >
        —
      </div>
    );
  }

  const values = points.map((p) => p.c);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  const padY = 3;

  const coords = values.map((v, i) => {
    const x = (i / (values.length - 1)) * width;
    const y = padY + ((max - v) / range) * (height - padY * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  const strokeColor = positive ? '#10b981' : '#f43f5e';

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="overflow-visible"
      role="img"
      aria-label={positive ? 'Intraday upward trend' : 'Intraday downward trend'}
    >
      <polyline
        fill="none"
        stroke={strokeColor}
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={coords.join(' ')}
      />
    </svg>
  );
}
