/**
 * WORLD ADDRESS — what the one world map keeps in its address, as pure
 * functions: the layer, the time (`world-time.ts`) and the place. One module
 * builds such an address and reads it back, so a link made anywhere (the
 * conversation, the project page's way back) opens exactly what the map
 * restores, and nothing the map cannot restore is ever put into a link.
 *
 * A PLACE IS ONLY WHAT THE MAP CAN FRAME. A country is an ISO-2 code with a
 * known centroid; a city is kept only when the canonical city table places it
 * inside that country, and it is kept under the TABLE's name, never as it was
 * written. An unknown city leaves the country alone; an unknown country
 * leaves no place. Nothing is guessed.
 *
 * A MONTH IS ONLY ONE THE TIME LAYER OFFERS (`isOfferableWorldMonth`), counted
 * from the reader's day.
 *
 * Untrusted input: every value read from an address is validated against the
 * closed sets below. The path is a constant, never taken from the address.
 */

import { COUNTRY_CENTROID, listKnownCities, resolveCity } from "@/lib/location/city-coordinates";
import { WORLD_LAYERS, type WorldLayer } from "./world-model";
import {
  WORLD_TIME_PARAM,
  isOfferableWorldMonth,
  isWorldMonth,
  parseWorldTime,
  type WorldTime,
} from "./world-time";

export const WORLD_MAP_PATH = "/dashboard/market-map";

export const WORLD_LAYER_PARAM = "layer";
export const WORLD_COUNTRY_PARAM = "country";
export const WORLD_CITY_PARAM = "city";

/** Layers drawn from a prepared view; offered only when their data exists. */
export const WORLD_STATIC_LAYERS = ["jobs", "territory"] as const;
export type WorldStaticLayer = (typeof WORLD_STATIC_LAYERS)[number];
export type WorldAddressLayer = WorldLayer | WorldStaticLayer;

const ADDRESS_LAYERS: readonly string[] = [...WORLD_LAYERS, ...WORLD_STATIC_LAYERS];

export function parseWorldAddressLayer(value: unknown): WorldAddressLayer | null {
  return typeof value === "string" && ADDRESS_LAYERS.includes(value) ? (value as WorldAddressLayer) : null;
}

export interface WorldPlace {
  /** ISO-3166-1 alpha-2, upper case. */
  readonly country: string;
  /** The city under the city table's own name, only when the table places it in that country. */
  readonly city: string | null;
}

export interface WorldAddress {
  readonly layer?: WorldAddressLayer | null;
  /** `any` and absent mean the same: no time is asked for. */
  readonly time?: WorldTime | null;
  readonly place?: WorldPlace | null;
}

const CITY_MAX_LENGTH = 80;

/** The city table's own name for a city it places in this country, or `null`. */
function tableCity(code: string, city: unknown): string | null {
  const name = typeof city === "string" ? city.trim() : "";
  if (name === "" || name.length > CITY_MAX_LENGTH) return null;
  const coord = resolveCity(code, name);
  if (!coord) return null;
  return listKnownCities().find((known) => known.country === code && known.coord === coord)?.label ?? null;
}

/** A place the map can frame, or `null`. */
export function worldPlace(country: unknown, city?: unknown): WorldPlace | null {
  const code = typeof country === "string" ? country.trim().toUpperCase() : "";
  if (!/^[A-Z]{2}$/.test(code) || !COUNTRY_CENTROID[code]) return null;
  return { country: code, city: tableCity(code, city) };
}

/** A time the map can be set to: a phase, or a month the time layer offers. */
function addressTime(value: unknown, today: string | null): WorldTime | null {
  const time = parseWorldTime(value);
  if (time === null || time === "any") return null;
  if (today !== null && isWorldMonth(time) && !isOfferableWorldMonth(time, today)) return null;
  return time;
}

/** Zoom for a place asked by name: the saved location's own two steps. */
export const WORLD_COUNTRY_ZOOM = 6;
export const WORLD_CITY_ZOOM = 10;

