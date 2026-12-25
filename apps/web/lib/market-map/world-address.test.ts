import { describe, expect, it } from "vitest";

import {
  WORLD_BACK_PARAM,
  WORLD_CITY_ZOOM,
  WORLD_COUNTRY_ZOOM,
  WORLD_MAP_PATH,
  carryWorldBack,
  parseWorldAddressLayer,
  readWorldAddress,
  withWorldBack,
  worldAddressQuery,
  worldBack,
  worldFocus,
  worldMapHref,
  worldPlace,
} from "./world-address";

const read = (query: string) => readWorldAddress(new URLSearchParams(query));

describe("a place is only what the map can frame", () => {
  it("keeps a country by its code and a city the table places in it", () => {
    expect(worldPlace("LT", "Vilnius")).toEqual({ country: "LT", city: "vilnius" });
    expect(worldPlace("lt")).toEqual({ country: "LT", city: null });
    expect(worldPlace("DE", null)).toEqual({ country: "DE", city: null });
  });

  it("leaves the country alone when the city is not one it can place", () => {
    expect(worldPlace("LT", "Miestas Nr. 1")).toEqual({ country: "LT", city: null });
    // A city of another country is not moved into this one.
    expect(worldPlace("DE", "Vilnius")).toEqual({ country: "DE", city: null });
    expect(worldPlace("LT", "x".repeat(81))).toEqual({ country: "LT", city: null });
  });

  it("keeps a city under the table's own name, however it was written", () => {
    for (const written of ["Vilnius", "VILNIUS", " vilnius ", "Vilniuje"]) {
      expect(worldPlace("LT", written)?.city ?? null).toBe(written === "Vilniuje" ? null : "vilnius");
    }
    // Three spellings of one city are one city in the address.
    const munich = ["Munich", "München", "munchen"].map((written) => worldPlace("DE", written)?.city);
    expect(new Set(munich).size).toBe(1);
    expect(munich[0]).toBe("munich");
    expect(worldAddressQuery({ place: { country: "DE", city: "München" } })).toBe("country=DE&city=munich");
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
      "/dashboard/market-map?layer=projects&when=2027-03&country=LT&city=vilnius",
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
    const address = { layer: "work", time: "past", place: { country: "LT", city: "kaunas" } } as const;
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

  it("takes a month only from the span the time layer offers around the reader's day", () => {
    const on = (query: string) => readWorldAddress(new URLSearchParams(query), "2026-12-19").time;
    expect(on("when=2027-03")).toBe("2027-03");
    expect(on("when=2026-12")).toBe("2026-12");
    expect(on("when=2022-01")).toBe("2022-01");
    expect(on("when=2031-11")).toBe("2031-11");
    for (const absurd of ["9999-12", "1950-01", "2031-12", "2021-12", "0001-01"]) {
      expect(on(`when=${absurd}`)).toBeNull();
    }
    // A phase is not a month: it has no span.
    expect(on("when=planned")).toBe("planned");
    // Without the reader's day nothing is known about the span.
    expect(read("when=9999-12").time).toBe("9999-12");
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
    expect(worldBack(url.searchParams.get(WORLD_BACK_PARAM))?.href).toBe(
      "/dashboard/market-map?layer=work&when=2027-03&country=LT&city=vilnius",
    );
  });

  it("keeps a query the link already has and adds nothing when no view is chosen", () => {
    expect(withWorldBack("/dashboard/projects/p-1?area=a", { layer: "projects" })).toBe(
      "/dashboard/projects/p-1?area=a&map=layer%3Dprojects",
    );
    expect(withWorldBack("/dashboard/projects/p-1", {})).toBe("/dashboard/projects/p-1");
    expect(withWorldBack("/dashboard/projects/p-1", { time: "any" })).toBe("/dashboard/projects/p-1");
  });

  it("is no way back for a page that was not opened from the map", () => {
    for (const carried of [undefined, null, "", "x=1", "when=any", "layer=everything", "country=ZZ"]) {
      expect(worldBack(carried)).toBeNull();
    }
    // One valid part is a view the map restores.
    expect(worldBack("when=now")?.href).toBe("/dashboard/market-map?when=now");
    expect(worldBack("layer=projects")?.href).toBe("/dashboard/market-map?layer=projects");
  });

  it("never follows what it is handed: the path is the map and each part is validated", () => {
    for (const carried of [
      "https://example.test/elsewhere",
      "//example.test",
      "/dashboard/company",
      "layer=<script>&when=never&country=ZZ",
      ["layer=work", "layer=demand"],
      { layer: "work" },
      `layer=work&${"x".repeat(200)}`,
    ]) {
      expect(worldBack(carried)).toBeNull();
    }
    expect(worldBack("layer=work&next=https://example.test")).toEqual({
      href: "/dashboard/market-map?layer=work",
      query: "layer=work",
    });
    // A month outside the time layer's span is not carried back.
    expect(worldBack("layer=work&when=9999-12", "2026-12-19")?.href).toBe("/dashboard/market-map?layer=work");
  });

  it("is carried on by the page's own links, before the fragment, and only when there is one", () => {
    const back = worldBack("layer=projects&country=LT&city=Vilnius");
    expect(carryWorldBack("/lt/dashboard/projects/p-1?area=a#stadium-field", back)).toBe(
      "/lt/dashboard/projects/p-1?area=a&map=layer%3Dprojects%26country%3DLT%26city%3Dvilnius#stadium-field",
    );
    expect(carryWorldBack("/lt/dashboard/projects/p-1#stadium-field", back)).toBe(
      "/lt/dashboard/projects/p-1?map=layer%3Dprojects%26country%3DLT%26city%3Dvilnius#stadium-field",
    );
    expect(carryWorldBack("/lt/dashboard/projects/p-1?area=a#stadium-field", null)).toBe(
      "/lt/dashboard/projects/p-1?area=a#stadium-field",
    );
    // What was carried on reads back as the same way back.
    const next = new URL(carryWorldBack("/lt/dashboard/projects/p-1?area=a", back), "https://example.test");
    expect(worldBack(next.searchParams.get(WORLD_BACK_PARAM))).toEqual(back);
  });
});
