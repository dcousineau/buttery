import { expect, test } from "vitest";
import { cn } from "./utils";

test("type roles coexist with colors and replace previous sizes", () => {
  expect(cn("text-sm text-muted-foreground", "text-dense")).toBe("text-muted-foreground text-dense");
  expect(cn("text-pane-title", "text-secondary")).toBe("text-pane-title text-secondary");
  expect(cn("text-dialog-title", "text-2xl")).toBe("text-2xl");
});
