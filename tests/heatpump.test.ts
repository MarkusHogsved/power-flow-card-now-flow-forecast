import { describe, expect, test } from "vitest";
import { buildReviewInput, reviewEntities } from "../src/history";
import { componentForecastKwh, computeHeatPumpReview, counterDelta, energySeries, heatPumpForecast } from "../src/heatpump";
import { computeReview, type Series } from "../src/review";
import type { CardConfig } from "../src/types";
import { heatPumpForecastTexts } from "../src/views/forecast";
import { heatPumpReviewTexts } from "../src/views/review";
import { houseConfig, makeHass } from "./helpers";

const H = 3_600_000;
/** 22/12 07:00 local time - the start of a 24 h review ending 23/12 07:00. */
const T0 = new Date(2026, 11, 22, 7, 0).getTime();
const steps = (pairs: [number, number][]): Series => pairs.map(([h, v]) => ({ t: T0 + h * H, v }));

const heatPump = {
  cop: "sensor.s1156_cop_7_dygn",
  cop_yesterday: "sensor.s1156_cop_i_gar",
  energy: "sensor.garage_varmepump_energy",
  heat: "sensor.s1156_producerad_varme_totalt",
  loadcast_component: "Värmepump",
};
const config: CardConfig = { ...houseConfig, heat_pump: heatPump };

// LoadCast 0.1.x: one entry per component under `components`
const components = {
  Värmepump: { forecast_24h_kwh: 23.06, ready: true, included_in_total: true, uncertain: false },
  Elbil: { forecast_24h_kwh: 4.2, ready: true, included_in_total: false, uncertain: false },
};

describe("componentForecastKwh", () => {
  test("reads the component's 24 h forecast", () => {
    expect(componentForecastKwh({ components }, "Värmepump")).toBe(23.06);
  });

  test("missing component, attribute or number gives null", () => {
    expect(componentForecastKwh({ components }, "Pool")).toBeNull();
    expect(componentForecastKwh({ components }, undefined)).toBeNull();
    expect(componentForecastKwh({}, "Värmepump")).toBeNull();
    expect(componentForecastKwh(null, "Värmepump")).toBeNull();
    expect(componentForecastKwh({ components: [] }, "Värmepump")).toBeNull();
    expect(componentForecastKwh({ components: { Värmepump: { forecast_24h_kwh: null } } }, "Värmepump")).toBeNull();
    expect(componentForecastKwh({ components: { Värmepump: { forecast_24h_kwh: "x" } } }, "Värmepump")).toBeNull();
  });
});

describe("heatPumpForecast", () => {
  const states = {
    "sensor.loadcast": ["48", { forecast: [], components }] as [string, Record<string, unknown>],
    "sensor.s1156_cop_7_dygn": ["3.1", {}] as [string, Record<string, unknown>],
  };

  test("no heat_pump in the config: nothing", () => {
    expect(heatPumpForecast(makeHass(states), houseConfig)).toBeNull();
  });

  test("forecast electricity, current COP and the heat they give", () => {
    const f = heatPumpForecast(makeHass(states), config)!;
    expect(f.name).toBe("Heat pump");
    expect(f.kwh).toBe(23.06);
    expect(f.cop).toBe(3.1);
    expect(f.heatKwh).toBeCloseTo(71.486, 3);
    const x = heatPumpForecastTexts(makeHass(states), f);
    expect(x.title).toBe("Heat pump, next 24 h");
    expect(x.tiles.map((t) => t.value)).toEqual(["~23 kWh", "3.1", "~71 kWh"]);
  });

  test("COP unavailable: no expected heat, shown as –", () => {
    const hass = makeHass({ ...states, "sensor.s1156_cop_7_dygn": ["unavailable", {}] });
    const f = heatPumpForecast(hass, { ...config, heat_pump: { ...heatPump, name: "S1156" } })!;
    expect(f.cop).toBeNull();
    expect(f.heatKwh).toBeNull();
    const x = heatPumpForecastTexts(hass, f);
    expect(x.title).toBe("S1156, next 24 h");
    expect(x.tiles.map((t) => t.value)).toEqual(["~23 kWh", "–", "–"]);
  });

  test("no LoadCast component: COP still shown", () => {
    const f = heatPumpForecast(makeHass(states), { ...config, loadcast: undefined })!;
    expect(f.kwh).toBeNull();
    expect(f.cop).toBe(3.1);
    expect(f.heatKwh).toBeNull();
  });
});