export interface WorldFocus {
  readonly lat: number;
  readonly lng: number;
  readonly zoom: number;
}

/** Where the map looks for a place: the city, else the country's centroid. */
export function worldFocus(place: WorldPlace): WorldFocus {
  const city = place.city ? resolveCity(place.country, place.city) : null;
  if (city) return { lat: city.lat, lng: city.lng, zoom: WORLD_CITY_ZOOM };
  const centroid = COUNTRY_CENTROID[place.country];
  return { lat: centroid.lat, lng: centroid.lng, zoom: WORLD_COUNTRY_ZOOM };
}

type ParamReader = { get(name: string): string | null };

/**
 * Read an address; every part that does not validate is left out. `today` is
 * the reader's own day (`YYYY-MM-DD`): with it, a month the time layer does
 * not offer is no time.
 */
export function readWorldAddress(params: ParamReader, today: string | null = null): WorldAddress {
  return {
    layer: parseWorldAddressLayer(params.get(WORLD_LAYER_PARAM)),
    time: addressTime(params.get(WORLD_TIME_PARAM), today),
    place: worldPlace(params.get(WORLD_COUNTRY_PARAM), params.get(WORLD_CITY_PARAM)),
  };
}

/** The query of an address, in one fixed order; empty when nothing is asked. */
export function worldAddressQuery(address: WorldAddress): string {
  const params = new URLSearchParams();
  const layer = parseWorldAddressLayer(address.layer);
  if (layer) params.set(WORLD_LAYER_PARAM, layer);
  const time = parseWorldTime(address.time);
  if (time && time !== "any") params.set(WORLD_TIME_PARAM, time);
  const place = address.place ? worldPlace(address.place.country, address.place.city) : null;
  if (place) {
    params.set(WORLD_COUNTRY_PARAM, place.country);
    if (place.city) params.set(WORLD_CITY_PARAM, place.city);
  }
  return params.toString();
}

/** The map, opened on this layer, time and place. Locale-free. */
export function worldMapHref(address: WorldAddress = {}): string {
  const query = worldAddressQuery(address);
  return query ? `${WORLD_MAP_PATH}?${query}` : WORLD_MAP_PATH;
}

// ── The way back from an object the map opened ──────────────────────────────

/** The ONE param an opened project carries: the map's own query, to return to. */
export const WORLD_BACK_PARAM = "map";

const BACK_MAX_LENGTH = 200;

/** `path` with the view it was opened from; unchanged when nothing is chosen. */
export function withWorldBack(path: string, address: WorldAddress): string {
  const query = worldAddressQuery(address);
  if (!query) return path;
  return `${path}${path.includes("?") ? "&" : "?"}${WORLD_BACK_PARAM}=${encodeURIComponent(query)}`;
}

/** What a page opened from the map holds: the way back and what to carry on. */
export interface WorldBack {
  /** The map, on the view the page was opened from. */
  readonly href: string;
  /** The view as the map's own query, re-built from its validated parts. */
  readonly query: string;
}

/**
 * The map an opened project returns to, or `null` when it was not opened from
 * the map: nothing was carried, or nothing in it is a view the map restores.
 * What arrives is read part by part and re-built; it is never followed.
 */
export function worldBack(carried: unknown, today: string | null = null): WorldBack | null {
  if (typeof carried !== "string" || carried === "" || carried.length > BACK_MAX_LENGTH) return null;
  const query = worldAddressQuery(readWorldAddress(new URLSearchParams(carried), today));
  return query ? { href: `${WORLD_MAP_PATH}?${query}`, query } : null;
}

/** `path` carrying the same way back on to its own next link (a tab of the page). */
export function carryWorldBack(path: string, back: WorldBack | null): string {
  if (!back) return path;
  const hashAt = path.indexOf("#");
  const base = hashAt === -1 ? path : path.slice(0, hashAt);
  const hash = hashAt === -1 ? "" : path.slice(hashAt);
  return `${base}${base.includes("?") ? "&" : "?"}${WORLD_BACK_PARAM}=${encodeURIComponent(back.query)}${hash}`;
}
