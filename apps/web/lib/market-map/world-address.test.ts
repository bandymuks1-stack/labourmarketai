import { describe, expect, it } from "vitest";

import {
  WORLD_BACK_PARAM,
  WORLD_CITY_ZOOM,
  WORLD_COUNTRY_ZOOM,
  WORLD_MAP_PATH,
  parseWorldAddressLayer,
  readWorldAddress,
  withWorldBack,
  worldAddressQuery,
  worldBackHref,
  worldFocus,
  worldMapHref,
  worldPlace,
} from "./world-address";

const read = (query: string) => readWorldAddress(new URLSearchParams(query));

describe("a place is only what the map can frame", () => {
  it("keeps a country by its code and a city the table places in it", () => {
    expect(worldPlace("LT", "Vilnius")).toEqual({ country: "LT", city: "Vilnius" });
    expect(worldPlace("lt")).toEqual({ country: "LT", city: null });
    expect(worldPlace("DE", null)).toEqual({ country: "DE", city: null });
  });

  it("leaves the country alone when the city is not one it can place", () => {
    expect(worldPlace("LT", "Miestas Nr. 1")).toEqual({ country: "LT", city: null });
    // A city of another country is not moved into this one.
    expect(worldPlace("DE", "Vilnius")).toEqual({ country: "DE", city: null });
    expect(worldPlace("LT", "x".repeat(81))).toEqual({ country: "LT", city: null });
  });

  it("is no place without a country the map knows", () => {
    expect(worldPlace("ZZ", "Vilnius")).toBeNull();
    expect(worldPlace("Lithuania")).toBeNull();
    expect(worldPlace("")).toBeNull();
    expect(worldPlace(null)).toBeNull();
    expect(worldPlace(["LT"])).toBeNull();
  });

  it("looks at the city when there is one, else at the country", () => {
    const city = worldFocus({ country: "LT", city: "Vilnius" });
    const country = worldFocus({ country: "LT", city: null });
    expect(city.zoom).toBe(WORLD_CITY_ZOOM);
    expect(country.zoom).toBe(WORLD_COUNTRY_ZOOM);
    for (const focus of [city, country]) {
      expect(Number.isFinite(focus.lat)).toBe(true);
      expect(Number.isFinite(focus.lng)).toBe(true);
    }
    expect(city.lat).toBeCloseTo(54.7, 0);
    expect(city.lng).toBeCloseTo(25.3, 0);
  });
});

describe("the address is built in one order and read back the same", () => {
  it("builds the layer, the time and the place", () => {
    expect(worldMapHref({ layer: "projects", time: "2027-03", place: { country: "LT", city: "Vilnius" } })).toBe(
      "/dashboard/market-map?layer=projects&when=2027-03&country=LT&city=Vilnius",
    );
    expect(worldMapHref({ layer: "demand", place: { country: "DE", city: null } })).toBe(
      "/dashboard/market-map?layer=demand&country=DE",
    );
    expect(worldMapHref({ time: "now" })).toBe("/dashboard/market-map?when=now");
  });

  it("is the bare map when nothing is asked", () => {
    expect(worldMapHref()).toBe(WORLD_MAP_PATH);
    expect(worldMapHref({ layer: null, time: null, place: null })).toBe(WORLD_MAP_PATH);
    // "Any time" is the absence of a time, in a link as on the map.
    expect(worldMapHref({ time: "any" })).toBe(WORLD_MAP_PATH);
  });

  it("puts nothing into a link that the map could not restore", () => {
    expect(worldAddressQuery({ layer: "people" as never, time: "soon" as never })).toBe("");
    expect(worldAddressQuery({ place: { country: "ZZ", city: "Vilnius" } })).toBe("");
    expect(worldAddressQuery({ place: { country: "LT", city: "Miestas Nr. 1" } })).toBe("country=LT");
  });

  it("reads back what it built", () => {
    const address = { layer: "work", time: "past", place: { country: "LT", city: "Kaunas" } } as const;
    expect(read(worldAddressQuery(address))).toEqual(address);
    expect(read("")).toEqual({ layer: null, time: null, place: null });
  });

  it("leaves out each part that does not validate and keeps the rest", () => {
    expect(read("layer=everything&when=2027-03&country=LT")).toEqual({
      layer: null,
      time: "2027-03",
      place: { country: "LT", city: null },
    });
    expect(read("layer=projects&when=2027-13&country=Lithuania&city=Vilnius")).toEqual({
      layer: "projects",
      time: null,
      place: null,
    });
    // A city without its country is no place.
    expect(read("city=Vilnius").place).toBeNull();
    expect(read("when=any").time).toBeNull();
  });

  it("knows the layers the map offers and no other", () => {
    for (const layer of ["demand", "supply", "projects", "work", "jobs", "territory"]) {
      expect(parseWorldAddressLayer(layer)).toBe(layer);
    }
    for (const value of ["", "Projects", "people", null, undefined, 3, ["projects"]]) {
      expect(parseWorldAddressLayer(value)).toBeNull();
    }
  });
});

describe("the way back from a project the map opened", () => {
  it("carries the view the project was opened from", () => {
    const link = withWorldBack("/dashboard/projects/p-1", {
      layer: "work",
      time: "2027-03",
      place: { country: "LT", city: "Vilnius" },
    });
    const url = new URL(link, "https://example.test");
    expect(url.pathname).toBe("/dashboard/projects/p-1");
    expect([...url.searchParams.keys()]).toEqual([WORLD_BACK_PARAM]);
    expect(worldBackHref(url.searchParams.get(WORLD_BACK_PARAM))).toBe(
      "/dashboard/market-map?layer=work&when=2027-03&country=LT&city=Vilnius",
    );
  });

  it("keeps a query the link already has and adds nothing when no view is chosen", () => {
    expect(withWorldBack("/dashboard/projects/p-1?area=a", { layer: "projects" })).toBe(
      "/dashboard/projects/p-1?area=a&map=layer%3Dprojects",
    );
    expect(withWorldBack("/dashboard/projects/p-1", {})).toBe("/dashboard/projects/p-1");
    expect(withWorldBack("/dashboard/projects/p-1", { time: "any" })).toBe("/dashboard/projects/p-1");
  });

  it("returns to the projects layer when the layer is not known", () => {
    expect(worldBackHref(undefined)).toBe("/dashboard/market-map?layer=projects");
    expect(worldBackHref("")).toBe("/dashboard/market-map?layer=projects");
    expect(worldBackHref("when=now")).toBe("/dashboard/market-map?layer=projects&when=now");
  });

  it("never follows what it is handed: the path is the map and each part is validated", () => {
    for (const carried of [
      "https://example.test/elsewhere",
      "//example.test",
      "/dashboard/company",
      "layer=<script>&when=never&country=ZZ",
      ["layer=work", "layer=demand"],
      { layer: "work" },
      "x".repeat(201),
    ]) {
      expect(worldBackHref(carried)).toBe("/dashboard/market-map?layer=projects");
    }
    expect(worldBackHref("layer=work&next=https://example.test")).toBe("/dashboard/market-map?layer=work");
  });
});
