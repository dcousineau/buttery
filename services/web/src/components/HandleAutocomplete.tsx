import { useEffect, useRef, useState } from "react";
import { AtmosphereIcon } from "#/components/ui/atmosphere-icon";
import { Autocomplete, AutocompleteContent, AutocompleteInput, AutocompleteItem, AutocompleteList } from "#/components/ui/autocomplete";
import { Avatar, AvatarFallback, AvatarImage } from "#/components/ui/avatar";
import { InputWithIcon } from "#/components/ui/input-with-icon";
import { createHandleTypeahead, type HandleSuggestion } from "#/lib/handle-typeahead";
import type { ComponentProps } from "react";

/** One for the page, so leaving the login screen and coming back does not refill the request budget. */
const typeahead = createHandleTypeahead();

/**
 * The handle field, with suggestions as it is typed. Free text always wins: a
 * suggestion fills the field when picked and never submits the form.
 */
export function HandleAutocomplete({
  value,
  onValueChange,
  ...inputProps
}: { value: string; onValueChange: (value: string) => void } & Pick<ComponentProps<"input">, "id" | "aria-invalid" | "aria-describedby" | "aria-required">) {
  const [suggestions, setSuggestions] = useState<HandleSuggestion[]>([]);
  const [wanted, setWanted] = useState(false);
  const highlighted = useRef<HandleSuggestion | undefined>(undefined);
  const composing = useRef(false);
  const open = wanted && suggestions.length > 0;

  useEffect(() => () => typeahead.cancel(), []);

  function pick(handle: string) {
    typeahead.cancel();
    setSuggestions([]);
    setWanted(false);
    onValueChange(handle);
  }

  return (
    <>
      <Autocomplete
        filter={null}
        items={suggestions}
        itemToStringValue={(suggestion: HandleSuggestion) => suggestion.handle}
        value={value}
        onValueChange={(next, { reason }) => {
          if (reason === "item-press") {
            pick(next);
            return;
          }
          onValueChange(next);
          if (composing.current) typeahead.cancel();
          else typeahead.update(next, setSuggestions);
        }}
        open={open}
        onOpenChange={setWanted}
        onItemHighlighted={(suggestion) => {
          highlighted.current = suggestion;
        }}
      >
        <AutocompleteInput
          {...inputProps}
          render={<InputWithIcon icon={<AtmosphereIcon />} size="lg" />}
          type="text"
          // Phone keyboards then offer "." and leave words alone; it does not validate anything.
          inputMode="url"
          placeholder="alice.bsky.social"
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          onCompositionStart={() => {
            composing.current = true;
            typeahead.cancel();
          }}
          onCompositionEnd={(event) => {
            composing.current = false;
            typeahead.update(event.currentTarget.value, setSuggestions);
          }}
          onBlur={() => {
            typeahead.cancel();
            if (!open) setWanted(false);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") typeahead.cancel();
            // Tab takes the highlighted suggestion and still moves on.
            if (event.key === "Tab" && !event.shiftKey && open && highlighted.current) pick(highlighted.current.handle);
            if (event.key === "Escape" && !open) {
              typeahead.cancel();
              setWanted(false);
              // Base UI would empty the field here.
              event.preventBaseUIHandler();
            }
          }}
        />
        <AutocompleteContent>
          <AutocompleteList aria-label="Suggested handles">
            {(suggestion: HandleSuggestion) => (
              <AutocompleteItem key={suggestion.handle} value={suggestion}>
                <Avatar aria-hidden="true">
                  {suggestion.avatar ? <AvatarImage src={suggestion.avatar} alt="" width={28} height={28} loading="lazy" decoding="async" referrerPolicy="no-referrer" /> : null}
                  <AvatarFallback>
                    <AtmosphereIcon className="size-4" />
                  </AvatarFallback>
                </Avatar>
                <span className="flex min-w-0 flex-col">
                  <span className="truncate font-semibold">@{suggestion.handle}</span>
                  {suggestion.displayName ? <bdi className="truncate text-xs text-muted-foreground">{suggestion.displayName}</bdi> : null}
                </span>
              </AutocompleteItem>
            )}
          </AutocompleteList>
        </AutocompleteContent>
      </Autocomplete>
      {/* `aria-live` is spelled out because Base UI hides the rest of the page while the list is open, except for elements that carry it. */}
      <span role="status" aria-live="polite" className="sr-only">
        {open ? `${suggestions.length} ${suggestions.length === 1 ? "suggestion" : "suggestions"}. Use the up and down arrow keys to choose.` : ""}
      </span>
    </>
  );
}
