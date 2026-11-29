// ==============================================================================
// PAYPULSE: DASHBOARD CHARTS (dependency-free, monochrome graphite ramp)
// The project ships no charting library; these lightweight SVG/CSS charts avoid adding one
// for three simple chart types. Colours come from the Balanced Glossy Graphite ramp, light+dark.
// File: src/features/dashboard/components/DashboardCharts.tsx
// ==============================================================================

import React from 'react';
import type { ChartDatum } from '../types.js';
import { CHART_HEIGHT } from './DashboardSkeletons.js';
import { formatNumber } from './format.js';

const SERIES_STROKE = [
  'stroke-[#0F172A] dark:stroke-[#CBD5E1]',
  'stroke-[#475569] dark:stroke-[#94A3B8]',
  'stroke-[#94A3B8] dark:stroke-[#64748B]',
  'stroke-[#CBD5E1] dark:stroke-[#475569]',
];
const SERIES_BG = [
  'bg-[#0F172A] dark:bg-[#CBD5E1]',
  'bg-[#475569] dark:bg-[#94A3B8]',
  'bg-[#94A3B8] dark:bg-[#64748B]',
  'bg-[#CBD5E1] dark:bg-[#475569]',
];

export const BarList: React.FC<{ data: ChartDatum[]; ariaLabel: string }> = ({ data, ariaLabel }) => {
  const max = Math.max(1, ...data.map((d) => d.value));
  return (
    <ul className="space-y-3" aria-label={ariaLabel}>
      {data.map((d) => (
        <li key={d.label}>
          <div className="flex items-center justify-between gap-3 text-xs mb-1">
            <span className="truncate text-[#475569] dark:text-[#94A3B8]" title={d.label}>{d.label}</span>
            <span className="font-mono tabular-nums font-semibold text-[#111827] dark:text-[#F8FAFC]">{formatNumber(d.value)}</span>
          </div>
          <div className="h-2 rounded-full bg-[#F1F5F9] dark:bg-white/[0.06] overflow-hidden">
            <div
              className="h-full rounded-full bg-[#0F172A] dark:bg-[#CBD5E1]"
              style={{ width: `${Math.max(2, (d.value / max) * 100)}%` }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
};

export const ColumnChart: React.FC<{ data: ChartDatum[]; ariaLabel: string }> = ({ data, ariaLabel }) => {
  const max = Math.max(1, ...data.map((d) => d.value));
  return (
    <div className={`flex items-end gap-2 sm:gap-3 ${CHART_HEIGHT}`} role="img" aria-label={ariaLabel}>
      {data.map((d) => (
        <div key={d.label} className="flex-1 min-w-0 h-full flex flex-col justify-end items-center gap-1.5">
          <span className="text-[11px] font-mono tabular-nums font-semibold text-[#111827] dark:text-[#F8FAFC]">{d.value}</span>
          <div
            className="w-full max-w-10 rounded-t-md bg-[#0F172A] dark:bg-[#CBD5E1]"
            style={{ height: `${Math.max(d.value > 0 ? 4 : 1, (d.value / max) * 70)}%` }}
          />
          <span className="text-[10px] text-[#6B7280] dark:text-[#94A3B8] truncate max-w-full">{d.label}</span>
        </div>
      ))}
    </div>
  );
};

export const DonutChart: React.FC<{ data: ChartDatum[]; ariaLabel: string; centerLabel?: string }> = ({
  data,
  ariaLabel,
  centerLabel = 'Total',
}) => {
  const total = data.reduce((sum, d) => sum + d.value, 0);
  const radius = 15.9155; // circumference = 100 -> dash values are percentages
  let offset = 25;
  return (
    <div className={`flex items-center gap-6 ${CHART_HEIGHT}`}>
      <div className="relative w-32 h-32 flex-shrink-0">
        <svg viewBox="0 0 36 36" className="w-full h-full -rotate-0" role="img" aria-label={ariaLabel}>
          <circle cx="18" cy="18" r={radius} fill="none" strokeWidth="4" className="stroke-[#F1F5F9] dark:stroke-white/[0.06]" />
          {total > 0 &&
            data.map((d, i) => {
              const pct = (d.value / total) * 100;
              const circle = (
                <circle
                  key={d.label}
                  cx="18"
                  cy="18"
                  r={radius}
                  fill="none"
                  strokeWidth="4"
                  strokeDasharray={`${pct} ${100 - pct}`}
                  strokeDashoffset={offset}
                  className={SERIES_STROKE[i % SERIES_STROKE.length]}
                />
              );
              offset -= pct;
              return circle;
            })}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-xl font-bold font-mono tabular-nums text-[#111827] dark:text-[#F8FAFC]">{formatNumber(total)}</span>
          <span className="text-[10px] text-[#6B7280] dark:text-[#94A3B8]">{centerLabel}</span>
        </div>
      </div>
      <ul className="flex-1 min-w-0 space-y-2">
        {data.map((d, i) => (
          <li key={d.label} className="flex items-center justify-between gap-3 text-xs">
            <span className="flex items-center gap-2 min-w-0">
              <span className={`w-2.5 h-2.5 rounded-sm flex-shrink-0 ${SERIES_BG[i % SERIES_BG.length]}`} />
              <span className="truncate text-[#475569] dark:text-[#94A3B8]">{d.label}</span>
            </span>
            <span className="font-mono tabular-nums font-semibold text-[#111827] dark:text-[#F8FAFC]">{formatNumber(d.value)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
};
