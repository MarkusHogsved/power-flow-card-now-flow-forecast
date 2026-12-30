// Minimal Home Assistant types - only what the card reads.
export interface HassEntity {
  entity_id: string;
  state: string;
  attributes: Record<string, unknown>;
}

export interface HomeAssistant {
  states: Record<string, HassEntity>;
  /** time_format: the profile's clock setting ("language", "system", "24" or "12"). */
  locale?: { language?: string; time_format?: string };
  language?: string;
  /** Websocket call - used by Review to read recorder history. */
  callWS?: <T>(msg: Record<string, unknown>) => Promise<T>;
}

export type ViewName = "now" | "flow" | "forecast" | "review" | "price";

export interface SolarConfig {
  /** Solar production power (W/kW). */
  entity: string;
  /** Energy produced today (kWh). */
  today_energy?: string;
  /** Total forecast for today (kWh), e.g. Solcast "forecast today". Shown at the solar node. */
  forecast_today?: string;
  /** Total forecast for tomorrow (kWh), e.g. Solcast "forecast tomorrow". */
  forecast_tomorrow?: string;
  /**
   * Entities carrying a `detailedForecast` attribute (Solcast today/tomorrow).
   * Used to find the hour when solar takes over from the batteries.
   */
  forecast_entities?: string[];
}

export interface GridConfig {
  /** Grid power. Positive = import, negative = export (flip with invert_state). */
  entity: string;
  invert_state?: boolean;
  /** Current electricity price - what a bought kWh costs. */
  price?: string;
  /** What a sold kWh earns, when it differs from `price` (Review: sold energy and export events). */
  sell_price?: string;
  /** Label above the price in the header, default "Spot price". */
  price_name?: string;
  today_import?: string;
  today_export?: string;
  /** Cost of the energy bought today, in its own currency unit (e.g. Tibber "accumulated cost"). */
  today_cost?: string;
  /**
   * Why the home is buying from the grid right now. The state is a short
   * reason; optional attributes `until` (ISO time the reason ends) and
   * `detail` (longer explanation). Shown under the header while importing.
   */
  import_reason?: string;
}

/** One entity, or several whose values are summed (e.g. two BMS packs). */
export type EntityList = string | string[];

export interface BatteryConfig {
  name?: string;
  icon?: string;
  /** State of charge (%). */
  state_of_charge: string;
  /** Battery power. Positive = charging, negative = discharging (flip with invert_state). */
  entity?: EntityList;
  /** Alternative to `entity`: separate charge and discharge power, both positive. */
  charge_entity?: EntityList;
  discharge_entity?: EntityList;
  invert_state?: boolean;
  /**
   * The battery charges from (and is measured inside) the home's own
   * consumption - e.g. a UPS plugged into a socket. Its level and power are
   * shown, but it is left out of the flows so it is not counted twice.
   */
  inside_home?: boolean;
  /** Usable capacity in kWh - enables "will the battery last" in Forecast. */
  capacity_kwh?: number;
  /** SOC the battery never goes below (%), default 0. */
  reserve_soc?: number;
  /**
   * How fast it can charge from the grid (kW). Forecast then sizes the
   * cheapest charging block it suggests when the batteries fall short.
   */
  max_charge_kw?: number;
}

