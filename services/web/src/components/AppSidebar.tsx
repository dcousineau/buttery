import { Link, useRouterState } from "@tanstack/react-router";
import { BookOpenText, CalendarRange, Dices, Home, Settings, ShoppingBasket } from "lucide-react";
import { useConversionNudge } from "#/components/households/use-conversion-nudge";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "#/components/ui/sidebar";
import type { ComponentType } from "react";

type NavEntry = {
  label: string;
  icon: ComponentType<{ className?: string }>;
  to?: string;
  /** Match `to` exactly instead of by prefix — for entries that are an ancestor
   * of another entry's path and would otherwise stay lit on its pages. */
  exact?: boolean;
  soon?: boolean;
};

const NAV_ENTRIES: Array<NavEntry> = [
  { label: "Home", icon: Home, to: "/household", exact: true },
  { label: "Recipes", icon: BookOpenText, to: "/household/recipes" },
  { label: "Shopping list", icon: ShoppingBasket, to: "/household/list" },
  { label: "Meal planner", icon: CalendarRange, to: "/household/plan" },
  { label: "Randomizer", icon: Dices, to: "/household/randomizer" },
];

const ACTIVE = "data-active:border-2 data-active:border-border data-active:shadow-pop-sm";

export default function AppSidebar() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const { setOpenMobile } = useSidebar();
  const needsAttention = useConversionNudge();

  return (
    <Sidebar>
      <nav aria-label="Main" className="contents">
        <SidebarContent className="pt-2">
          <SidebarGroup>
            <SidebarGroupLabel>The pantry</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {NAV_ENTRIES.map((entry) => {
                  const Icon = entry.icon;
                  return (
                    <SidebarMenuItem key={entry.label}>
                      {entry.to ? (
                        <SidebarMenuButton
                          // Prefix match keeps a section active on its child routes
                          // (e.g. /household/recipes stays active on
                          // /household/recipes/{id}). Home is "/household", the
                          // parent of every other section, so it opts out.
                          isActive={pathname === entry.to || (!entry.exact && pathname.startsWith(`${entry.to}/`))}
                          className={ACTIVE}
                          render={<Link to={entry.to} onClick={() => setOpenMobile(false)} />}
                        >
                          <Icon />
                          <span>{entry.label}</span>
                        </SidebarMenuButton>
                      ) : (
                        <>
                          <SidebarMenuButton aria-disabled="true" aria-label={`${entry.label} (coming soon)`}>
                            <Icon />
                            <span>{entry.label}</span>
                          </SidebarMenuButton>
                          <SidebarMenuBadge aria-hidden="true" className="text-[0.6rem] tracking-wide text-muted-foreground uppercase">
                            soon
                          </SidebarMenuBadge>
                        </>
                      )}
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>
        {/* Settings sinks to the bottom: SidebarContent is flex-1. */}
        <SidebarFooter>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton
                isActive={pathname === "/settings" || pathname.startsWith("/settings/")}
                className={ACTIVE}
                render={<Link to="/settings" onClick={() => setOpenMobile(false)} />}
              >
                <span className="relative flex shrink-0">
                  <Settings />
                  {needsAttention ? (
                    // Alert badge, bottom right of the gear; the sr-only words below carry it for screen readers.
                    <span
                      aria-hidden="true"
                      className="absolute -right-1.5 -bottom-1.5 flex size-3.5 items-center justify-center rounded-full bg-destructive text-[0.625rem] leading-none font-bold text-primary-foreground ring-2 ring-sidebar"
                    >
                      !
                    </span>
                  ) : null}
                </span>
                <span>
                  Settings
                  {needsAttention ? <span className="sr-only"> (needs attention)</span> : null}
                </span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarFooter>
      </nav>
    </Sidebar>
  );
}
