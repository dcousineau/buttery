import { useRef, type ReactNode } from "react";
import { Search, X } from "lucide-react";
import { NumberField } from "@base-ui/react/number-field";
import { cn } from "#/lib/utils";
import { Button, buttonVariants } from "./button";
import { Spinner } from "./spinner";
import { Cluster } from "./layout";

export function SearchField({
  value,
  onValueChange,
  label,
  placeholder,
  loading,
  count,
  className,
}: {
  value: string;
  onValueChange: (value: string) => void;
  label: string;
  placeholder?: string;
  loading?: boolean;
  count?: number;
  className?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div
      className={cn(
        "flex min-w-0 items-center gap-(--space-inline) rounded-lg border-2 border-input bg-card pl-2.5 focus-within:border-ring focus-within:shadow-pop focus-within:outline-3 focus-within:outline-offset-2 focus-within:outline-ring",
        className,
      )}
    >
      {loading ? <Spinner /> : <Search aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />}
      <input
        ref={ref}
        type="search"
        aria-label={label}
        value={value}
        placeholder={placeholder ?? label}
        onChange={(e) => onValueChange(e.target.value)}
        className="h-[calc(var(--control-h)-4px)] min-w-0 flex-1 bg-transparent text-base outline-none md:text-sm [&::-webkit-search-cancel-button]:hidden"
      />
      {count !== undefined && (
        <span role="status" className="pr-1 text-xs text-muted-foreground">
          {count}
          <span className="sr-only"> results</span>
        </span>
      )}
      {value && (
        <button
          type="button"
          aria-label="Clear the search"
          onClick={() => {
            onValueChange("");
            ref.current?.focus();
          }}
          className="focus-inset grid -my-0.5 size-(--control-h) shrink-0 place-items-center rounded-md hover:bg-accent"
        >
          <X aria-hidden="true" className="size-4" />
        </button>
      )}
    </div>
  );
}
export function SegmentedControl<T extends string>({
  label,
  options,
  value,
  onValueChange,
  className,
}: {
  label: string;
  options: readonly { value: T; label: ReactNode }[];
  value: T;
  onValueChange: (value: T) => void;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn("inline-flex max-w-full divide-x-2 divide-border overflow-hidden rounded-lg border-2 border-border bg-card shadow-pop-sm", className)}
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onValueChange(option.value)}
          className="focus-inset inline-flex min-h-(--control-h-sm) flex-auto items-center justify-center gap-(--space-inline) px-(--control-px-sm) text-xs font-semibold hover:bg-accent aria-pressed:bg-secondary aria-pressed:text-secondary-foreground [&>svg]:size-4"
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
export function ButtonGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Cluster role="group" aria-label={label}>
      {children}
    </Cluster>
  );
}
export function FilterBar({ label, children }: { label: string; children: ReactNode }) {
  return <ButtonGroup label={label}>{children}</ButtonGroup>;
}
export function FilterChip({ selected, onChange, children }: { selected: boolean; onChange: (value: boolean) => void; children: ReactNode }) {
  return (
    <Button type="button" size="sm" variant={selected ? "secondary" : "outline"} aria-pressed={selected} onClick={() => onChange(!selected)}>
      {children}
    </Button>
  );
}
export function Stepper({
  label,
  value,
  onValueChange,
  min,
  max,
  step,
  large = false,
}: {
  label: string;
  step?: number;
  large?: boolean;
  value: number;
  onValueChange: (value: number) => void;
  min?: number;
  max?: number;
}) {
  const style = cn(buttonVariants({ variant: "outline", size: large ? "icon-xl" : "icon" }));
  return (
    <NumberField.Root
      step={step}
      min={min}
      max={max}
      value={value}
      onValueChange={(next) => {
        if (next !== null) onValueChange(next);
      }}
    >
      <NumberField.Group className="flex items-center gap-2">
        <NumberField.Decrement aria-label={"Decrease " + label} className={style}>
          −
        </NumberField.Decrement>
        <NumberField.Input
          aria-label={label}
          className={cn("focus-control w-16 rounded-lg border-2 border-input bg-card text-center", large ? "h-(--control-h-xl) text-xl" : "h-(--control-h)")}
        />
        <NumberField.Increment aria-label={"Increase " + label} className={style}>
          +
        </NumberField.Increment>
      </NumberField.Group>
    </NumberField.Root>
  );
}
