import * as React from "react";

import { cn } from "#/lib/utils.ts";
import { Input } from "#/components/ui/input.tsx";

/** Icon size, and the text inset that clears it: the control's own padding, the icon, a gap. */
const SIZES = {
  xs: { icon: "pl-(--control-px-xs) [&_svg]:size-3", input: "pl-[calc(var(--control-px-xs)+0.75rem+0.375rem)]" },
  sm: { icon: "pl-(--control-px-sm) [&_svg]:size-3.5", input: "pl-[calc(var(--control-px-sm)+0.875rem+0.375rem)]" },
  default: { icon: "pl-(--control-px) [&_svg]:size-4", input: "pl-[calc(var(--control-px)+1rem+0.5rem)]" },
  lg: { icon: "pl-(--control-px-lg) [&_svg]:size-4.5", input: "pl-[calc(var(--control-px-lg)+1.125rem+0.5rem)]" },
  xl: { icon: "pl-5 [&_svg]:size-6", input: "pl-[calc(1.25rem+1.5rem+0.75rem)]" },
  "2xl": { icon: "pl-7 [&_svg]:size-8", input: "pl-[calc(1.75rem+2rem+1rem)]" },
} as const;

/**
 * An {@link Input} with a leading icon inside the field.
 *
 * The icon is laid over the input rather than beside it, so the border, focus ring and
 * the invalid and warning states are the input's own and go round both, and a click on
 * the icon lands in the field. The icon is decorative: the label names the field.
 */
function InputWithIcon({ icon, size, className, ...props }: React.ComponentProps<typeof Input> & { icon: React.ReactNode }) {
  const sizes = SIZES[size ?? "default"];
  return (
    <div data-slot="input-with-icon" className="relative w-full">
      <Input size={size} className={cn(sizes.input, className)} {...props} />
      <span aria-hidden="true" className={cn("pointer-events-none absolute inset-y-0 left-0.5 flex items-center text-muted-foreground [&_svg]:shrink-0", sizes.icon)}>
        {icon}
      </span>
    </div>
  );
}

export { InputWithIcon };
