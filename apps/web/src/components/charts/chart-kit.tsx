"use client";

import type { ReactNode } from "react";

/**
 * Chart tokens. Series colours were checked with the dataviz validator
 * (light surface #ffffff, 2026-12-24): the four activity slots pass every
 * hard check (worst adjacent CVD ΔE 11.8, normal-vision ΔE 23.8); slots 2–4
 * sit below 3:1 contrast, so every chart that uses them ships a legend,
 * labelled totals and a table view. The diverging pair passes all checks.
 * Text never wears a series colour.
 */
export const CHART = {
  ink: "#1e1b37",
  inkSecondary: "#6c697e",
  grid: "#ebe9f2",
  axis: "#c9c6d6",
  surface: "#ffffff",
  accent: "#6352d9",
  up: "#2370cd",
  down: "#ec4647",
  series: ["#6352d9", "#f47230", "#00b894", "#f2a600"] as const,
};

export function signedPercent(value: number) {
  const fixed = Math.abs(value) >= 10 ? value.toFixed(1) : value.toFixed(2);
  return (
    (value > 0 ? "+" : value < 0 ? "−" : "") + fixed.replace("-", "") + "%"
  );
}

/** A chart card: title, one-line description, source, body, table view. */
export function ChartCard({
  id,
  title,
  description,
  source,
  controls,
  table,
  children,
}: {
  id: string;
  title: string;
  description: string;
  source: ReactNode;
  controls?: ReactNode;
  table?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="chart-card" aria-labelledby={`${id}-title`}>
      <div className="chart-card-head">
        <div>
          <h3 id={`${id}-title`}>{title}</h3>
          <p>{description}</p>
        </div>
        {controls}
      </div>
      {children}
      <div className="chart-card-foot">
        <span className="chart-card-source">{source}</span>
        {table && (
          <details className="chart-table">
            <summary>Show as table</summary>
            {table}
          </details>
        )}
      </div>
    </section>
  );
}

/** One row of preset buttons above a chart (ranges or windows). */
export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly { id: T; label: string }[];
  value: T;
  onChange: (next: T) => void;
}) {
  return (
    <fieldset className="chart-segmented">
      <legend className="sr-only">{label}</legend>
      {options.map((option) => (
        <label key={option.id}>
          <input
            type="radio"
            name={label}
            value={option.id}
            checked={value === option.id}
            onChange={() => onChange(option.id)}
          />
          <span>{option.label}</span>
        </label>
      ))}
    </fieldset>
  );
}

export type BarRow = {
  key: string;
  label: string;
  sublabel?: string;
  value: number;
  /** Text shown at the bar's tip and in the readout. */
  display: string;
  href?: string;
};

/**
 * Ranked horizontal bars (one hue) or diverging bars around zero. HTML, so
 * rows reflow on narrow screens. Every value is printed at its bar's tip,
 * so nothing is hidden behind a hover.
 */
export function BarRows({
  rows,
  diverging = false,
  ariaLabel,
}: {
  rows: BarRow[];
  diverging?: boolean;
  ariaLabel: string;
}) {
  const max = Math.max(...rows.map((r) => Math.abs(r.value)), 0) || 1;
  return (
    <ul
      className={"bar-rows" + (diverging ? " is-diverging" : "")}
      aria-label={ariaLabel}
    >
      {rows.map((row) => {
        const share = (Math.abs(row.value) / max) * (diverging ? 50 : 100);
        const negative = row.value < 0;
        return (
          <li key={row.key} aria-label={`${row.label}: ${row.display}`}>
            <span className="bar-rows-name">
              <strong>{row.label}</strong>
              {row.sublabel && <small>{row.sublabel}</small>}
            </span>
            <span className="bar-rows-track" aria-hidden="true">
              {diverging && <span className="bar-rows-zero" />}
              <span
                className={
                  "bar-rows-bar" +
                  (diverging ? (negative ? " is-down" : " is-up") : "")
                }
                style={
                  diverging
                    ? negative
                      ? { right: "50%", width: `${share}%` }
                      : { left: "50%", width: `${share}%` }
                    : { left: 0, width: `${share}%` }
                }
              />
            </span>
            <span className="bar-rows-value">{row.display}</span>
          </li>
        );
      })}
    </ul>
  );
}

export function LegendKeys({
  items,
}: {
  items: { label: string; color: string }[];
}) {
  return (
    <ul className="chart-legend" aria-label="Legend">
      {items.map((item) => (
        <li key={item.label}>
          <span
            className="chart-legend-key"
            style={{ background: item.color }}
            aria-hidden="true"
          />
          {item.label}
        </li>
      ))}
    </ul>
  );
}
