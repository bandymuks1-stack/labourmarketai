import { describe, expect, it } from "vitest";
import { structureNeed } from "./structure-need";

describe("who pays for the housing is read as stated", () => {
  it.each([
    ["Vi søger 3 svejsere, bolig mod betaling", "provided_paid"],
    ["Vi søger 3 svejsere, bolig med husleje 2500 kr", "provided_paid"],
    ["Vi søger 3 svejsere, huslejen for bolig trækkes fra lønnen", "provided_deducted"],
    ["Vi søger 3 svejsere, gratis bolig", "provided_free"],
    ["Vi søger 3 svejsere, bolig betales af os", "provided_free"],
    ["Vi søger 3 svejsere med bolig", "provided_free"],
    ["Vi søger 3 svejsere uden bolig", "not_provided"],
    ["Vi söker 3 svetsare, boende mot hyra", "provided_paid"],
    ["Vi söker 3 svetsare, boende dras av från lönen", "provided_deducted"],
    ["Vi söker 3 svetsare, fritt boende", "provided_free"],
    ["Ieškome 3 suvirintojų, nemokamas apgyvendinimas", "provided_free"],
    ["Ieškome 3 suvirintojų, mokamas apgyvendinimas", "provided_paid"],
    ["Ieškome 3 suvirintojų, būstas už mokestį", "provided_paid"],
    ["Ieškome 3 suvirintojų, būstas atskaitomas nuo atlyginimo", "provided_deducted"],
    ["Ieškome 3 suvirintojų, mokame 15 eur, apgyvendinimas suteikiamas", "provided_free"],
    ["We need 3 welders, paid accommodation", "provided_paid"],
    ["We need 3 welders with free transport and paid accommodation", "provided_paid"],
    ["We need 3 welders with free accommodation and paid transport", "provided_free"],
    ["We need 3 welders with accommodation and meals at own cost", "provided_paid"],
    ["Vi søger 3 svejsere med gratis transport og bolig mod betaling", "provided_paid"],
    ["Vi søger 3 svejsere, bolig og kost mod betaling", "provided_paid"],
    ["Ieškome 3 suvirintojų, nemokamas transportas ir mokamas būstas", "provided_paid"],
    ["Vi søger 3 svejsere, bolig er ikke gratis, men mod betaling", "provided_paid"],
    ["Vi søger 3 svejsere, bolig er ikke inkluderet", "not_provided"],
    ["Vi söker 3 svetsare, boende är inte gratis utan mot betalning", "provided_paid"],
    ["Vi söker 3 svetsare utan boende", "not_provided"],
    ["Vi söker 3 svetsare, boende ingår inte", "not_provided"],
    ["We need 3 welders, accommodation is not free", "provided_paid"],
    ["We need 3 welders, accommodation, paid", "provided_paid"],
    ["We need 3 welders, accommodation at own cost", "provided_paid"],
    ["We need 3 welders, accommodation paid by the employer", "provided_free"],
    ["We need 3 welders, paid weekly, housing provided", "provided_free"],
    ["We need 3 welders, rent for housing is deducted from wages", "provided_deducted"],
    ["Нужны 3 сварщика, платное жильё", "provided_paid"],
    ["Нужны 3 сварщика, бесплатное жильё", "provided_free"],
  ])("%s: %s", (description, expected) => {
    expect(structureNeed({ description }).accommodation).toBe(expected);
  });
});
