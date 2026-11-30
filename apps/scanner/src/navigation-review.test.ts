import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { inspectHtml } from "./documents";
import { SCAN_LIMITS } from "./limits";
import { navigationObservation, navigationSuggestions } from "./navigation-review";

function page(html: string, path = "/", evidenceId = "E-1") {
  return {
    path,
    evidenceId,
    review: inspectHtml(Buffer.from(html), "text/html", `https://example.com${path}`)
      .navigationReview,
  };
}
const pair =
  '<nav><a href="#showcase">Product</a><a href="/#showcase">Demo</a></nav><section id="showcase"></section>';

describe("low-noise navigation review", () => {
  it("finds differently named links to the same section in one menu and retains their labels", () => {
    expect(navigationSuggestions([page(pair)])).toEqual([
      {
        rule: "NAV_DUPLICATE_DESTINATION",
        provenance: "DERIVED",
        destination: "/#showcase",
        locations: [{ path: "/", evidenceId: "E-1", labels: ["Product", "Demo"] }],
      },
    ]);
  });
  it.each([
    [
      "top and bottom Save",
      '<header><a href="/save">Save</a></header><form><button>Save</button></form><footer><a href="/save">Save</a></footer>',
    ],
    [
      "repeated Sign up",
      '<header><a href="/join">Sign up</a></header><section><a href="/join">Sign up</a></section><footer><a href="/join">Sign up</a></footer>',
    ],
    [
      "logo and Home",
      '<header><a href="/"><img alt="Veyra" src="/logo.svg"></a><a href="/">Veyra</a><nav><a href="/">Home</a></nav></header>',
    ],
    ["same menu logo and Home", '<nav><a href="/">Veyra</a><a href="/">Home</a></nav>'],
    [
      "identical desktop and mobile menus",
      '<nav><a href="/work">Work</a><a href="/about">About</a></nav><nav><a href="/work">Work</a><a href="/about">About</a></nav>',
    ],
    [
      "case and punctuation",
      '<nav><a href="/work">Our Work</a><a href="/work">Our work!</a></nav><footer><a href="/work">OUR WORK</a></footer>',
    ],
    [
      "different section destinations",
      '<nav><a href="#intro">Intro</a><a href="#contact">Contact</a></nav><div id="intro"></div><div id="contact"></div>',
    ],
    [
      "different query destinations",
      '<nav><a href="/work?category=design">Design</a><a href="/work?category=code">Code</a></nav>',
    ],
    [
      "controls and inert links",
      '<nav><a href="#dialog" role="button">Menu</a><a href="#menu" aria-controls="menu">Expand</a><a href="#tab" aria-expanded="false">More</a><a href="#" >Jump</a><a href="#top">Top</a><a href="#" >Back</a><a href="#/settings">Settings</a><a href="/work" hidden>Hidden</a><a href="/work">Work</a></nav>',
    ],
    [
      "real names and encoded fragment",
      '<a href="#section%2D1">Section</a><div id="section-1"></div><a href="#legacy">Old section</a><a name="legacy"></a>',
    ],
    ["reference to a section on another page", '<a href="/about#contact">Contact</a>'],
    [
      "non-document links",
      '<nav><a href="mailto:hello@example.com">Email</a><a href="mailto:hello@example.com">Contact</a><a href="/file" download>File</a><a href="/file">Read</a></nav>',
    ],
    [
      "external links",
      '<nav><a href="https://other.com/">Example</a><a href="https://other.com/">Demo</a></nav>',
    ],
    [
      "same path long prose",
      '<nav><a href="/work">Work</a></nav><footer><a href="/work">Read more about the various services that our company offers</a></footer>',
    ],
    [
      "explicit hidden navigation",
      '<nav><a href="/work">Work</a><span aria-hidden="true"><a href="/work">Portfolio</a></span></nav>',
    ],
  ])("does not flag legitimate or out-of-scope %s", (_description, html) => {
    expect(navigationSuggestions([page(html)])).toEqual([]);
  });
  it("detects missing same-page anchors only as observations, including a named base-relative link", () => {
    expect(
      navigationSuggestions([
        page('<a href="#pricing">Pricing</a><a href="/about#missing">About</a>'),
      ]),
    ).toMatchObject([
      {
        rule: "MISSING_ANCHOR_TARGET",
        destination: "/#pricing",
        locations: [{ labels: ["Pricing"] }],
      },
    ]);
    expect(
      navigationSuggestions([page('<base href="/other/"><a href="#pricing">Pricing</a>')]),
    ).toEqual([]);
    expect(
      navigationSuggestions([page('<a href="./#pricing">Pricing</a>', "/docs/")]),
    ).toMatchObject([{ destination: "/docs/#pricing" }]);
    expect(
      navigationSuggestions([page('<a href="#Pricing">Pricing</a><div id="pricing"></div>')]),
    ).toHaveLength(1);
  });
  it("finds only the confusing menu link in the published demo and clears it after the edit", () => {
    const readDemo = (version: "before" | "after") =>
      readFileSync(new URL(`../../../docs/demos/v1.1/${version}.html`, import.meta.url), "utf8");
    expect(navigationSuggestions([page(readDemo("before"))])).toMatchObject([
      {
        rule: "NAV_DUPLICATE_DESTINATION",
        destination: "/#product",
        locations: [{ labels: ["Product", "Demo"] }],
      },
    ]);
    expect(navigationSuggestions([page(readDemo("after"))])).toEqual([]);
  });
  it("finds inconsistent names across nav areas and pages", () => {
    expect(
      navigationSuggestions([
        page('<nav><a href="/projects">Projects</a></nav>'),
        page('<footer><a href="/projects">Portfolio</a></footer>', "/about", "E-2"),
      ]),
    ).toEqual([
      {
        rule: "NAV_INCONSISTENT_LABEL",
        provenance: "DERIVED",
        destination: "/projects",
        locations: [
          { path: "/", evidenceId: "E-1", labels: ["Projects"] },
          { path: "/about", evidenceId: "E-2", labels: ["Portfolio"] },
        ],
      },
    ]);
  });
  it("consolidates repeated conflicting menus across pages without double-counting inconsistent labels", () => {
    const nav = '<nav><a href="/projects">Projects</a><a href="/projects">Portfolio</a></nav>';
    expect(navigationSuggestions([page(nav), page(nav, "/about", "E-2")])).toMatchObject([
      {
        rule: "NAV_DUPLICATE_DESTINATION",
        destination: "/projects",
        locations: [{ path: "/" }, { path: "/about" }],
      },
    ]);
  });
  it("keeps exact document addresses separate rather than collapsing distinct targets", () => {
    expect(
      navigationSuggestions([
        page('<nav><a href="/projects">Projects</a><a href="/projects/">Portfolio</a></nav>'),
      ]),
    ).toEqual([]);
  });
  it("limits review observations without retaining query text or unsupported fragments", () => {
    const review = page(
      '<nav><a href="/about?key=private-value">About</a><a href="#/private-value">Settings</a><a href="#token-private-value">Token</a><a href="#ABCDEFGHIJKLMNOPQRSTUVWXYZ123456">Opaque</a>' +
        Array.from(
          { length: SCAN_LIMITS.maxReferences + 5 },
          (_, i) => `<a href="/page-${i}">Page ${i}</a>`,
        ).join("") +
        "</nav>",
    ).review;
    const observation = navigationObservation(review);
    expect(observation.navigationReviewComplete).toBe(false);
    expect(observation.menuLinks).toHaveLength(SCAN_LIMITS.maxReferences);
    expect(JSON.stringify(observation)).not.toContain("private-value");
    expect(JSON.stringify(observation)).not.toContain("ABCDEFGHIJKLMNOPQRSTUVWXYZ123456");
  });
  it("marks a page with too many links as incompletely reviewed", () => {
    expect(
      page('<a href="/about">Read more</a>'.repeat(SCAN_LIMITS.maxCandidates + 1)).review.complete,
    ).toBe(false);
  });
});
