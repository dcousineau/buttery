import { describe, expect, it } from "vitest";
import { HANDLE_LABEL_MAX, handleProblem, normalizeHandleLabel, parseHandleLabel, suggestHandleLabel } from "./household-handle";

describe("suggesting a handle from a household's name", () => {
  it.each([
    ["Smiths", "smiths"],
    ["The Cousineau kitchen", "the-cousineau-kitchen"],
    ["Zoë’s  Café", "zoes-cafe"],
    ["Mom & Dad", "mom-and-dad"],
    ["  --Flat 4B!--  ", "flat-4b"],
    ["123", "123"],
    ["家族", "household"],
    ["🧈🧈", "household"],
    ["   ", ""],
  ])("%s → %s", (name, label) => {
    expect(suggestHandleLabel(name)).toBe(label);
  });

  it("cuts a long name between words, and a long word anywhere", () => {
    expect(suggestHandleLabel("The very big kitchen of the Cousineau family")).toBe("the-very-big-kitchen-of-the");
    expect(suggestHandleLabel("k".repeat(64))).toBe("k".repeat(30));
    expect(suggestHandleLabel(`a ${"k".repeat(60)}`)).toHaveLength(30);
  });

  it("only ever suggests what the host could accept", () => {
    for (const name of ["-", "a-", "ß", "İstanbul", "x'", "a_b", `${"ab ".repeat(20)}`]) expect(handleProblem(suggestHandleLabel(name))).toBeNull();
  });
});

describe("a handle typed by hand", () => {
  it("is read without its @, spaces and capitals", () => {
    expect(normalizeHandleLabel(" @Smiths ")).toBe("smiths");
    expect(parseHandleLabel("Smiths")).toBe("smiths");
  });

  // Each answered the same way by createGroup on group-host 0.16.0.
  it.each(["x", "123", "a--b", "l".repeat(HANDLE_LABEL_MAX)])("allows %s", (label) => {
    expect(handleProblem(label)).toBeNull();
  });
  it.each(["", "a_b", "-x", "x-", "a.b", "é", "a b", "l".repeat(HANDLE_LABEL_MAX + 1)])("refuses %j", (label) => {
    expect(handleProblem(label)).not.toBeNull();
    expect(() => parseHandleLabel(label)).toThrow();
  });
  it("refuses anything that is not text", () => {
    expect(() => parseHandleLabel(undefined)).toThrow("Pick a handle.");
  });
});
