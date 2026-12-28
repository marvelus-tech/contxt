import assert from "node:assert/strict";
import test from "node:test";
import { extractDatapointsFromFacts } from "../pipeline/datapoints.js";

test("extractDatapointsFromFacts ranks percent and money heroes", () => {
  const facts = [
    { text: "The company holds 73% of the regional market." },
    { text: "Revenue was reported at $4 trillion in nominal terms." },
    { text: "Penguins live in Antarctica and nearby islands." },
  ];
  const points = extractDatapointsFromFacts(facts, { claimType: "statistic" });
  assert.equal(points.length, 2);
  assert.match(points[0]!.value, /73/);
  assert.equal(points[0]!.unit, "%");
  assert.match(points[1]!.value, /\$/);
  assert.equal(points[1]!.value, "$4 trillion");
});

test("extractDatapointsFromFacts keeps readable currency for a $4 trillion debt", () => {
  const points = extractDatapointsFromFacts([
    { text: "Gross federal debt was about $4 trillion during 1992." },
  ]);
  assert.equal(points[0]?.value, "$4 trillion");
  assert.doesNotMatch(points[0]?.value ?? "", /4000000000000/);
});

test("extractDatapointsFromFacts skips bare years", () => {
  const facts = [{ text: "The treaty was signed in 1992 after long talks." }];
  const points = extractDatapointsFromFacts(facts);
  assert.equal(points.length, 0);
});

test("extractDatapointsFromFacts skips dates and session boilerplate", () => {
  const facts = [
    { text: "This claim was spoken in the opening of the 11 Oct 1992 presidential debate in St. Louis." },
    { text: "The debate was held on 11 October 1992 in St. Louis." },
  ];
  const points = extractDatapointsFromFacts(facts);
  assert.equal(points.length, 0);
});

test("extractDatapointsFromFacts skips numbers that appear in article titles", () => {
  const facts = [{ text: "The Northrop P-61 Black Widow was a night fighter." }];
  const points = extractDatapointsFromFacts(facts, {
    skipNumbersInTitles: ["Northrop P-61 Black Widow"],
  });
  assert.equal(points.length, 0);
});

test("extractDatapointsFromFacts caps at two heroes", () => {
  const facts = [
    { text: "Output grew 40 percent year over year." },
    { text: "Installations passed 2 million units." },
    { text: "Exports rose 18 percent in the last quarter." },
  ];
  const points = extractDatapointsFromFacts(facts, { maxHero: 2 });
  assert.equal(points.length, 2);
});