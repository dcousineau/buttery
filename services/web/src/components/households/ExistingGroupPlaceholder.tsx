import { AtmosphereIcon } from "#/components/ui/atmosphere-icon";
import { Badge } from "#/components/ui/badge";

/**
 * Tells someone creating a household that linking a group they already have
 * isn't available yet.
 *
 * Plain text, not a disabled control: there is nothing to press, so nothing takes
 * focus, and "Coming soon" is read out with the title it belongs to. It brings no
 * border or margin, so it can sit in a card or a dialog.
 */
export function ExistingGroupPlaceholder() {
  return (
    <div className="flex items-start gap-3 text-sm text-muted-foreground">
      <AtmosphereIcon className="mt-0.5 size-5 flex-none" />
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <p className="m-0 font-semibold">Use an Atmosphere Group you already have</p>
          <Badge variant="outline" size="xs">
            Coming soon
          </Badge>
        </div>
        <p className="mt-1 mb-0 text-pretty">Link a group hosted outside Buttery to your household instead of creating a new one.</p>
      </div>
    </div>
  );
}
