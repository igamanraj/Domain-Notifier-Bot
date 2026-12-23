import { describe, expect, it } from "vitest";
import { getVariantDomains, parseRdapDetails } from "../src/domainChecker.js";

describe("parseRdapDetails", () => {
  it("extracts registrar, registration date, expiration date, and status", () => {
    const details = parseRdapDetails({
      status: ["client transfer prohibited", "pending delete", "pending delete"],
      events: [
        { eventAction: "registration", eventDate: "2019-03-10T12:00:00Z" },
        { eventAction: "expiration", eventDate: "2027-03-10T12:00:00Z" },
      ],
      entities: [
        { roles: ["abuse"], vcardArray: ["vcard", [["fn", {}, "text", "Abuse Team"]]] },
        {
          roles: ["registrar"],
          vcardArray: ["vcard", [["fn", {}, "text", "Acme Domains LLC"]]],
        },
      ],
    });

    expect(details).toEqual({
      registrar: "Acme Domains LLC",
      registeredAt: "2019-03-10T12:00:00Z",
      expiresAt: "2027-03-10T12:00:00Z",
      rdapStatus: ["client transfer prohibited", "pending delete"],
    });
  });

  it("handles missing or unexpected fields gracefully", () => {
    expect(parseRdapDetails(null)).toEqual({
      registrar: null,
      registeredAt: null,
      expiresAt: null,
      rdapStatus: [],
    });

    expect(parseRdapDetails({ entities: [{ roles: ["registrar"], handle: "REG-42" }] })).toEqual({
      registrar: "REG-42",
      registeredAt: null,
      expiresAt: null,
      rdapStatus: [],
    });
  });
});

describe("getVariantDomains", () => {
  it("returns alternative extensions for two-label domains", () => {
    expect(getVariantDomains("mybrand.com")).toEqual([
      "mybrand.dev",
      "mybrand.io",
      "mybrand.net",
      "mybrand.org",
      "mybrand.app",
    ]);
  });

  it("skips multi-label domains to avoid mangling subdomains or compound TLDs", () => {
    expect(getVariantDomains("example.co.uk")).toEqual([]);
    expect(getVariantDomains("blog.example.com")).toEqual([]);
  });
});
