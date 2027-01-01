import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// Without a registered size, text-dense and text-muted-foreground
// compete as colors and the later utility silently removes the other.
const twMerge = extendTailwindMerge({
  extend: { theme: { text: ["hero", "page-title", "pane-title", "dialog-title", "section-title", "item-title", "body", "ui", "dense", "caption", "cook-body"] } },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
