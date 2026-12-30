import { html, nothing, svg } from "lit";
import {
  chartScale,
  pricePeriodMs,
  readPrices,
  chargeByHour,
  netDemandKwh,
  peakIndex,
  readChargePlan,
  readLoadCast,
  readSolarByHour,
  readSolarP10ByHour,
  solarTakeoverIndex,
  sumKwh,
  usableBatteryKwh,
  vehicleByHour,
  type ForecastHour,
  type SolarHour,
} from "../forecast";
import { formatEnergy, formatNumber, formatPercent, formatUntil, readNumber } from "../hass";
import { heatPumpForecast, type HeatPumpForecast } from "../heatpump";
import { COLORS, type LoadState } from "../model";
import { t } from "../strings";
import type { HomeAssistant } from "../types";
import type { ViewContext } from "./context";

const W = 400;
/** Share of grid-charged energy that comes back out of the batteries. */
const ROUND_TRIP = 0.9;
const PLOT_H = 76;
const SVG_H = 96;

const hh = (d: Date): string => String(d.getHours()).padStart(2, "0");

/** Dashed grid lines with their value (kWh per hour) at the right edge. */
const grid = (ticks: number[], y: (v: number) => number) =>
  ticks.map(
    (v) => svg`
      <line x1="0" y1=${y(v).toFixed(1)} x2=${W} y2=${y(v).toFixed(1)} stroke="var(--nff-track)" stroke-dasharray="3 4"></line>
      <text x=${W} y=${(y(v) - 2).toFixed(1)} text-anchor="end">${t("forecast.axis", { value: String(v) })}</text>
    `,
  );

/** "EV 46 % → 80 %", or "Guest car 7.3 kWh of 40 kWh" when the level is unknown. */
export const vehicleLabel = (hass: HomeAssistant, v: LoadState): string =>
  v.guest
    ? t("last.vehicle_guest", {
        name: v.name,
        charged: formatEnergy(hass, v.guest.chargedKwh),
        target: formatEnergy(hass, v.guest.targetKwh),
      })
    : t("last.vehicle", {
        name: v.name,
        soc: formatPercent(hass, v.soc as number),
        limit: formatPercent(hass, v.socLimit as number),
      });

/** A vehicle's planned charging on top of the home demand, per hour. */
export interface VehicleLayer {
  kwh: number[];
  color: string;
}

