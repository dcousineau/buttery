import { createFileRoute, Outlet } from "@tanstack/react-router";
import { SettingsNav } from "#/components/settings/SettingsNav";
import { Container, Page } from "#/components/ui/layout";

/**
 * The settings shell: its own navigation beside whichever settings page is open.
 * Each page does its own loading and guarding.
 *
 * Side by side is decided by the room left after the main sidebar, not by the
 * viewport. Below that the navigation is a row above the page.
 */
export const Route = createFileRoute("/settings")({ component: SettingsLayout });

function SettingsLayout() {
  return (
    <Page className="@container/settings">
      <div className="flex flex-col gap-(--space-block) @min-[48rem]/settings:flex-row @min-[48rem]/settings:justify-center @min-[48rem]/settings:gap-(--space-section)">
        <SettingsNav className="mx-auto w-full max-w-2xl @min-[48rem]/settings:sticky @min-[48rem]/settings:top-[calc(var(--header-height,4rem)+var(--space-section))] @min-[48rem]/settings:mx-0 @min-[48rem]/settings:w-48 @min-[48rem]/settings:shrink-0 @min-[48rem]/settings:self-start" />
        <Container size="settings" className="@min-[48rem]/settings:mx-0">
          <Outlet />
        </Container>
      </div>
    </Page>
  );
}
