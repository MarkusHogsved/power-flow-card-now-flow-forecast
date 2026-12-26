// Reads recorder history over the websocket and turns it into the series
// that src/review.ts works on.
import { friendlyName, readNumber } from "./hass";
import { componentForecastKwh, energySeries, heatPumpName } from "./heatpump";
import { LOAD_PALETTE } from "./model";
import type { ReviewBattery, ReviewInput, ReviewLoad, Series } from "./review";
import { mapSeries, sumSeries } from "./review";
import type { BatteryConfig, CardConfig, EntityList, HomeAssistant } from "./types";

/** Compressed state from history/history_during_period (times in seconds). */
interface CompressedState {
  s: string;
  /** Attributes, only when fetched with them. */
  a?: Record<string, unknown>;
  lu: number;
  lc?: number;
}

const DEFAULT_LOAD_THRESHOLD_W = 30;
const POWER_FACTORS: Record<string, number> = { w: 1, kw: 1000, mw: 1_000_000 };

const list = (e: EntityList | undefined): string[] => (e === undefined ? [] : Array.isArray(e) ? e : [e]);

/** Every entity the Review needs, without duplicates. */
export const reviewEntities = (config: CardConfig): string[] => {
  const ids = [
    config.grid?.entity,
    config.grid?.price,
    config.grid?.sell_price,
    config.solar?.entity,
    ...(config.batteries ?? []).flatMap((b) => [
      b.state_of_charge,
      ...list(b.entity),
      ...list(b.charge_entity),
      ...list(b.discharge_entity),
    ]),
    ...(config.large_loads ?? []).flatMap((l) => [l.entity, l.soc, l.session_cost]),
    ...(config.phases ?? []),
    config.heat_pump?.energy,
    config.heat_pump?.heat,
  ];
  return [...new Set(ids.filter((id): id is string => !!id))];
};

export const toSeries = (states: CompressedState[] | undefined): Series =>
  (states ?? []).map((st) => {
    const v = st.s === "" || st.s === "unknown" || st.s === "unavailable" ? NaN : Number(st.s);
    return { t: (st.lc ?? st.lu) * 1000, v: Number.isFinite(v) ? v : NaN };
  });

export const fetchHistory = async (
  hass: HomeAssistant,
  entityIds: string[],
  start: number,
  end: number,
): Promise<Record<string, Series>> => {
  if (!hass.callWS) throw new Error("history is not available");
  if (!entityIds.length) return {};
  const raw = await hass.callWS<Record<string, CompressedState[]>>({
    type: "history/history_during_period",
    start_time: new Date(start).toISOString(),
    end_time: new Date(end).toISOString(),
    entity_ids: entityIds,
    minimal_response: true,
    no_attributes: true,
    significant_changes_only: false,
  });
  return Object.fromEntries(entityIds.map((id) => [id, toSeries(raw?.[id])]));
};

/**
 * One entity's attributes as they stood at time t (the state that held then),
 * e.g. the LoadCast forecast at the start of the Review period. null when
 * the recorder has nothing.
 */
export const fetchAttributesAt = async (
  hass: HomeAssistant,
  entityId: string,
  t: number,
): Promise<Record<string, unknown> | null> => {
  if (!hass.callWS) return null;
  // A minute's window: the recorder answers with the state that held at its start
  const raw = await hass.callWS<Record<string, CompressedState[]>>({
    type: "history/history_during_period",
    start_time: new Date(t).toISOString(),
    end_time: new Date(t + 60_000).toISOString(),
    entity_ids: [entityId],
    minimal_response: false,
    no_attributes: false,
    significant_changes_only: false,
  });
  return raw?.[entityId]?.[0]?.a ?? null;
};

