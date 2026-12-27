/**
 * A half-made household, carried in the URL through re-authorization. Each value is
 * sent as a JSON string, or the router would read a household called "123" as a
 * number.
 */
export interface HouseholdFormSearch {
  /** The new household's name. Absent when `handle` is for converting the open one. */
  create?: string;
  /** The label of the handle picked for it. */
  handle?: string;
}

export function readHouseholdFormSearch({ create, handle }: Record<string, unknown>): HouseholdFormSearch {
  return { ...(typeof create === "string" ? { create } : {}), ...(typeof handle === "string" ? { handle } : {}) };
}

/** The path that brings someone back to `path` with the form as they left it. */
export function householdFormPath(path: string, form: HouseholdFormSearch): string {
  const query = Object.entries(form).map(([key, value]) => `${key}=${encodeURIComponent(JSON.stringify(value))}`);
  return `${path}?${query.join("&")}`;
}