const chart = (hours: ForecastHour[], ev: VehicleLayer | null, charge: number[] | null) => {
  const evTop = (i: number) => hours[i].kwh + (ev?.kwh[i] ?? 0);
  const top = (i: number) => evTop(i) + (charge?.[i] ?? 0);
  const scale = chartScale(Math.max(...hours.map((h, i) => Math.max(h.p90, top(i)))));
  const max = scale.max;
  const step = W / hours.length;
  const x = (i: number) => step / 2 + step * i;
  const y = (v: number) => PLOT_H - (v / max) * PLOT_H;
  const line = hours.map((h, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(h.kwh).toFixed(1)}`).join(" ");
  const band =
    hours.map((h, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(h.p90).toFixed(1)}`).join(" ") +
    " " +
    hours
      .map((h, i) => ({ h, i }))
      .reverse()
      .map(({ h, i }) => `L${x(i).toFixed(1)} ${y(h.p10).toFixed(1)}`)
      .join(" ") +
    " Z";
  // Stepped: the car charges in whole hours, a smooth line would suggest it ramps.
  const stepped = (lo: (i: number) => number, hi: (i: number) => number) =>
    hours
      .map((_, i) => {
        const x0 = (step * i).toFixed(1);
        const x1 = (step * (i + 1)).toFixed(1);
        return hi(i) - lo(i) > 0.001
          ? `M${x0} ${y(lo(i)).toFixed(1)} L${x0} ${y(hi(i)).toFixed(1)} L${x1} ${y(hi(i)).toFixed(1)} L${x1} ${y(lo(i)).toFixed(1)} Z`
          : "";
      })
      .join(" ");
  const evArea = ev ? stepped((i) => hours[i].kwh, evTop) : "";
  // Grid charging of the batteries on top: it is bought on top of the demand
  const chargeArea = charge ? stepped(evTop, top) : "";
  const peak = peakIndex(hours);
  const peakEnd = new Date(hours[peak].start.getTime() + 3_600_000);
  const ticks = hours
    .map((h, i) => ({ h, i }))
    .filter(({ h, i }) => i > 1 && h.start.getHours() % 6 === 0);

  return svg`
    <svg class="chart" viewBox="0 0 ${W} ${SVG_H}" role="img" aria-label=${t("forecast.title")}>
      ${grid(scale.ticks, y)}
      <path d=${band} fill=${COLORS.demand} fill-opacity="0.2"></path>
      ${evArea && ev ? svg`<path d=${evArea} fill=${ev.color} fill-opacity="0.55"></path>` : nothing}
      ${chargeArea ? svg`<path d=${chargeArea} fill=${COLORS.battery} fill-opacity="0.6"></path>` : nothing}
      <path d=${line} fill="none" stroke=${COLORS.demand} stroke-width="2" stroke-linejoin="round"></path>
      <line x1="0" y1=${PLOT_H + 0.5} x2=${W} y2=${PLOT_H + 0.5} stroke="var(--nff-track)"></line>
      <circle cx=${x(0)} cy=${y(hours[0].kwh)} r="3.5" fill=${COLORS.demand}></circle>
      <text x=${Math.min(x(peak) + 8, W - 70)} y="10">${t("forecast.peak", { from: hh(hours[peak].start), to: hh(peakEnd) })}</text>
      <text x="0" y=${SVG_H - 2}>${t("forecast.now")}</text>
      ${ticks.map(({ h, i }) => svg`<text x=${x(i) - 7} y=${SVG_H - 2}>${hh(h.start)}</text>`)}
    </svg>
  `;
};

