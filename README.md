<p align="center"><img src="https://raw.githubusercontent.com/MarkusHogsved/power-flow-card-now-flow-forecast/main/assets/icon.png" width="128" alt="Power Flow Card - Now / Flow / Forecast"></p>

# Power Flow Card – Now / Flow / Forecast

**A home energy card for Home Assistant with four views:**

- **Now** – what is happening right now: power flowing between solar, grid,
  home and batteries, every battery's charge level, the large loads that are
  running, and phase currents against the main fuse.
- **Flow** – where every watt comes from and where it goes, as a Sankey
  diagram, plus battery status and today's solar, bought and sold energy.
- **Forecast** – will the batteries last? Home demand for the next 24 hours
  from [LoadCast](https://github.com/MarkusHogsved/LoadCast) (with its
  uncertainty band). What the batteries must supply – demand minus the
  cautious (P10) solar forecast, hour by hour, until solar takes over – is
  compared with the usable energy above each battery's reserve.
- **Review** – how did the last 12 or 24 hours go? Energy bought and sold
  and what it cost, solar, the main battery's lowest level, a chart of the
  hourly price with grid import and battery level, and *What happened*:
  every battery charge and large-load run with the price paid against the
  cheapest window of the same length in the period.

<p align="center">
  <img src="https://raw.githubusercontent.com/MarkusHogsved/power-flow-card-now-flow-forecast/main/docs/images/now.png" width="24%" alt="Now view">
  <img src="https://raw.githubusercontent.com/MarkusHogsved/power-flow-card-now-flow-forecast/main/docs/images/flow.png" width="24%" alt="Flow view">
  <img src="https://raw.githubusercontent.com/MarkusHogsved/power-flow-card-now-flow-forecast/main/docs/images/forecast.png" width="24%" alt="Forecast view">
  <img src="https://raw.githubusercontent.com/MarkusHogsved/power-flow-card-now-flow-forecast/main/docs/images/review.png" width="24%" alt="Review view">
</p>
<p align="center"><sub>Now · Flow · Forecast · Review – a real house on an October morning: 60 kWh home battery, two UPS batteries, water heater running, charged overnight in the cheapest hours.</sub></p>

A status line above the views always answers the first question – *are we
buying from the grid?* – and shows the spot price.

Every entity is configured; nothing is tied to a particular inverter or
brand. Only `home` is required. Everything you leave out (solar, grid,
batteries, loads, phases, LoadCast) simply does not appear.

## Installation (HACS)

1. HACS → ⋮ → *Custom repositories* → add
   `https://github.com/MarkusHogsved/power-flow-card-now-flow-forecast`,
   type *Dashboard*.
2. Install **Power Flow Card - Now / Flow / Forecast** and reload the browser.

## Configuration

```yaml
type: custom:power-flow-card-now-flow-forecast
default_view: now            # now | flow | forecast | review | price
home:
  entity: sensor.home_power
solar:
  entity: sensor.solar_power
  today_energy: sensor.solar_energy_today
  forecast_today: sensor.solcast_pv_forecast_forecast_today
  forecast_tomorrow: sensor.solcast_pv_forecast_forecast_tomorrow
  forecast_entities:          # Solcast sensors with detailedForecast
    - sensor.solcast_pv_forecast_forecast_today
    - sensor.solcast_pv_forecast_forecast_tomorrow
grid:
  entity: sensor.grid_power   # positive = import
  price: sensor.nordpool_kwh_se3_sek_3_10_025
  today_import: sensor.grid_import_today
  today_export: sensor.grid_export_today
  today_cost: sensor.tibber_accumulated_cost
batteries:
  - name: Solar battery
    state_of_charge: sensor.growatt_battery_soc
    charge_entity: [sensor.bms_1_charge_power, sensor.bms_2_charge_power]
    discharge_entity: [sensor.bms_1_discharge_power, sensor.bms_2_discharge_power]
    capacity_kwh: 60
    reserve_soc: 10
  - name: UPS basement
    state_of_charge: sensor.victron_soc
    entity: sensor.victron_battery_power   # positive = charging
    inside_home: true
  - name: UPS garage
    state_of_charge: sensor.anker_soc
    entity: sensor.anker_charger_plug_power
    inside_home: true
large_loads:                  # only shown while running
  - name: EV
    entity: sensor.ev_charger_power
    icon: mdi:car-electric
    threshold: 100
  - name: Water heater
    entity: sensor.water_heater_power
    icon: mdi:water-boiler
  - name: Washing machine
    entity: sensor.washing_machine_power
    icon: mdi:washing-machine
loads:                        # always listed under "Other"
  - name: Garage
    entity: sensor.garage_power
  - name: Workshop
    entity: sensor.workshop_power
phases:
  - sensor.current_l1
  - sensor.current_l2
  - sensor.current_l3
fuse_current: 25
loadcast:
  forecast: sensor.loadcast_forecast_next_24_h
  error: sensor.loadcast_forecast_error_yesterday
battery_plan: sensor.home_battery_charge_plan
heat_pump:
  name: Heat pump
  cop: sensor.heat_pump_cop_7_days
  cop_yesterday: sensor.heat_pump_cop_yesterday
  energy: sensor.heat_pump_energy
  heat: sensor.heat_pump_produced_heat_total
  loadcast_component: Heat pump
```

