import { describe, expect, test } from "vitest";

import { InputError, readInputs } from "../src/inputs.js";

const base = { "INPUT_CIRCUITS": "circuits/a.circom", "INPUT_GITHUB-TOKEN": "t" };

describe("readInputs", () => {
  test("defaults", () => {
    expect(readInputs(base)).toEqual({
      circuits: ["circuits/a.circom"],
      includeDirs: [],
      optimization: "O0",
      groupBy: "template",
      top: 10,
      baseRef: null,
      comment: true,
      commentId: "",
      failOnIncreasePercent: null,
      token: "t",
    });
  });

  test("multiline lists drop blanks and # comments", () => {
    const r = readInputs({
      ...base,
      INPUT_CIRCUITS: "  a.circom\n\n# skip me\n b.circom  \n",
      "INPUT_INCLUDE-DIRS": "node_modules\n  lib  \n",
    });
    expect(r.circuits).toEqual(["a.circom", "b.circom"]);
    expect(r.includeDirs).toEqual(["node_modules", "lib"]);
  });

  test("explicit values", () => {
    const r = readInputs({
      ...base,
      INPUT_OPTIMIZATION: "O2",
      "INPUT_GROUP-BY": "instance",
      INPUT_TOP: "25",
      "INPUT_BASE-REF": " abc123 ",
      INPUT_COMMENT: "FALSE",
      "INPUT_COMMENT-ID": "main",
      "INPUT_FAIL-ON-INCREASE-PERCENT": "2.5",
    });
    expect(r).toMatchObject({
      optimization: "O2",
      groupBy: "instance",
      top: 25,
      baseRef: "abc123",
      comment: false,
      commentId: "main",
      failOnIncreasePercent: 2.5,
    });
  });

  test.each([
    ["INPUT_OPTIMIZATION", "O3", "optimization"],
    ["INPUT_TOP", "0", "top"],
    ["INPUT_TOP", "51", "top"],
    ["INPUT_TOP", "x", "top"],
    ["INPUT_GROUP-BY", "file", "group-by"],
    ["INPUT_COMMENT", "yes", "comment"],
    ["INPUT_FAIL-ON-INCREASE-PERCENT", "-1", "fail-on-increase-percent"],
    ["INPUT_FAIL-ON-INCREASE-PERCENT", "lots", "fail-on-increase-percent"],
    ["INPUT_COMMENT-ID", "a b", "comment-id"],
    ["INPUT_BASE-REF", "--upload-pack=touch /tmp/x", "base-ref"],
  ])("%s=%s is an InputError naming %s", (key, value, name) => {
    expect(() => readInputs({ ...base, [key]: value })).toThrow(InputError);
    expect(() => readInputs({ ...base, [key]: value })).toThrow(name);
  });

  test("circuits: at least 1, at most 20", () => {
    expect(() => readInputs({ ...base, INPUT_CIRCUITS: "\n# none\n" })).toThrow("circuits");
    const many = Array.from({ length: 21 }, (_, i) => `c${i}.circom`).join("\n");
    expect(() => readInputs({ ...base, INPUT_CIRCUITS: many })).toThrow("at most 20");
  });
});