export interface LoadConfig {
  name?: string;
  icon?: string;
  /** Power entity (W/kW). */
  entity: string;
  /** Large loads only: shown in "Running now" at or above this power (W). Default 30. */
  threshold?: number;
  color?: string;
  /** Large loads that are a vehicle: battery level (%), shown on the tile. */
  soc?: string;
  /** Charge limit: an entity (%), e.g. the car's charging limit, or a fixed number. */
  soc_limit?: string | number;
  /** Battery size (kWh): adds energy left, finish time and cost to the tile. */
  capacity_kwh?: number;
  /** Share of the energy that ends up in the battery, default 0.9. */
  charge_efficiency?: number;
  /** Price per kWh for the cost line (e.g. a sensor that weighs in the house battery's value), instead of the spot price. */
  cost_price?: string;
  /**
   * When the vehicle is planned to charge: two entities (start, end) holding a
   * date and time, e.g. a smart charging automation's input_datetime helpers.
   * The Forecast places the energy left to the limit in that window and
   * counts it as bought from the grid rather than drawn from the batteries.
   */
  charge_plan?: [string, string];
  /**
   * Whether the vehicle counts: its device_tracker and/or an on/off switch
   * (one entity or a list - all must agree). Forecast only counts the vehicle
   * while each says `home` or `on`; unknown/unavailable count as home (a
   * tracker that drops out has rarely moved).
   */
  presence?: string | string[];
  /**
   * Another car on the same charger, whose battery level is unknown. While
   * `active` is on, the load is planned by energy instead of battery level:
   * `energy` (kWh to charge) minus `charged` (kWh so far this session).
   */
  guest?: { active: string; energy: string | number; charged?: string; name?: string };
  /** What the current charging session has cost so far (an entity in the price's currency). The tile then shows the whole session: this plus what is left to the limit. */
  session_cost?: string;
  /**
   * Large loads: the `loads[]` entry (its name or entity) whose meter this
   * load is measured inside, e.g. a heat pump on the garage's circuit. The
   * tree layout draws it under that building; without it the load belongs
   * to the home itself (what is left when the `loads[]` are taken away).
   */
  under?: string;
}

/** An always-on load: like a large load, but its power may be several entities summed (e.g. a building's meter plus a pump on its own plug). */
export interface BuildingConfig extends Omit<LoadConfig, "entity"> {
  entity: EntityList;
}

export interface LoadCastConfig {
  /** LoadCast "forecast next 24 h" sensor (attribute `forecast`). */
  forecast: string;
  /** LoadCast "forecast error yesterday" sensor (%). */
  error?: string;
}

export interface HeatPumpConfig {
  /** Label, default "Heat pump". */
  name?: string;
  /** The current COP (unitless), e.g. a rolling 7-day average. */
  cop?: string;
  /** Yesterday's COP (unitless). Review shows it when available. */
  cop_yesterday?: string;
  /** Cumulative electricity used (kWh, total_increasing). Review: what the pump used. */
  energy?: string;
  /** Cumulative heat produced (kWh, total_increasing). Review: what the pump gave. */
  heat?: string;
  /** The heat pump's component name in the LoadCast forecast sensor's `components` attribute. */
  loadcast_component?: string;
}

export interface CardConfig {
  type: string;
  default_view?: ViewName;
  /**
   * Which views the card offers, in this order (default all). With one view
   * the tabs are hidden - e.g. `views: [price]` for a card with only the prices.
   */
  views?: ViewName[];
  /** The status line and price at the top (default true). */
  show_header?: boolean;
  /** Key for remembering the last view on this device (one per card on a dashboard). */
  view_key?: string;
  home: {
    entity: string;
    /** Tree layout: name of the building that holds what `loads[]` do not cover, default "House". */
    name?: string;
    /** Tree layout: icon of that building, default mdi:home. */
    icon?: string;
  };
  /**
   * How Now draws the flows: `classic` (default) - solar, grid, home and the
   * battery bank in one diagram, with Running now and Other below; `tree` -
   * sources above the home, the home's buildings (`loads[]`) below it and
   * each running large load under its building.
   */
  now_layout?: "classic" | "tree";
  solar?: SolarConfig;
  grid?: GridConfig;
  batteries?: BatteryConfig[];
  /** Loads that only appear when running (EV, water heater, heat pump, washing machine ...). */
  large_loads?: LoadConfig[];
  /** Always-on loads listed under "Other" (garage, workshop ...). */
  loads?: BuildingConfig[];
  /** Phase currents L1-L3 (A). */
  phases?: string[];
  /** Main fuse (A), default 25. */
  fuse_current?: number;
  loadcast?: LoadCastConfig;
  /**
   * Planned grid charging of the home batteries: an entity whose attribute
   * `windows` lists `{start, end, kwh?, target_soc?, name?}` (ISO times).
   * Forecast stacks it on the demand chart and says when and how much.
   */
  battery_plan?: string;
  /**
   * A heat pump: Forecast shows LoadCast's electricity for it over the next
   * 24 h, the current COP and the heat to expect; Review what it used, gave
   * and the COP that came out of it.
   */
  heat_pump?: HeatPumpConfig;
}
