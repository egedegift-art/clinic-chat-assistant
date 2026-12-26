import assert from "node:assert/strict";
import { test } from "node:test";
import { ConfigError, findWarnings, loadConfig, parseConfig } from "../src/config.js";
import { sampleConfig, sampleText } from "./helpers.js";

const problemsOf = (text) => {
  try {
    parseConfig(text);
  } catch (error) {
    assert.ok(error instanceof ConfigError);
    return error.problems.join("\n");
  }
  return "";
};

test("the clinic.yaml in the main folder loads", () => {
  assert.ok(loadConfig(new URL("../clinic.yaml", import.meta.url)).services.length > 0);
});

test("number prices get the clinic's currency, and worded prices stay as written", () => {
  const { facts } = sampleConfig();
  assert.match(facts, /Signature Facial: \$85; 60 minutes/);
  assert.match(facts, /Light Chemical Peel: from \$140; 45 minutes; needs a consultation first/);
  assert.match(facts, /Consultation fee: \$40/);
});

test("every mistake is listed at once, in words a clinic can act on", () => {
  const problems = problemsOf(
    sampleText
      .replace("name: Cedar & Sage Skin Clinic", "name:")
      .replace("monday: 09:00-18:00", "monday: 9 to 6")
      .replace("America/New_York", "Marlow Bay")
      .replace("price: 85", "price:")
      .replace("needs_consultation: true", "needs_consultation: maybe"),
  );
  assert.match(problems, /"clinic: name" is empty/);
  assert.match(problems, /"hours: monday" should look like 09:00-18:00/);
  assert.match(problems, /Europe\/London/);
  assert.match(problems, /price of Signature Facial/);
  assert.match(problems, /should be true or false/);
});

test("a file that can't be read names the line", () => {
  assert.match(problemsOf("clinic:\n  name: Cedar\n  about: Open: always\n"), /Line 3 can't be read/);
});

test("an empty file is explained, not crashed on", () => {
  assert.match(problemsOf(""), /"clinic: name" is empty/);
});

test("switching on a second follow-up without a template is caught", () => {
  assert.match(problemsOf(sampleText.replace("enabled: false\n    after_hours: 44", "enabled: true\n    after_hours: 44")), /second: template/);
});

test("an alert number without its country code is caught", () => {
  assert.match(problemsOf(sampleText.replace('alert_number: ""', 'alert_number: "0555 0100"')), /country code/);
});

test("staff details never reach the text the model sees", () => {
  const { facts } = sampleConfig(['alert_number: ""', 'alert_number: "+1 555 010 0999"']);
  assert.doesNotMatch(facts, /5550100999/);
});

test("leftover sample details are pointed out", () => {
  assert.match(findWarnings(sampleConfig()).join(), /sample clinic/);
});