/** Solcast for the same hours: P50 as a filled curve, P10-P90 as a band. */
const solarChart = (hours: ForecastHour[], solar: SolarHour[]) => {
  const scale = chartScale(Math.max(...solar.map((s) => s.p90)));
  const max = scale.max;
  const step = W / hours.length;
  const x = (i: number) => step / 2 + step * i;
  const y = (v: number) => PLOT_H - (v / max) * PLOT_H;
  const path = (pick: (s: SolarHour) => number) =>
    solar.map((s, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(pick(s)).toFixed(1)}`).join(" ");
  const band =
    path((s) => s.p90) +
    " " +
    solar
      .map((s, i) => ({ s, i }))
      .reverse()
      .map(({ s, i }) => `L${x(i).toFixed(1)} ${y(s.p10).toFixed(1)}`)
      .join(" ") +
    " Z";
  const area = `${path((s) => s.p50)} L${x(solar.length - 1).toFixed(1)} ${PLOT_H} L${x(0).toFixed(1)} ${PLOT_H} Z`;
  const ticks = hours
    .map((h, i) => ({ h, i }))
    .filter(({ h, i }) => i > 1 && h.start.getHours() % 6 === 0);
  return svg`
    <svg class="chart" viewBox="0 0 ${W} ${SVG_H}" role="img" aria-label=${t("forecast.solar_title")}>
      ${grid(scale.ticks, y)}
      <path d=${band} fill=${COLORS.solar} fill-opacity="0.18"></path>
      <path d=${area} fill=${COLORS.solar} fill-opacity="0.35"></path>
      <path d=${path((s) => s.p50)} fill="none" stroke=${COLORS.solar} stroke-width="2" stroke-linejoin="round"></path>
      <line x1="0" y1=${PLOT_H + 0.5} x2=${W} y2=${PLOT_H + 0.5} stroke="var(--nff-track)"></line>
      <text x="0" y=${SVG_H - 2}>${t("forecast.now")}</text>
      ${ticks.map(({ h, i }) => svg`<text x=${x(i) - 7} y=${SVG_H - 2}>${hh(h.start)}</text>`)}
    </svg>
  `;
};

/** The heat pump block's title and tiles ("–" for what is not known). */
export const heatPumpForecastTexts = (hass: HomeAssistant, f: HeatPumpForecast) => ({
  title: t("heat_pump.forecast_title", { name: f.name }),
  tiles: [
    { key: "electricity", label: t("heat_pump.electricity"), value: f.kwh !== null ? `~${formatEnergy(hass, f.kwh)}` : "–", sub: t("heat_pump.forecast") },
    { key: "cop", label: t("heat_pump.cop"), value: f.cop !== null ? formatNumber(hass, f.cop, 1) : "–", sub: t("heat_pump.cop_now") },
    { key: "heat", label: t("heat_pump.heat"), value: f.heatKwh !== null ? `~${formatEnergy(hass, f.heatKwh)}` : "–", sub: t("heat_pump.expected") },
  ],
});

const heatPumpBlock = (ctx: ViewContext) => {
  const f = heatPumpForecast(ctx.hass, ctx.config);
  if (!f) return nothing;
  const x = heatPumpForecastTexts(ctx.hass, f);
  const entity: Record<string, string | undefined> = {
    electricity: ctx.config.loadcast?.forecast,
    cop: ctx.config.heat_pump?.cop,
  };
  return html`
    <div class="heat-pump">
      <span class="section-title">${x.title}</span>
      <div class="hp-tiles">
        ${x.tiles.map(
          (tile) => html`<div class="stat" @click=${() => ctx.moreInfo(entity[tile.key])}>
            <span class="muted">${tile.label}</span><b>${tile.value}</b><span class="muted">${tile.sub}</span>
          </div>`,
        )}
      </div>
    </div>
  `;
};

/** Everything Forecast shows, computed once - shared with the display snapshot. */
export const forecastData = (ctx: ViewContext) => {
  const { hass, config, model: m, now } = ctx;
  const hours = readLoadCast(hass, config.loadcast?.forecast, now);
  const error = readNumber(hass, config.loadcast?.error);
  const solarTomorrow = readNumber(hass, config.solar?.forecast_tomorrow);

  const solarP10 = readSolarP10ByHour(hass, config.solar?.forecast_entities);
  const takeover = solarTakeoverIndex(hours, solarP10);
  const homeDemand = netDemandKwh(hours, solarP10, takeover ?? hours.length);
  const usable = usableBatteryKwh(m.batteries);

  // Vehicles below their limit: planned charging is bought from the grid (and
  // shown in the chart); without a plan the energy is counted against the batteries.
  const vehicles = m.vehicles
    .filter((v) => v.home !== false && (v.toLimitKwh ?? 0) > 0.5)
    .map((v) => {
      const plan = v.plan && v.plan.end > now ? v.plan : null;
      return { v, kwh: v.toLimitKwh as number, plan, byHour: plan ? vehicleByHour(hours, v.toLimitKwh as number, plan, now) : null };
    })
    // A guest stops at its own unknown limit: without a plan it only counts while it charges
    .filter((x) => !x.v.guest || x.plan !== null || x.v.powerW >= 100);
  const planned = vehicles.filter((x) => x.byHour);
  const evLayer: VehicleLayer | null = planned.length
    ? { kwh: hours.map((_, i) => planned.reduce((s, x) => s + (x.byHour as number[])[i], 0)), color: planned[0].v.color }
    : null;
  const unplannedKwh = vehicles.filter((x) => !x.plan).reduce((s, x) => s + x.kwh, 0);
  const evTotal = vehicles.reduce((s, x) => s + x.kwh, 0);
  const demand = homeDemand + unplannedKwh;
  const scale = Math.max(demand, usable ?? 0, 0.1);

  // Solcast per hour for the same hours (P50 for the chart)
  const solarMap = readSolarByHour(hass, config.solar?.forecast_entities);
  const solar = hours.length && hours.every((h) => solarMap.has(h.start.getTime()))
    ? hours.map((h) => solarMap.get(h.start.getTime()) as SolarHour)
    : hours.length && solarMap.size
      ? hours.map((h) => solarMap.get(h.start.getTime()) ?? { p10: 0, p50: 0, p90: 0 })
      : null;
  const solarTotal = solar ? solar.reduce((s, x) => s + x.p50, 0) : null;

  // Planned grid charging of the batteries
  const charges = config.battery_plan ? readChargePlan(hass, config.battery_plan, now) : null;
  const chargeLayer = charges?.some((w) => (w.kwh ?? 0) > 0) ? chargeByHour(hours, charges, now) : null;
  const plannedKwh = chargeLayer ? chargeLayer.reduce((s, v) => s + v, 0) : 0;
  // The verdict hour by hour up to solar takeover: charging only helps if it
  // comes before the batteries run out, and charging after takeover does not count
  const horizon = takeover ?? hours.length;
  // Room above the reserve: charging beyond it cannot be stored (Codex #34)
  const room = m.batteries
    .filter((b) => b.capacityKwh !== null && b.soc !== null)
    .reduce((sum, b) => sum + ((100 - b.reserveSoc) / 100) * (b.capacityKwh as number), 0);
  let level = (usable ?? 0) - unplannedKwh;
  let worst = level;
  let plannedInTime = 0;
  let runOut: Date | null = null;
  // Each hour's need (prorated), for sizing a suggestion
  const needs: number[] = [];
  for (let i = 0; i < horizon; i++) {
    plannedInTime += chargeLayer?.[i] ?? 0;
    // The hour now running counts only for the part still ahead (Codex #35)
    const hourEnd = hours[i].start.getTime() + 3_600_000;
    const ahead = Math.min(Math.max((hourEnd - now.getTime()) / 3_600_000, 0), 1);
    const need = Math.max(hours[i].kwh - (solarP10.get(hours[i].start.getTime()) ?? 0), 0) * ahead;
    needs.push(need);
    const charge = chargeLayer?.[i] ?? 0;
    const start = level;
    level = Math.min(start + charge - need, room);
    worst = Math.min(worst, level);
    if (level < 0 && runOut === null) {
      // Part way into the hour, at the net rate: charging arrives over the hour too (Codex #35)
      const from = Math.max(hours[i].start.getTime(), now.getTime());
      const net = need - charge;
      const frac = net > 0 ? Math.min(Math.max(start / net, 0), 1) : 0;
      runOut = new Date(from + frac * (hourEnd - from));
    }
  }
  const verdict =
    usable === null
      ? null
      : usable >= demand
        ? { ok: true, text: t("last.covered", { margin: formatEnergy(hass, usable - demand) }) }
        : plannedInTime > 0.5 && worst >= 0
          ? { ok: true, text: t("last.covered_planned", { planned: formatEnergy(hass, plannedInTime) }) }
          : plannedInTime > 0.5
            ? { ok: false, text: t("last.short_planned", { missing: formatEnergy(hass, -worst), planned: formatEnergy(hass, plannedInTime) }) }
            : { ok: false, text: t("last.short", { missing: formatEnergy(hass, demand - usable) }) };

  const at = (d: Date) => {
    const u = formatUntil(hass, d, now);
    return u.tomorrow ? t("forecast.tomorrow_at", { time: u.time }) : u.time;
  };

  // Short and nothing (enough) planned: when the batteries run out, and the
  // cheapest way to cover the rest until solar. Price period by price period,
  // every missing kWh comes either straight from the grid at that time or from
  // charging in an earlier, cheaper period (round-trip losses, charging rate,
  // room in the batteries and planned charging all counted). Never buys
  // expensive power when cheaper comes. A suggestion from the prices, not a plan.
  const missing = verdict && !verdict.ok ? Math.max(-worst, 0) : 0;
  const suggestion: { label: string; sub: string | null; value: string }[] = [];
  if (missing > 0.5 && runOut) {
    suggestion.push({ label: t("last.runout", { runout: at(runOut) }), sub: null, value: `~${formatEnergy(hass, missing)}` });
    const horizonEnd = horizon < hours.length ? hours[horizon].start.getTime() : hours[hours.length - 1].start.getTime() + 3_600_000;
    // A per-hour series (need or planned charging, both for the part of the hour
    // after now) between two instants
    const between = (series: number[], a: number, z: number) =>
      hours.slice(0, horizon).reduce((sum, h, i) => {
        const ha = Math.max(h.start.getTime(), now.getTime());
        const hz = h.start.getTime() + 3_600_000;
        const o = Math.min(hz, z) - Math.max(ha, a);
        return o > 0 ? sum + ((series[i] ?? 0) * o) / Math.max(hz - ha, 1) : sum;
      }, 0);
    const prices = readPrices(hass, config.grid?.price, now);
    const step = pricePeriodMs(prices);
    const periods = prices
      .map((p) => ({ a: Math.max(p.start.getTime(), now.getTime()), z: p.start.getTime() + step, price: p.value }))
      .filter((p) => p.z > now.getTime() && p.a < horizonEnd)
      .map((p) => ({ ...p, z: Math.min(p.z, horizonEnd) }));
    const unit = String(hass.states[config.grid?.price ?? ""]?.attributes?.unit_of_measurement ?? "");
    const fmtPrice = (v: number) => `${formatNumber(hass, v, 2)}${unit ? ` ${unit}` : ""}`;
    if (!periods.length) {
      suggestion[0].sub = t("last.no_prices");
    } else {
      const kw = m.batteries.reduce((sum, b) => sum + (b.maxChargeKw ?? 0), 0);
      const n = periods.length;
      const need = periods.map((p) => between(needs, p.a, p.z));
      const planned = periods.map((p) => between(chargeLayer ?? [], p.a, p.z));
      // Grid energy each period may still take for charging
      const cap = periods.map((p) => (kw > 0 ? (kw * (p.z - p.a)) / 3_600_000 : Infinity));
      const charged = new Array<number>(n).fill(0); // grid kWh for extra charging
      const direct = new Array<number>(n).fill(0); // grid kWh straight to the home
      const lvl = new Array<number>(n).fill(0); // stored energy after each period
      // The same start as the verdict: a vehicle without a plan draws on the batteries (Codex #37)
      let level = (usable ?? 0) - unplannedKwh;
      for (let k = 0; k < n; k++) {
        let next = level + planned[k] - need[k];
        while (next < -1e-6) {
          // The cheapest earlier period that can still charge and has room until k
          let best = -1;
          let bestCost = periods[k].price;
          for (let j = 0; j < k; j++) {
            const cost = periods[j].price / ROUND_TRIP;
            if (cost < bestCost - 1e-9 && cap[j] > 1e-6) {
              let space = Infinity;
              for (let q = j; q < k; q++) space = Math.min(space, room - lvl[q]);
              if (space > 1e-6) {
                best = j;
                bestCost = cost;
              }
            }
          }
          if (best < 0) {
            direct[k] += -next;
            next = 0;
            break;
          }
          let space = Infinity;
          for (let q = best; q < k; q++) space = Math.min(space, room - lvl[q]);
          const e = Math.min(-next, space, cap[best] * ROUND_TRIP);
          charged[best] += e / ROUND_TRIP;
          cap[best] -= e / ROUND_TRIP;
          for (let q = best; q < k; q++) lvl[q] += e;
          next += e;
        }
        level = Math.min(Math.max(next, 0), room);
        lvl[k] = level;
      }
      // Contiguous periods of the same kind and price become one row, in time order
      const rows: { kind: "charge" | "direct"; a: number; z: number; kwh: number; cost: number }[] = [];
      for (let k = 0; k < n; k++) {
        for (const [kind, kwh] of [["charge", charged[k]], ["direct", direct[k]]] as const) {
          if (kwh < 0.05) continue;
          const last = rows.filter((r) => r.kind === kind).pop();
          // Only neighbours at about the same price: 2.80 and 0.50 must not average out
          const avg = last ? last.cost / last.kwh : 0;
          if (last && Math.abs(last.z - periods[k].a) < 1000 && Math.abs(periods[k].price - avg) <= 0.15 * Math.abs(avg) + 0.02) {
            last.z = periods[k].z;
            last.kwh += kwh;
            last.cost += kwh * periods[k].price;
          } else rows.push({ kind, a: periods[k].a, z: periods[k].z, kwh, cost: kwh * periods[k].price });
        }
      }
      // The four largest in time order; whatever is left as one line, so many
      // small purchases never vanish (Codex #37)
      const top = [...rows].sort((x, y) => y.kwh - x.kwh).slice(0, 4);
      const rest = rows.filter((r) => !top.includes(r)).reduce((sum, r) => sum + r.kwh, 0);
      top
        .filter((r) => r.kwh > 0.1)
        .sort((x, y) => x.a - y.a)
        .forEach((r) =>
          suggestion.push({
            label: t(r.kind === "charge" ? "last.opt_charge" : "last.opt_direct", { from: at(new Date(r.a)), to: at(new Date(r.z)) }),
            sub: t("last.opt_sub", { price: fmtPrice(r.cost / r.kwh) }),
            value: `~${formatEnergy(hass, r.kwh)}`,
          }),
        );
      if (rest > 0.1) suggestion.push({ label: t("last.opt_rest"), sub: null, value: `~${formatEnergy(hass, rest)}` });
      const lastEnd = periods[n - 1].z;
      if (lastEnd < horizonEnd - 60_000) suggestion[0].sub = t("last.prices_until", { until: at(new Date(lastEnd)) });
    }
  }
  return {
    hours, error, solarTomorrow, takeover, homeDemand, usable, vehicles, evLayer, evTotal, demand, scale, at,
    solar, solarTotal, charges, chargeLayer, plannedKwh, verdict, suggestion,
  };
};

export const renderForecast = (ctx: ViewContext) => {
  const { hass, config } = ctx;
  const {
    hours, error, solarTomorrow, takeover, homeDemand, usable, vehicles, evLayer, evTotal, scale, at,
    solar, solarTotal, charges, chargeLayer, plannedKwh, verdict, suggestion,
  } = forecastData(ctx);

  return html`
    <div class="view">
      <div class="row">
        <span class="section-title">${t("forecast.title")}</span>
        ${hours.length
          ? html`<b style="font-size: 13px">~${formatEnergy(hass, sumKwh(hours))}${evTotal > 0
              ? html` <span style="color: ${vehicles[0].v.color}">${t("forecast.plus_vehicle", { energy: formatEnergy(hass, evTotal) })}</span>`
              : nothing}${plannedKwh > 0.5
              ? html` <span style="color: ${COLORS.battery}">${t("forecast.plus_charge", { energy: formatEnergy(hass, plannedKwh) })}</span>`
              : nothing}</b>`
          : nothing}
      </div>
      ${hours.length
        ? html`
            ${chart(hours, evLayer, chargeLayer)}
            <span class="muted" style="font-size: 12px">
              ${t("forecast.band")}${error !== null
                ? html` · ${t("forecast.error", { value: `${formatNumber(hass, error, 1)} %` })}`
                : nothing}
            </span>
            ${solar
              ? html`
                  <div class="row">
                    <span class="section-title">${t("forecast.solar_title")}</span>
                    <b style="font-size: 13px; color: ${COLORS.solar}">~${formatEnergy(hass, solarTotal as number)}</b>
                  </div>
                  ${(solarTotal as number) > 0.05
                    ? html`${solarChart(hours, solar)}<span class="muted" style="font-size: 12px">${t("forecast.solar_band")}</span>`
                    : html`<span class="muted" style="font-size: 12px">${t("forecast.solar_none")}</span>`}
                `
              : nothing}

            <div class="section-title">${t("last.title")}</div>
            <div class="battery-bar">
              <div class="row">
                <span class="muted">
                  ${takeover !== null
                    ? t("last.demand_until", { hour: `${hh(hours[takeover].start)}:00` })
                    : t("last.demand_24h")}
                </span>
                <b>~${formatEnergy(hass, homeDemand)}</b>
              </div>
              <div class="track"><span style="width: ${(homeDemand / scale) * 100}%; background: ${COLORS.demand}"></span></div>
            </div>
            ${vehicles.map(
              (x) => html`
                <div class="battery-bar">
                  <div class="row">
                    <span class="muted">
                      ${vehicleLabel(hass, x.v)}
                      <br />${x.plan
                        ? t("last.vehicle_planned", { from: at(x.plan.start), to: at(x.plan.end) })
                        : t("last.vehicle_unplanned")}
                    </span>
                    <b style="color: ${x.v.color}">~${formatEnergy(hass, x.kwh)}</b>
                  </div>
                  ${x.plan
                    ? nothing
                    : html`<div class="track"><span style="width: ${(x.kwh / scale) * 100}%; background: ${x.v.color}"></span></div>`}
                </div>
              `,
            )}
            ${usable !== null
              ? html`
                  <div class="battery-bar">
                    <div class="row">
                      <span class="muted">${t("last.usable")}</span>
                      <b style="color: ${COLORS.battery}">${formatEnergy(hass, usable)}</b>
                    </div>
                    <div class="track"><span style="width: ${(usable / scale) * 100}%; background: ${COLORS.battery}"></span></div>
                  </div>
                  ${charges
                    ? charges.length
                      ? charges.map(
                          (w) => html`
                            <div class="battery-bar">
                              <div class="row">
                                <span class="muted">
                                  ${t("last.charge", { from: at(w.start), to: at(w.end) })}${w.name || w.targetSoc !== null
                                    ? html`<br />${t("last.charge_to", {
                                        name: w.name,
                                        soc: w.targetSoc !== null ? formatPercent(hass, w.targetSoc) : "?",
                                      })}`
                                    : nothing}
                                </span>
                                <b style="color: ${COLORS.battery}">${w.kwh !== null ? `~${formatEnergy(hass, w.kwh)}` : "?"}</b>
                              </div>
                            </div>
                          `,
                        )
                      : html`<div class="muted" style="font-size: 12px">${t("last.charge_none")}</div>`
                    : nothing}
                  <div class="verdict">${verdict?.text}</div>
                  ${suggestion.map(
                    (r) => html`
                      <div class="battery-bar">
                        <div class="row">
                          <span class="muted">${r.label}${r.sub ? html`<br />${r.sub}` : nothing}</span>
                          <b style="color: ${COLORS.battery}">${r.value}</b>
                        </div>
                      </div>
                    `,
                  )}
                `
              : html`<div class="muted" style="font-size: 12px">${t("last.no_capacity")}</div>`}
          `
        : html`<div class="muted">${t("forecast.unavailable")}</div>`}

      ${heatPumpBlock(ctx)}

      ${solarTomorrow !== null
        ? html`<div class="tiles">
            <div class="tile" @click=${() => ctx.moreInfo(config.solar?.forecast_tomorrow)}>
              <span class="muted">${t("tile.solar_tomorrow")}</span>
              <b>~${formatEnergy(hass, solarTomorrow)}</b>
            </div>
          </div>`
        : nothing}
    </div>
  `;
};
