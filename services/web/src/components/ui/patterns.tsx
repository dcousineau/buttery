import type { ComponentProps, ReactNode } from "react";
import { Tabs as BaseTabs } from "@base-ui/react/tabs";
import { ArrowLeft } from "lucide-react";
import { cn } from "#/lib/utils";
import { Spinner } from "./spinner";
import { Separator } from "./separator";

type Box = ComponentProps<"div">;
const surfaces = { canvas: "bg-background", panel: "border-b-2 border-border bg-card", group: "rounded-lg bg-muted", card: "rounded-xl border-2 border-border bg-card shadow-pop" };
export function Surface({ tone = "canvas", className, ...props }: Box & { tone?: keyof typeof surfaces }) {
  return <div className={cn(surfaces[tone], className)} {...props} />;
}
export function Panel(props: Box) {
  return <Surface tone="panel" {...props} />;
}
export function InteractiveCard({ className, ...props }: ComponentProps<"button">) {
  return (
    <button
      type="button"
      className={cn(surfaces.card, "focus-control p-4 text-left transition hover:shadow-pop-md motion-safe:hover:-translate-y-0.5 active:shadow-pop-sm", className)}
      {...props}
    />
  );
}
export function SectionDivider() {
  return <Separator className="my-2" />;
}
export function ListGroup({ className, ...props }: ComponentProps<"ul">) {
  return <ul className={cn("m-0 list-none divide-y divide-border/30 p-0", className)} {...props} />;
}
export function ListItem({
  leading,
  title,
  description,
  trailing,
  actions,
  className,
  ...props
}: Omit<ComponentProps<"li">, "title" | "children"> & { leading?: ReactNode; title: ReactNode; description?: ReactNode; trailing?: ReactNode; actions?: ReactNode }) {
  return (
    <li className={cn("flex flex-wrap items-center gap-3 py-3", className)} {...props}>
      {leading}
      <div className="min-w-0 flex-1 basis-32 wrap-anywhere">
        <div className="text-item-title">{title}</div>
        {description && <div className="text-sm text-muted-foreground">{description}</div>}
      </div>
      {trailing}
      {actions}
    </li>
  );
}
export function MetadataList({ items }: { items: readonly { label: string; value: ReactNode }[] }) {
  return (
    <dl className="m-0 flex flex-wrap gap-4">
      {items.map(({ label, value }) => (
        <div key={label}>
          <dt className="text-caption text-muted-foreground">{label}</dt>
          <dd className="m-0 font-semibold">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
export function BackLink({ children, className, ...props }: ComponentProps<"a">) {
  return (
    <a className={cn("focus-control inline-flex min-h-(--control-h) items-center gap-1 font-semibold underline", className)} {...props}>
      <ArrowLeft aria-hidden="true" className="size-4" />
      {children}
    </a>
  );
}
export function Breadcrumb({ items }: { items: readonly { label: string; href: string }[] }) {
  return (
    <nav aria-label="Breadcrumb">
      <ol className="m-0 flex list-none flex-wrap gap-2 p-0 text-sm">
        {items.map(({ label, href }, i) => (
          <li key={href}>
            {i > 0 && (
              <span aria-hidden="true" className="mr-2">
                /
              </span>
            )}
            {i === items.length - 1 ? (
              <span aria-current="page">{label}</span>
            ) : (
              <a href={href} className="focus-control underline">
                {label}
              </a>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
export function Tabs({ label, items }: { label: string; items: readonly { value: string; label: string; content: ReactNode }[] }) {
  return (
    <BaseTabs.Root defaultValue={items[0]?.value}>
      <BaseTabs.List aria-label={label} className="flex flex-wrap gap-2 border-b-2 border-border">
        {items.map((item) => (
          <BaseTabs.Tab
            key={item.value}
            value={item.value}
            className="focus-inset min-h-(--control-h) rounded-t-lg px-3 font-semibold data-active:bg-secondary data-active:text-secondary-foreground"
          >
            {item.label}
          </BaseTabs.Tab>
        ))}
      </BaseTabs.List>
      {items.map((item) => (
        <BaseTabs.Panel className="focus-control py-3" key={item.value} value={item.value}>
          {item.content}
        </BaseTabs.Panel>
      ))}
    </BaseTabs.Root>
  );
}
export function EmptyState({
  title,
  description,
  icon,
  actions,
  variant = "page",
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  icon?: ReactNode;
  actions?: ReactNode;
  variant?: "page" | "inline" | "compact";
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex min-w-0 flex-col gap-3 wrap-anywhere",
        variant === "inline" ? "items-start p-4" : "items-center px-6 text-center",
        variant === "page" && "py-14",
        variant === "compact" && "gap-1.5 py-6",
        className,
      )}
    >
      {icon && (
        <span aria-hidden="true" className="text-muted-foreground">
          {icon}
        </span>
      )}
      <div>
        <p className={cn("m-0 font-bold", variant === "compact" ? "text-dense" : "text-base")}>{title}</p>
        {description && <div className="mt-1 max-w-sm text-sm text-pretty text-muted-foreground">{description}</div>}
      </div>
      {actions}
    </div>
  );
}
export function LoadingState({ children }: { children: ReactNode }) {
  return (
    <div role="status" className="flex items-center gap-2 py-4">
      <Spinner aria-hidden="true" />
      {children}
    </div>
  );
}
export function ErrorState({ children, retry }: { children: ReactNode; retry?: ReactNode }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 border-l-4 border-destructive p-3">
      {children}
      {retry}
    </div>
  );
}
export function StatusBanner({ className, ...props }: Box) {
  return (
    <div
      role="status"
      className={cn("flex flex-wrap items-center gap-2.5 rounded-lg border-2 border-border bg-secondary px-3 py-2.5 text-secondary-foreground shadow-pop-sm", className)}
      {...props}
    />
  );
}
