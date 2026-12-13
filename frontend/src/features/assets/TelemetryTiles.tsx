import { clsx } from 'clsx';
import { Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, YAxis } from 'recharts';
import type { TelemetryMetric, TelemetrySeries } from '@/types/contracts';
import { formatNumber, formatTime } from '@/utils/format';
import { METRIC_STATUS_META, TONE_HEX, TONE_TEXT } from '@/utils/status';

function Sparkline({ series, metric }: { series: TelemetrySeries | undefined; metric: TelemetryMetric }) {
  if (!series || series.points.length < 2) {
    return <div className="flex h-9 items-center text-[11px] text-graphite-400">No 24 h series</div>;
  }
  const data = series.points.map((p) => ({ t: p.t, v: p.v }));
  const values = data.map((d) => d.v);
  const refs = [metric.warn, metric.crit].filter((v): v is number => v !== null);
  const min = Math.min(...values, ...refs);
  const max = Math.max(...values, ...refs);
  const pad = (max - min) * 0.1 || 1;
  return (
    <div className="h-9" aria-hidden="true">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart accessibilityLayer={false} data={data} margin={{ top: 2, right: 0, bottom: 2, left: 0 }}>
          <YAxis hide domain={[min - pad, max + pad]} />
          {metric.warn !== null && <ReferenceLine y={metric.warn} stroke={TONE_HEX.warn} strokeDasharray="3 3" strokeOpacity={0.7} />}
          {metric.crit !== null && <ReferenceLine y={metric.crit} stroke={TONE_HEX.crit} strokeDasharray="3 3" strokeOpacity={0.7} />}
          <Tooltip
            cursor={{ stroke: '#4a5566' }}
            contentStyle={{ background: '#151a22', border: '1px solid #343e4d', borderRadius: 4, fontSize: 11, padding: '2px 6px' }}
            labelFormatter={(_, payload) => formatTime(payload?.[0]?.payload?.t as string)}
            formatter={(v) => [`${formatNumber(Number(v), 2)} ${metric.unit}`, metric.label]}
          />
          <Line type="monotone" dataKey="v" stroke="#98a3b3" strokeWidth={1.5} dot={false} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Telemetry tiles: value, unit, status text, thresholds, 24 h sparkline. All values SIMULATED. */
export function TelemetryTiles({ metrics, series }: { metrics: TelemetryMetric[]; series: TelemetrySeries[] }) {
  if (!metrics.length) return <p className="text-[13px] text-graphite-400">No telemetry for this asset.</p>;
  return (
    <ul className="grid grid-cols-2 gap-1.5">
      {metrics.map((m) => {
        const st = METRIC_STATUS_META[m.status];
        const cmp = m.direction === 'LOW' ? '≤' : '≥';
        return (
          <li
            key={m.metricKey}
            className={clsx(
              'rounded-md border bg-graphite-850 px-2 pt-1.5 pb-1',
              m.status === 'CRITICAL' ? 'border-status-crit/60' : m.status === 'WARNING' ? 'border-status-warn/50' : 'border-graphite-700',
            )}
          >
            <div className="flex items-center justify-between gap-1">
              <span className="truncate text-[12px] text-graphite-400" title={m.label}>
                {m.label}
              </span>
              <span className={clsx('text-[11px] font-semibold', TONE_TEXT[st.tone])}>{st.label}</span>
            </div>
            <p className="text-base leading-tight font-semibold text-graphite-100 tabular-nums">
              {formatNumber(m.value, 2)}
              <span className="ml-1 text-[12px] font-normal text-graphite-400">{m.unit}</span>
            </p>
            <p className="text-[11px] text-graphite-400 tabular-nums">
              {m.warn !== null ? `warn ${cmp} ${formatNumber(m.warn, 2)}` : 'no warn limit'}
              {m.crit !== null ? ` · crit ${cmp} ${formatNumber(m.crit, 2)}` : ''}
            </p>
            <Sparkline series={series.find((s) => s.metricKey === m.metricKey)} metric={m} />
          </li>
        );
      })}
    </ul>
  );
}