describe("counterDelta", () => {
  test("last known value minus the one holding at the start", () => {
    const s = steps([[-2, 1000], [3, 1004], [10, 1015], [23, 1023]]);
    expect(counterDelta(s, T0, T0 + 24 * H)).toBe(23);
    expect(counterDelta(s, T0, T0 + 12 * H)).toBe(15);
  });

  test("unavailable along the way or at the end is skipped", () => {
    const s = steps([[0, 1000], [5, NaN], [8, 1010], [23.5, NaN]]);
    expect(counterDelta(s, T0, T0 + 24 * H)).toBe(10);
  });

  test("a reset or a new meter (the counter goes down) is unknown", () => {
    expect(counterDelta(steps([[0, 1000], [6, 1008], [7, 0.4], [20, 9]]), T0, T0 + 24 * H)).toBeNull();
    expect(counterDelta(steps([[0, 1000], [12, 990]]), T0, T0 + 24 * H)).toBeNull();
  });

  test("no known value is unknown; a known start that never changed rose by 0", () => {
    expect(counterDelta(undefined, T0, T0 + 24 * H)).toBeNull();
    expect(counterDelta([], T0, T0 + 24 * H)).toBeNull();
    expect(counterDelta(steps([[0, NaN], [4, NaN]]), T0, T0 + 24 * H)).toBeNull();
    expect(counterDelta(steps([[-3, 1000]]), T0, T0 + 24 * H)).toBe(0);
  });

  test("a counter that comes back mid-period has no baseline: unknown (Codex #40)", () => {
    // Unavailable at the start, back at 05:00: 10 kWh would pass for the whole period
    expect(counterDelta(steps([[-2, NaN], [5, 1000], [23, 1010]]), T0, T0 + 24 * H)).toBeNull();
    // No history before the period at all
    expect(counterDelta(steps([[1, 1000], [23, 1010]]), T0, T0 + 24 * H)).toBeNull();
  });

  test("a numeric start state, or a first reading within 5 minutes, is the baseline", () => {
    expect(counterDelta(steps([[-2, 1000], [23, 1010]]), T0, T0 + 24 * H)).toBe(10);
    expect(counterDelta(steps([[-2, NaN], [4 / 60, 1000], [23, 1010]]), T0, T0 + 24 * H)).toBe(10);
    expect(counterDelta(steps([[-2, NaN], [6 / 60, 1000], [23, 1010]]), T0, T0 + 24 * H)).toBeNull();
  });

  test("energySeries converts Wh to kWh by the entity's unit", () => {
    const hass = makeHass({ "sensor.e": ["5000", { unit_of_measurement: "Wh" }] });
    expect(energySeries(hass, { "sensor.e": steps([[0, 5000]]) }, "sensor.e")).toEqual(steps([[0, 5]]));
    expect(energySeries(hass, {}, "sensor.e")).toBeUndefined();
  });
});

