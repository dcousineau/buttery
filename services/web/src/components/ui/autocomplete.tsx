"use client";

import { Autocomplete as AutocompletePrimitive } from "@base-ui/react/autocomplete";

import { cn } from "#/lib/utils.ts";

/** Free text with a list of suggestions (base-ui): an ARIA combobox whose value is
 * whatever was typed, not a choice from the list. Give `AutocompleteInput` a
 * `render` of `Input` or `InputWithIcon`; the popup matches its width. Sticker
 * styling mirrors the dropdown menu and popover. */
const Autocomplete = AutocompletePrimitive.Root;

function AutocompleteInput({ ...props }: AutocompletePrimitive.Input.Props) {
  return <AutocompletePrimitive.Input {...props} />;
}

function AutocompleteContent({ className, ...props }: AutocompletePrimitive.Popup.Props) {
  return (
    <AutocompletePrimitive.Portal>
      <AutocompletePrimitive.Positioner className="isolate z-(--z-popover) outline-none" align="start" sideOffset={8}>
        <AutocompletePrimitive.Popup
          data-slot="autocomplete-content"
          className={cn(
            "max-h-(--available-height) w-(--anchor-width) origin-(--transform-origin) overflow-y-auto rounded-xl border-2 border-border bg-popover p-1 text-popover-foreground shadow-pop-md duration-100 outline-none data-[side=bottom]:slide-in-from-top-2 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0",
            className,
          )}
          {...props}
        />
      </AutocompletePrimitive.Positioner>
    </AutocompletePrimitive.Portal>
  );
}

function AutocompleteList({ className, ...props }: AutocompletePrimitive.List.Props) {
  return <AutocompletePrimitive.List data-slot="autocomplete-list" className={cn("outline-none", className)} {...props} />;
}

/** At least 44px tall at every size: the list opens under a thumb as often as a mouse. */
function AutocompleteItem({ className, ...props }: AutocompletePrimitive.Item.Props) {
  return (
    <AutocompletePrimitive.Item
      data-slot="autocomplete-item"
      className={cn(
        "flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-3 py-1.5 text-sm outline-none select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground",
        className,
      )}
      {...props}
    />
  );
}

export { Autocomplete, AutocompleteInput, AutocompleteContent, AutocompleteList, AutocompleteItem };
