import type { ComponentProps, ReactNode } from "react";
import { cn } from "#/lib/utils";
import { Pane } from "./pane";

type Box = ComponentProps<"div">;
const widths = { compact: "max-w-md", form: "max-w-xl", settings: "max-w-2xl", reading: "max-w-3xl", detail: "max-w-[54rem]", page: "max-w-[1080px]", fluid: "max-w-none" };

export function Container({ size = "page", className, ...props }: Box & { size?: keyof typeof widths }) {
  return <div className={cn("mx-auto w-full min-w-0", widths[size], className)} {...props} />;
}
export function Page({ className, ...props }: Box) {
  return <div className={cn("px-(--space-inset) pt-8 pb-(--space-page) sm:pt-(--space-page)", className)} {...props} />;
}
export function Stack({ className, ...props }: Box) {
  return <div className={cn("flex min-w-0 flex-col gap-(--space-block)", className)} {...props} />;
}
export function Cluster({ className, ...props }: Box) {
  return <div className={cn("flex min-w-0 flex-wrap items-center gap-(--space-related)", className)} {...props} />;
}
export function AutoGrid({ className, ...props }: Box) {
  return <div className={cn("grid grid-cols-[repeat(auto-fit,minmax(min(18rem,100%),1fr))] items-start gap-5", className)} {...props} />;
}
type Heading = { title: ReactNode; description?: ReactNode; actions?: ReactNode };
export function PageHeader({ title, eyebrow, description, actions }: Heading & { eyebrow?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-(--space-field)">
      <div className="min-w-0 wrap-anywhere">
        {eyebrow}
        <h1 className="text-page-title m-0">{title}</h1>
        {description && <div className="mt-3 max-w-prose text-muted-foreground">{description}</div>}
      </div>
      {actions}
    </header>
  );
}
export function Section({ title, description, actions, children }: Heading & { children: ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-(--space-inset)">
      <Cluster className="justify-between">
        <div className="min-w-0 wrap-anywhere">
          <h2 className="text-section-title m-0">{title}</h2>
          {description && <div className="text-sm text-muted-foreground">{description}</div>}
        </div>
        {actions}
      </Cluster>
      {children}
    </section>
  );
}
// Ordinary controls retain native tab order. No composite ARIA toolbar keyboard model.
export function Toolbar({ className, ...props }: Box) {
  return <Cluster className={cn("gap-x-2.5 px-3 py-2.5 md:px-4", className)} {...props} />;
}
export function PaneTitleBar({ title, children, description, className, ...props }: Omit<Box, "title"> & Omit<Heading, "actions">) {
  return (
    <Toolbar className={className} {...props}>
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 max-md:basis-full">
        <h1 className="text-pane-title m-0 wrap-anywhere">{title}</h1>
        {description}
      </div>
      {children}
    </Toolbar>
  );
}
export function ActionBar({ sticky = false, className, ...props }: Box & { sticky?: boolean }) {
  return (
    <Cluster
      className={cn(
        "justify-end touch:gap-(--touch-gap)",
        sticky && "sticky bottom-0 z-10 border-t-2 border-border bg-card p-3 pb-[max(.75rem,env(safe-area-inset-bottom))]",
        className,
      )}
      {...props}
    />
  );
}

/** Size against the space left by navigation. The optional rail docks at
 * 60rem, leaving at least 23rem for detail and 360px for the list. */
export function SplitView({ rail, list, detail, selected, detailOnly = false }: { rail?: ReactNode; list: ReactNode; detail: ReactNode; selected: boolean; detailOnly?: boolean }) {
  return (
    <Pane className="@container/split">
      {!detailOnly && (
        <>
          {rail}
          <div
            className={cn(
              "min-h-0 min-w-0 flex-1 flex-col @min-[45rem]/split:w-[360px] @min-[45rem]/split:flex-none @min-[45rem]/split:border-r-2 @min-[45rem]/split:border-border",
              selected ? "hidden @min-[45rem]/split:flex" : "flex",
            )}
          >
            {list}
          </div>
        </>
      )}
      <section className={cn("min-h-0 min-w-0 flex-1 flex-col bg-background", detailOnly || selected ? "flex" : "hidden @min-[45rem]/split:flex")}>{detail}</section>
    </Pane>
  );
}
