import { createFileRoute, redirect } from "@tanstack/react-router";
import { getRecipeForEdit, requireActiveHousehold } from "#/lib/api";
import { RecipeForm } from "#/components/recipes/create/RecipeForm";
import { seo } from "#/lib/seo";

/**
 * Edit a recipe that has no public record, in the same full-page form it was
 * made in. A public recipe, or one that is not in the box, goes back to its own
 * page, which says what can be done with it.
 */
export const Route = createFileRoute("/household/recipes/$id_/edit")({
  loader: async ({ params }) => {
    const [household, recipe] = await Promise.all([requireActiveHousehold(), getRecipeForEdit(params.id)]);
    if (!recipe) throw redirect({ to: "/household/recipes/$id", params: { id: params.id }, replace: true });
    return { household, recipe };
  },
  // The form is seeded once, so every visit has to start from what is stored now.
  gcTime: 0,
  shouldReload: true,
  head: () => ({ meta: seo({ title: "Edit recipe · Buttery", description: "Change a recipe in your household's box." }) }),
  component: EditRecipePage,
});

function EditRecipePage() {
  const { household, recipe } = Route.useLoaderData();
  return <RecipeForm key={recipe.recipeId} householdName={household.name} hasAccount={household.hasAccount} sourceUrl={recipe.sourceUrl} edit={recipe} />;
}
