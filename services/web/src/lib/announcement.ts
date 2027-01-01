import * as z from "zod";

/**
 * The system announcement: one short message across the top of every page.
 *
 * It is authored as JSON in the payload of the PostHog flag below, and the flag's
 * release condition picks the audience. This module is the contract for that
 * JSON. It is read by the server, which drops anything that does not parse, and
 * by `scripts/announcement.ts`, which refuses to publish it in the first place.
 *
 * That script runs under bare Node, so nothing here may use the `#/` alias.
 */

export const ANNOUNCEMENT_FLAG = "system-announcement";

/** The person property the server sends, and the flag's condition matches on, as
 * the strings "true" and "false". */
export const LOGGED_IN_PROPERTY = "logged_in";

/** Same-site path or https. Both slashes are excluded after the first because
 * browsers read `//host` and `/\host` as another origin. */
const HREF = /^(?:https:\/\/[^\s/]+\S*|\/(?![/\\])\S*)$/;

const announcementFields = z.strictObject({
  /** What a dismissal is remembered against: a new message needs a new id. */
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{2,63}$/, "use 3–64 lowercase letters, digits and hyphens"),
  /** `news` = something shipped, `notice` = planned work, `outage` = broken right now. */
  tone: z.enum(["news", "notice", "outage"]),
  title: z.string().trim().min(1).max(80),
  body: z.string().trim().min(1).max(400).optional(),
  cta: z
    .strictObject({
      label: z.string().trim().min(1).max(30),
      href: z.string().max(500).regex(HREF, "use an https:// URL or a path on this site starting with /"),
    })
    .optional(),
  dismissible: z.boolean(),
  startsAt: z.iso.datetime({ offset: true }).optional(),
  endsAt: z.iso.datetime({ offset: true }).optional(),
});

export const announcementSchema = announcementFields.refine(({ startsAt, endsAt }) => !startsAt || !endsAt || Date.parse(startsAt) < Date.parse(endsAt), {
  path: ["endsAt"],
  message: "must be after startsAt",
});

export type Announcement = z.infer<typeof announcementSchema>;

export type AnnouncementPhase = "scheduled" | "live" | "ended";

export function announcementPhase({ startsAt, endsAt }: Pick<Announcement, "startsAt" | "endsAt">, now: number): AnnouncementPhase {
  if (endsAt && now >= Date.parse(endsAt)) return "ended";
  if (startsAt && now < Date.parse(startsAt)) return "scheduled";
  return "live";
}
