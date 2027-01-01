// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Announcement } from "#/lib/announcement";
import { keys } from "#/lib/api";
import { AnnouncementBanner } from "./AnnouncementBanner";

const mocks = vi.hoisted(() => ({ capture: vi.fn(), dismiss: vi.fn(() => Promise.resolve({ ok: true })) }));
vi.mock("#/lib/analytics", () => ({ useAnalytics: () => ({ posthog: { capture: mocks.capture }, enabled: true }) }));
vi.mock("#/server/announcements", () => ({ getAnnouncement: vi.fn(() => Promise.resolve(null)), dismissAnnouncement: mocks.dismiss }));

const message: Announcement = { id: "first", tone: "outage", title: "Imports are down", dismissible: true };

function show(announcement: Announcement | null) {
  const client = new QueryClient();
  client.setQueryData(keys.announcement(), announcement);
  return render(
    <QueryClientProvider client={client}>
      <AnnouncementBanner />
      <main id="main-content" tabIndex={-1} />
    </QueryClientProvider>,
  );
}

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

it("renders nothing but the live region without an announcement", () => {
  const { container } = show(null);
  expect(screen.queryByRole("region")).toBeNull();
  expect(container.querySelector("[aria-live=polite]")).not.toBeNull();
});

it("dismisses: hides at once, records it, and moves focus to the page", async () => {
  show(message);
  fireEvent.click(screen.getByRole("button", { name: "Dismiss announcement" }));
  await waitFor(() => expect(screen.queryByRole("region")).toBeNull());
  expect(mocks.dismiss).toHaveBeenCalledWith({ data: { id: "first" } });
  expect(document.activeElement?.id).toBe("main-content");
});

it("offers no dismiss button when it may not be dismissed", () => {
  show({ ...message, dismissible: false });
  expect(screen.queryByRole("button")).toBeNull();
});

it("counts one view across remounts", () => {
  const once = { ...message, id: "second" };
  show(once).unmount();
  show(once);
  expect(mocks.capture).toHaveBeenCalledTimes(1);
  expect(mocks.capture).toHaveBeenCalledWith("announcement_shown", { announcement_id: "second", tone: "outage" });
});

it("opens outside links in a new tab and says so, but not our own", () => {
  const { unmount } = show({ ...message, cta: { label: "Status", href: "https://status.example.com" } });
  expect(screen.getByRole("link", { name: /opens in a new tab/ }).getAttribute("target")).toBe("_blank");
  unmount();
  show({ ...message, cta: { label: "Recipes", href: "/recipes" } });
  expect(screen.getByRole("link", { name: "Recipes" }).hasAttribute("target")).toBe(false);
});
