import { Dialog, DialogContent } from "#/components/ui/dialog";
import { Button } from "#/components/ui/button";
import { VisibilityBadge } from "#/components/ui/visibility-badge";
import type { RecipeVisibility } from "#/lib/recipes/visibility";
import { RecipeView, type RecipeViewData } from "../RecipeView";

/**
 * The create form's Preview (plan §A5/§A6): the recipe detail rendered full-width
 * from the current unsaved form state via the same `RecipeView` used on the real
 * detail page. Read-only — no actions, nothing is saved.
 */
export function PreviewDialog({
  open,
  onOpenChange,
  data,
  visibility,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  data: RecipeViewData;
  /** What the recipe will be once it is saved, short of publishing it. */
  visibility: RecipeVisibility;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="xl" className="p-0">
        <div className="flex items-center gap-2 border-b-2 border-border px-3.5 py-2">
          <span className="text-sm font-bold">Preview</span>
          <VisibilityBadge visibility={visibility} />
          <Button variant="ghost" size="sm" className="ml-auto" onClick={() => onOpenChange(false)}>
            Back to editing
          </Button>
        </div>
        <div className="max-h-[min(80vh,900px)] overflow-auto p-5">
          <RecipeView data={data} />
        </div>
      </DialogContent>
    </Dialog>
  );
}
