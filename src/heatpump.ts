// Heat pump: current COP, LoadCast's forecast electricity with the heat it
// should give, and what the pump actually used and gave over the Review
// period. Everything here is pure - the views only render the result.
import { readNumber } from "./hass";
import type { Series } from "./review";
import type { CardConfig, HomeAssistant } from "./types";

const HOUR = 3_600_000;
/** Below this much electricity in the period the COP says nothing (standstill, a few pump cycles). */
export const COP_MIN_KWH = 0.5;
/** A counter that drops by more than this has been reset or replaced. */
const RESET_TOLERANCE_KWH = 0.001;
/** The first reading may come this long after the period start (the recorder's start state can lag a little). */
const BASELINE_TOLERANCE_MS = 5 * 60_000;
const ENERGY_FACTORS: Record<string, number> = { wh: 0.001, kwh: 1, mwh: 1000 };

export const heatPumpName = (config: CardConfig): string => config.heat_pump?.name ?? "Heat pump";

/**
 * A LoadCast component's forecast for the next 24 h (kWh) from the forecast
 * sensor's `components` attribute, null when the component, the attribute or
 * the number is missing.
 */
export const componentForecastKwh = (
  attributes: Record<string, unknown> | null | undefined,
  component: string | undefined,
): number | null => {
  if (!component) return null;
  const components = attributes?.components;
  if (!components || typeof components !== "object" || Array.isArray(components)) return null;
  const c = (components as Record<string, unknown>)[component];
  if (!c || typeof c !== "object") return null;
  const raw = (c as Record<string, unknown>).forecast_24h_kwh;
  if (raw === null || raw === undefined || raw === "") return null;
  const v = Number(raw);
  return Number.isFinite(v) && v >= 0 ? v : null;
};

/** A COP is a positive number; anything else counts as unknown. */
const cop = (v: number | null): number | null => (v !== null && v > 0 ? v : null);

export interface HeatPumpForecast {
  name: string;
  /** Forecast electricity for the next 24 h (kWh). */
  kwh: number | null;
  /** The current COP (e.g. a rolling 7-day average). */
  cop: number | null;
  /** Heat to expect: forecast electricity times the current COP. */
  heatKwh: number | null;
}

/** The Forecast view's heat pump figures, null when no heat pump is configured. */
export const heatPumpForecast = (hass: HomeAssistant, config: CardConfig): HeatPumpForecast | null => {
  const hp = config.heat_pump;
  if (!hp) return null;
  const attributes = config.loadcast?.forecast ? hass.states[config.loadcast.forecast]?.attributes : undefined;
  const kwh = componentForecastKwh(attributes, hp.loadcast_component);
  const now = cop(readNumber(hass, hp.cop));
  return { name: heatPumpName(config), kwh, cop: now, heatKwh: kwh !== null && now !== null ? kwh * now : null };
};

/**
 * What a cumulative energy counter (total_increasing) rose by over
 * [start, end]: the last known value at or before the end minus the value at
 * the start. The start needs a known value - the state that held then, or a
 * reading at most BASELINE_TOLERANCE_MS later - otherwise a counter that came
 * back mid-period would pass a part of the period off as the whole (and
 * electricity and heat could cover different times, giving a wrong COP).
 * null without that baseline or when the counter went down on the way (reset
 * or a new meter) - a guess there would be worse than nothing. A counter that
 * did not change from a known start rose by 0.
 */
export const counterDelta = (s: Series | undefined, start: number, end: number): number | null => {
  if (!s?.length) return null;
  // The value that holds at the start, then every later change up to the end
  let from = -1;
  for (let i = 0; i < s.length && s[i].t <= start; i++) from = i;
  const known = s.slice(Math.max(from, 0)).filter((p) => p.t <= end && Number.isFinite(p.v));
  if (!known.length || known[0].t > start + BASELINE_TOLERANCE_MS) return null;
  for (let i = 1; i < known.length; i++) {
    if (known[i].v < known[i - 1].v - RESET_TOLERANCE_KWH) return null;
  }
  const delta = known[known.length - 1].v - known[0].v;
  return delta >= 0 ? delta : null;
};

/** A counter's history in kWh, by the entity's current unit (history is fetched without attributes). */
export const energySeries = (hass: HomeAssistant, history: Record<string, Series>, id: string | undefined): Series | undefined => {
  const s = id ? history[id] : undefined;
  if (!s?.length) return undefined;
  const unit = String(hass.states[id as string]?.attributes?.unit_of_measurement ?? "kWh").toLowerCase();
  const factor = ENERGY_FACTORS[unit] ?? 1;
  return factor === 1 ? s : s.map((p) => ({ t: p.t, v: p.v * factor }));
};

export interface HeatPumpReviewInput {
  name: string;
  /** Cumulative electricity (kWh). */
  energy?: Series;
  /** Cumulative heat produced (kWh). */
  heat?: Series;
  /** LoadCast's 24 h forecast for the component as it stood at the start of the period. */
  forecast24hKwh: number | null;
  /** Yesterday's COP as reported now. */
  copYesterday: number | null;
}

export interface HeatPumpReview {
  name: string;
  electricityKwh: number | null;
  heatKwh: number | null;
  /** Heat over electricity, only with at least COP_MIN_KWH of electricity. */
  cop: number | null;
  /** The forecast scaled to the period's length (12 h = half the 24 h forecast). */
  forecastKwh: number | null;
  copYesterday: number | null;
}

export const computeHeatPumpReview = (input: HeatPumpReviewInput, start: number, end: number): HeatPumpReview => {
  const electricityKwh = counterDelta(input.energy, start, end);
  const heatKwh = counterDelta(input.heat, start, end);
  const hours = (end - start) / HOUR;
  return {
    name: input.name,
    electricityKwh,
    heatKwh,
    cop: electricityKwh !== null && heatKwh !== null && electricityKwh >= COP_MIN_KWH ? heatKwh / electricityKwh : null,
    forecastKwh: input.forecast24hKwh !== null && hours > 0 ? (input.forecast24hKwh * hours) / 24 : null,
    copYesterday: cop(input.copYesterday),
  };
};
