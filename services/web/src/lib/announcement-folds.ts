import type { Announcement } from "./announcement.ts";

/** Past this many characters the copy would need a fourth line on a 375px phone,
 * so the body folds behind "More". Counting lets the server pick the layout.
 *
 * Apart from `announcement.ts` because the banner needs only this, and importing
 * that module would put the whole schema in the entry bundle of every page. */
const FOLD_AFTER = 100;

export function announcementFolds({ title, body, cta }: Pick<Announcement, "title" | "body" | "cta">): boolean {
  return Boolean(body) && [title, body, cta?.label].join(" ").length > FOLD_AFTER;
}