### Options

| Key | Description |
|---|---|
| `home.entity` | **Required.** Total home consumption (W or kW). |
| `default_view` | View shown first: `now` (default), `flow`, `forecast`, `review` or `price`. The last view you picked is remembered per device. |
| `views` | Which views the card offers, in that order (default all). With one view the tabs are hidden, e.g. `views: [price]` for a price card of its own. |
| `now_layout` | How Now draws the flows: `classic` (default) or `tree` – sources above the home, the home's buildings (`loads[]`, plus the house itself) below it and each running large load under its building. Switch back by removing the key. |
| `home.name` / `home.icon` | Tree layout: name and icon of the house – what is left of the home when the `loads[]` are taken away. Default *House*, `mdi:home`. |
| `show_header` | The status line and price at the top (default `true`). |
| `view_key` | Give each card its own key if you have several on one dashboard, so they remember their views separately. |
| `solar.entity` | Solar production power. |
| `solar.today_energy` | Energy produced today (kWh). |
| `solar.forecast_today` | Forecast total for today (kWh), shown next to the solar node in Now. |
| `solar.forecast_tomorrow` | Forecast total for tomorrow (kWh). |
| `solar.forecast_entities` | Sensors with a Solcast-style `detailedForecast` attribute. Used to find the hour when solar (P10, the cautious estimate) covers the forecast demand. |
| `grid.entity` | Grid power, positive = import. `invert_state: true` if yours is the other way round. |
| `grid.price` | Current electricity price. |
| `grid.today_import` / `grid.today_export` | Energy bought / sold today (kWh). Bought today is also shown under the grid node in Now. |
| `grid.today_cost` | What today's purchases cost, e.g. Tibber's *accumulated cost*. Shown under the grid node in Now, with the sensor's own unit. |
| `grid.sell_price` | What a sold kWh earns, when it differs from `grid.price` – e.g. a template that adds fees, taxes and VAT to bought energy only. Review values sold energy and export events with it. Default: `grid.price`. |
| `grid.price_name` | Label above the price in the header. Default *Spot price*. |
| `grid.import_reason` | Why the home is buying from the grid. The entity's state is a short reason; optional attributes `until` (ISO time it ends) and `detail` (a longer explanation). Shown under the header while importing, as *reason · until 12:00*, with an info button for the detail. Typically a template sensor that reads what your automations have set up. |
| `batteries[]` | `state_of_charge` (required), `entity` (power, positive = charging; one entity or a list that is summed; `invert_state` flips it) or `charge_entity` + `discharge_entity` (both positive, each one entity or a list), `name`, `icon`, `capacity_kwh` and `reserve_soc` (needed for *Will the battery last?*). |
| `batteries[].max_charge_kw` | How fast the battery charges from the grid (kW). When the batteries fall short and no charging is planned, Forecast says when they run out and the cheapest way to cover the rest until solar: per price period, straight from the grid or charged in an earlier, cheaper period (round-trip losses, this rate, room in the batteries and planned charging counted). Without it charging is not limited by rate. |
| `batteries[].inside_home` | `true` for a battery that charges from the home's own consumption, e.g. a UPS on a socket. Its level and power are shown, but it is left out of the flows and the Sankey, so its charging is not counted twice. Add its power sensor to `large_loads[]` as well (with `under`) to draw the charging under its building; Review still lists it once. |
| `large_loads[]` | `entity`, `name`, `icon`, `color`, `threshold` (W, default 30). Shown under *Running now* only at or above the threshold. |
| `large_loads[].soc` | A vehicle's battery level (%), shown on its tile. Tapping the tile unfolds its power and battery level over the last 12 h in one chart. In Review, the vehicle's charges show battery level from → to, and tapping one unfolds the same chart for that charge. |
| `large_loads[].soc_limit` | Charge limit: an entity (%), e.g. the car's charging limit, or a fixed number. The tile shows *61 % → 80 %*, or *at limit*. |
| `large_loads[].capacity_kwh` | Battery size (kWh). Adds energy left to the limit, finish time at the current power and the cost at the current spot price. |
| `large_loads[].charge_efficiency` | Share of the energy that ends up in the battery, default 0.9. |
| `large_loads[].charge_plan` | `[start, end]` – two entities holding the planned charging window (date and time, e.g. `input_datetime` helpers of a smart charging automation). Forecast draws the energy left to the limit in that window and counts it as bought from the grid; without a plan it is counted against the batteries. |
| `large_loads[].presence` | Whether the vehicle counts: its `device_tracker` and/or an on/off switch, one entity or a list. Forecast leaves it out unless each is `home` or `on` (unknown/unavailable count as home). |
| `large_loads[].guest` | Another car on the same charger, whose battery level is unknown: `active` (an entity that is `on` meanwhile), `energy` (kWh to charge, an entity or a number), `charged` (kWh so far this session, optional) and `name` (default *Guest car*). While active, the tile and Forecast use that energy with the same `charge_plan`, instead of `soc`, `soc_limit` and `presence`. Without a current plan it only counts while it charges. |
| `large_loads[].session_cost` | What the current charging session has cost so far (an entity in the price's currency). The cost line then shows the whole session – so far plus what is left to the limit – as *~x SEK this charge*. Review shows what each charge cost. |
| `large_loads[].cost_price` | An entity with the price per kWh for the cost line, instead of the spot price – e.g. a sensor that weighs in what energy from the house battery is worth. Shown as *~x SEK estimated*. |
| `large_loads[].under` | The `loads[]` entry (its `name` or `entity`) this load is measured inside, e.g. a heat pump on the garage's circuit. The tree layout draws the load under that building; *Rest of home* then does not subtract it twice. Without it the load belongs to the house. |
| `loads[]` | `entity` (one, or a list that is summed – e.g. a building's meter plus a pump on its own plug), `name` (and `icon` for the tree layout). Always listed under *Other*, together with *Rest of home* (home minus all configured loads). In the tree layout they are the buildings under the home. |
| `phases` | Phase current sensors (A), in order L1, L2, L3. |
| `fuse_current` | Main fuse in A, default 25. |
| `loadcast.forecast` | LoadCast *forecast next 24 h* sensor (attribute `forecast`). Also gives *~x kWh more* under the grid node in Now: grid energy still expected before midnight (see below). |
| `loadcast.error` | LoadCast *forecast error yesterday* sensor (%). |
| `heat_pump.name` | Label of the heat pump blocks in Forecast and Review. Default *Heat pump*. |
| `heat_pump.cop` | The current COP (a unitless number), e.g. a rolling 7-day average. Forecast shows it and multiplies the forecast electricity by it for the heat to expect. |
| `heat_pump.cop_yesterday` | Yesterday's COP. Review shows it next to the period's own COP when it has a value. |
| `heat_pump.energy` / `heat_pump.heat` | Cumulative electricity used and heat produced (kWh, `total_increasing`). Review takes what each rose by over the period and the COP from them (heat ÷ electricity, from 0.5 kWh of electricity). A counter without a value at the start of the period (e.g. unavailable until mid-period) or that went down during it (reset, new meter) counts as unknown, and so does the COP. |
| `heat_pump.loadcast_component` | The heat pump's component name in the LoadCast forecast sensor's `components` attribute (`loadcast.forecast`). Forecast shows its `forecast_24h_kwh`; Review reads the same value as it stood at the start of the period (one extra small history request, with attributes) and scales it to the period: half of it for 12 h. |
| `battery_plan` | Planned grid charging of the home batteries: an entity whose attribute `windows` lists `{start, end, kwh, target_soc, name}` (ISO times; `kwh`, `target_soc` and `name` optional). Forecast stacks the energy on the demand chart, lists each window (when, how much, to what level) and counts it in *Will the battery last?*. With the entity but no windows it says *No grid charging planned*. |

Clicking a node, battery, load or tile opens Home Assistant's more-info
dialog for that entity.

**Expected purchases (Now, under the grid node).** With LoadCast configured,
the card runs through the hours left until midnight: forecast demand minus
solar P10 each hour, a shortfall taken from the batteries above their
reserve and the rest from the grid, a solar surplus charging the batteries
up to full. Only batteries with `capacity_kwh` count. Grid charging that an
automation has planned is not known to the card, so it is not included.

### Review

<p align="center"><img src="https://raw.githubusercontent.com/MarkusHogsved/power-flow-card-now-flow-forecast/main/docs/images/review.png" width="420" alt="Review: bought 43 kWh for 16 SEK, the night charge at the cheapest price and an EV top-up at 4.3 times the cheapest price"></p>

Review reads the recorder history of the configured entities (grid, price,
solar, batteries, large loads, phases) when you open it, and again every
5 minutes while it is open. There is nothing extra to configure; the
recorder must keep at least 24 hours (the default is 10 days).

- **Bought / sold** integrate grid power; cost uses the price sensor's
  history. The headline compares your average buying price with the
  period's average price.
- **What happened** lists battery charging (above 500 W for at least
  10 minutes) and large-load runs (at or above their `threshold`). Runs of
  1 kWh or more get their own entry; smaller ones of the same battery or
  load are summed in one. The price is that of the energy that came from
  the grid (at most the grid import at each moment), compared with the
  cheapest window of the same length in the period: within 10 % is green,
  50 % or more above is red. Charging mostly from solar or battery gets no
  price verdict.
- **Peak grid** is the highest import; the highest phase is a 5-minute
  average, since a main fuse tolerates brief peaks.
- **Heat pump** (with `heat_pump`): electricity used and heat produced over
  the period from the two counters, the COP they give, LoadCast's forecast
  for the same period and yesterday's COP. Forecast shows the pump's
  electricity for the next 24 h, the current COP and the heat to expect.

## On a wall display

`display/` shows the card on a small touch screen without a browser – for
example an ESP32 with a 7" panel running ESPHome. A renderer runs the real
card in headless Chromium and serves it as a picture; taps and swipes on
the display are replayed in the card. See [display/README.md](display/README.md).

## Development

```sh
npm ci
npm test          # vitest (jsdom), TZ=Europe/Stockholm
npm run typecheck
npm run build     # dist/power-flow-card-now-flow-forecast.js
```

Logic lives in pure functions (`src/model.ts`, `src/sankey.ts`,
`src/forecast.ts`, `src/review.ts`) with tests in `tests/`; the views in `src/views/` only
render. UI strings are in `src/strings.ts`.

- **Validate** (every push and PR): type check, tests and build; HACS
  validation on `main`.
- **Release**: bumping `version` in `package.json` on `main` builds the card
  and publishes a GitHub release `v<version>` with the `.js` attached, which
  HACS installs. Release notes come from `CHANGELOG.md`. Keep `VERSION` in
  `src/power-flow-card-now-flow-forecast.ts` in step (a test checks it).

## License

MIT. See `LICENSE`.
