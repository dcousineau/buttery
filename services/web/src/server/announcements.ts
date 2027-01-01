import { createServerFn } from "@tanstack/react-start";
import * as z from "zod";
import type { Announcement } from "#/lib/announcement";

/** Holds the id of the last announcement this browser dismissed. Set here rather
 * than in JS because Safari expires script-written cookies after a week. */
const DISMISSED_COOKIE = "buttery_announcement_dismissed";
const ONE_YEAR_S = 60 * 60 * 24 * 365;

export const getAnnouncement = createServerFn({ method: "GET" }).handler(async (): Promise<Announcement | null> => {
  const { getCurrentAnnouncement } = await import("./announcement-feed");
  const [everyone, member] = await Promise.all([getCurrentAnnouncement(false), getCurrentAnnouncement(true)]);
  // Almost always the case, and it spares every page render a session lookup.
  if (!everyone && !member) return null;

  const { getServerSession } = await import("./household/session");
  const announcement = (await getServerSession()) ? member : everyone;
  if (!announcement) return null;

  const { getCookie } = await import("@tanstack/react-start/server");
  return announcement.dismissible && getCookie(DISMISSED_COOKIE) === announcement.id ? null : announcement;
});

export const dismissAnnouncement = createServerFn({ method: "POST" })
  .validator(z.object({ id: z.string().min(1).max(64) }))
  .handler(async ({ data }): Promise<{ ok: true }> => {
    const { setCookie } = await import("@tanstack/react-start/server");
    setCookie(DISMISSED_COOKIE, data.id, {
      httpOnly: true,
      maxAge: ONE_YEAR_S,
      path: "/",
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
    });
    return { ok: true };
  });