describe("computeHeatPumpReview", () => {
  const energy = steps([[-1, 5000], [12, 5011.5], [23, 5023]]);
  const heat = steps([[-1, 20000], [12, 20036], [23, 20070]]);

  test("used, gave, COP and the forecast for the period", () => {
    const r = computeHeatPumpReview({ name: "Heat pump", energy, heat, forecast24hKwh: 23.06, copYesterday: 3.2 }, T0, T0 + 24 * H);
    expect(r.electricityKwh).toBe(23);
    expect(r.heatKwh).toBe(70);
    expect(r.cop).toBeCloseTo(3.043, 3);
    expect(r.forecastKwh).toBeCloseTo(23.06, 6);
    expect(r.copYesterday).toBe(3.2);
    expect(heatPumpReviewTexts(makeHass({}), r).tiles.map((t) => [t.value, t.sub])).toEqual([
      ["23 kWh", "forecast ~23 kWh"],
      ["70 kWh", ""],
      ["3.0", "yesterday 3.2"],
    ]);
  });

  test("12 h: half the 24 h forecast", () => {
    const r = computeHeatPumpReview({ name: "Heat pump", energy, heat, forecast24hKwh: 23.06, copYesterday: null }, T0 + 12 * H, T0 + 24 * H);
    expect(r.electricityKwh).toBe(11.5);
    expect(r.forecastKwh).toBeCloseTo(11.53, 6);
  });

  test("too little electricity: no COP", () => {
    const r = computeHeatPumpReview(
      { name: "Heat pump", energy: steps([[0, 5000], [3, 5000.3]]), heat: steps([[0, 100], [3, 101]]), forecast24hKwh: null, copYesterday: null },
      T0,
      T0 + 24 * H,
    );
    expect(r.electricityKwh).toBeCloseTo(0.3, 6);
    expect(r.cop).toBeNull();
    expect(r.forecastKwh).toBeNull();
    expect(heatPumpReviewTexts(makeHass({}), r).tiles[2]).toMatchObject({ value: "–", sub: "too little to tell" });
  });

  test("heat counter back only mid-period: heat and COP unknown, not a COP over different times", () => {
    const r = computeHeatPumpReview(
      { name: "Heat pump", energy, heat: steps([[-1, NaN], [12, 20036], [23, 20070]]), forecast24hKwh: null, copYesterday: null },
      T0,
      T0 + 24 * H,
    );
    expect(r.electricityKwh).toBe(23);
    expect(r.heatKwh).toBeNull();
    expect(r.cop).toBeNull();
  });

  test("a reset heat counter: heat and COP unknown, electricity kept", () => {
    const r = computeHeatPumpReview(
      { name: "Heat pump", energy, heat: steps([[0, 20000], [6, 3]]), forecast24hKwh: 23, copYesterday: 0 },
      T0,
      T0 + 24 * H,
    );
    expect(r.electricityKwh).toBe(23);
    expect(r.heatKwh).toBeNull();
    expect(r.cop).toBeNull();
    // A COP of 0 is no COP
    expect(r.copYesterday).toBeNull();
    expect(heatPumpReviewTexts(makeHass({}), r).tiles.map((t) => t.value)).toEqual(["23 kWh", "–", "–"]);
  });
});

describe("Review input", () => {
  const hass = makeHass({
    "sensor.garage_varmepump_energy": ["5023", { unit_of_measurement: "kWh" }],
    "sensor.s1156_producerad_varme_totalt": ["20070", { unit_of_measurement: "kWh" }],
    "sensor.s1156_cop_i_gar": ["3.2", {}],
  });
  const history = {
    "sensor.garage_varmepump_energy": steps([[-1, 5000], [23, 5023]]),
    "sensor.s1156_producerad_varme_totalt": steps([[-1, 20000], [23, 20070]]),
  };

  test("the counters are fetched with the rest of the history", () => {
    const ids = reviewEntities(config);
    expect(ids).toContain("sensor.garage_varmepump_energy");
    expect(ids).toContain("sensor.s1156_producerad_varme_totalt");
  });

  test("without heat_pump nothing is added", () => {
    expect(reviewEntities(houseConfig)).not.toContain("sensor.garage_varmepump_energy");
    const r = computeReview(buildReviewInput(hass, houseConfig, history, T0, T0 + 24 * H));
    expect(r.heatPump).toBeNull();
  });

  test("history, LoadCast at the start and yesterday's COP make the heat pump's review", () => {
    const r = computeReview(buildReviewInput(hass, config, history, T0, T0 + 24 * H, { components }));
    expect(r.heatPump).toMatchObject({ electricityKwh: 23, heatKwh: 70, copYesterday: 3.2 });
    expect(r.heatPump?.forecastKwh).toBeCloseTo(23.06, 6);
    // LoadCast's history missing: no forecast, the rest stays
    expect(computeReview(buildReviewInput(hass, config, history, T0, T0 + 24 * H, null)).heatPump?.forecastKwh).toBeNull();
  });
});