/** History in W, using the entity's current unit (history is fetched without attributes). */
export const powerSeries = (hass: HomeAssistant, history: Record<string, Series>, ids: string[]): Series | undefined => {
  const parts = ids
    .filter((id) => history[id]?.length)
    .map((id) => {
      const unit = String(hass.states[id]?.attributes?.unit_of_measurement ?? "W").toLowerCase();
      const factor = POWER_FACTORS[unit] ?? 1;
      return factor === 1 ? history[id] : mapSeries(history[id], (v) => v * factor);
    });
  return parts.length ? sumSeries(parts) : undefined;
};

const present = (history: Record<string, Series>, id: string | undefined): Series | undefined =>
  id && history[id]?.length ? history[id] : undefined;

export const buildReviewInput = (
  hass: HomeAssistant,
  config: CardConfig,
  history: Record<string, Series>,
  start: number,
  end: number,
  /** The LoadCast forecast sensor's attributes at `start`, for the heat pump's forecast. */
  loadcastAtStart?: Record<string, unknown> | null,
): ReviewInput => {
  const grid = config.grid?.entity ? powerSeries(hass, history, [config.grid.entity]) : undefined;
  // A battery's charging also set up as a large load (a UPS drawn under its building in Now): the battery lists it
  const isChargeOf = (b: BatteryConfig, id: string) => {
    const ids = b.entity !== undefined ? (b.invert_state ? [] : list(b.entity)) : list(b.charge_entity);
    return ids.length === 1 && ids[0] === id;
  };
  const batteries: ReviewBattery[] = (config.batteries ?? []).map((b, i, all) => {
    let power: Series | undefined;
    if (b.entity !== undefined) {
      power = powerSeries(hass, history, list(b.entity));
      if (power && b.invert_state) power = mapSeries(power, (v) => -v);
    } else {
      const charge = powerSeries(hass, history, list(b.charge_entity));
      const discharge = powerSeries(hass, history, list(b.discharge_entity));
      power = charge && discharge ? sumSeries([charge, mapSeries(discharge, (v) => -v)]) : charge;
    }
    const firstOutside = all.findIndex((x) => !x.inside_home);
    const load = config.large_loads?.find((l) => isChargeOf(b, l.entity));
    const loadPower = load && powerSeries(hass, history, [load.entity]);
    return {
      name: b.name ?? friendlyName(hass, b.state_of_charge),
      power,
      soc: present(history, b.state_of_charge),
      primary: i === (firstOutside >= 0 ? firstOutside : 0),
      ...(loadPower ? { load: { power: loadPower, threshold: load.threshold ?? DEFAULT_LOAD_THRESHOLD_W } } : {}),
    };
  });
  const loads: ReviewLoad[] = (config.large_loads ?? []).flatMap((l, i) => {
    if ((config.batteries ?? []).some((b) => isChargeOf(b, l.entity))) return [];
    const power = powerSeries(hass, history, [l.entity]);
    return power
      ? [{
          name: l.name ?? friendlyName(hass, l.entity),
          icon: l.icon ?? "mdi:flash",
          color: l.color ?? LOAD_PALETTE[i % LOAD_PALETTE.length],
          power,
          threshold: l.threshold ?? DEFAULT_LOAD_THRESHOLD_W,
          soc: present(history, l.soc),
          sessionCost: present(history, l.session_cost),
        }]
      : [];
  });
  return {
    start,
    end,
    grid: grid && config.grid?.invert_state ? mapSeries(grid, (v) => -v) : grid,
    price: present(history, config.grid?.price),
    sellPrice: present(history, config.grid?.sell_price),
    solar: config.solar?.entity ? powerSeries(hass, history, [config.solar.entity]) : undefined,
    batteries,
    loads,
    phases: (config.phases ?? []).map((id) => present(history, id)).filter((s): s is Series => !!s),
    heatPump: config.heat_pump
      ? {
          name: heatPumpName(config),
          energy: energySeries(hass, history, config.heat_pump.energy),
          heat: energySeries(hass, history, config.heat_pump.heat),
          forecast24hKwh: componentForecastKwh(loadcastAtStart, config.heat_pump.loadcast_component),
          copYesterday: readNumber(hass, config.heat_pump.cop_yesterday),
        }
      : undefined,
  };
};
