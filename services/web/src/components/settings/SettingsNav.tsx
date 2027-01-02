import { Link, linkOptions, useRouterState } from "@tanstack/react-router";
import { Users } from "lucide-react";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "#/components/ui/sidebar";

/** One entry per settings page, in the order they are listed. */
const SETTINGS_PAGES = [{ label: "Household", icon: Users, link: linkOptions({ to: "/settings/household" }) }];

/** Navigation between settings pages: a list beside the page, or a row above it when `/settings` is narrow. */
export function SettingsNav({ className }: { className?: string }) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  return (
    <nav aria-label="Settings" className={className}>
      <SidebarMenu className="flex-row flex-wrap gap-1 @min-[48rem]/settings:flex-col">
        {SETTINGS_PAGES.map(({ label, icon: Icon, link }) => (
          <SidebarMenuItem key={link.to}>
            {/* `Link` sets aria-current on the open page. */}
            <SidebarMenuButton
              isActive={pathname === link.to || pathname.startsWith(`${link.to}/`)}
              className="data-active:border-2 data-active:border-border data-active:shadow-pop-sm"
              render={<Link {...link} />}
            >
              <Icon />
              <span>{label}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        ))}
      </SidebarMenu>
    </nav>
  );
}
