import { createServerFn } from "@tanstack/react-start";
import type { Kysely } from "kysely";
import * as z from "zod";
import { HOUSEHOLD_COLLECTION_NSID, HOUSEHOLD_SPACE_NSID, SAVED_RECIPE_NSID, householdSpaceRef } from "@buttery/lexicons/household";
import type { DB } from "#/db/types";
import type { JsonValue, ProtocolEdge, ProtocolNode, RecipeProtocolPayload } from "#/devtools/protocol-types";
import { ABOUT_NSID, MEMBERSHIP_NSID, membersSpaceRef, metaSpaceRef } from "./household/group-mapping";

/**
 * The devtools "Recipe Protocol" panel's read: which atproto records make this
 * recipe a household recipe, read back from where each one lives.
 *
 * Reads only. It calls the host through `callAsGroup`, not `callAsHousehold`,
 * so a lost group session shows as an error on the node and does NOT mark the
 * household `needs_reauth` — looking must not change what is looked at.
 */

const PUBLIC_RECIPE_NSID = "exchange.recipe.recipe";

const MAX_COLLECTIONS = 20;

const recipeIdInput = z.object({ recipeId: z.string().min(1).max(512) });

/** A query against the group host as the group. Injected so the db test needs no host. */
export type ReadHost = (groupDid: string, nsid: string, params: Record<string, string>) => Promise<unknown>;

/** Rows carry `Date`s; the wire carries JSON. */
function toJson(value: unknown): JsonValue {
  return JSON.parse(JSON.stringify(value ?? null)) as JsonValue;
}

interface Read {
  record: JsonValue | null;
  error: string | null;
}

async function read(readHost: ReadHost, groupDid: string, nsid: string, params: Record<string, string>): Promise<Read> {
  try {
    return { record: toJson(await readHost(groupDid, nsid, params)), error: null };
  } catch (error) {
    return { record: null, error: error instanceof Error ? error.message : String(error) };
  }
}

function hostNode(base: Omit<ProtocolNode, "state" | "stateNote" | "record" | "recordError">, got: Read, owed: boolean): ProtocolNode {
  if (got.error !== null) {
    return { ...base, state: owed ? "pending" : "error", stateNote: owed ? `Not written yet: ${got.error}` : got.error, record: null, recordError: got.error };
  }
  return {
    ...base,
    state: owed ? "pending" : "present",
    stateNote: owed ? "The host holds an older version; a write is owed." : "Read back from the group host.",
    record: got.record,
    recordError: null,
  };
}

export async function computeRecipeProtocol(db: Kysely<DB>, householdId: string, recipeId: string, readHost: ReadHost): Promise<RecipeProtocolPayload> {
  const [recipe, box] = await Promise.all([
    db.selectFrom("recipe").selectAll().where("id", "=", recipeId).executeTakeFirst(),
    db.selectFrom("household_recipe").selectAll().where("household_id", "=", householdId).where("recipe_id", "=", recipeId).executeTakeFirst(),
  ]);
  if (!recipe || !box) return { recipeId, found: false, nodes: [], edges: [], warnings: [] };

  const [household, group, members, collections] = await Promise.all([
    db.selectFrom("household").selectAll().where("id", "=", householdId).executeTakeFirstOrThrow(),
    db.selectFrom("household_group").selectAll().where("household_id", "=", householdId).executeTakeFirst(),
    db.selectFrom("household_member").selectAll().where("household_id", "=", householdId).where("deleted_at", "is", null).where("tombstoned", "=", false).execute(),
    db
      .selectFrom("recipe_collection_entry as e")
      .innerJoin("recipe_collection as c", "c.id", "e.collection_id")
      .selectAll("c")
      .where("e.household_id", "=", householdId)
      .where("e.recipe_id", "=", recipeId)
      .orderBy("c.position")
      .limit(MAX_COLLECTIONS + 1)
      .execute(),
  ]);

  const warnings: string[] = [];
  const nodes: ProtocolNode[] = [];
  const edges: ProtocolEdge[] = [];
  const shownCollections = collections.slice(0, MAX_COLLECTIONS);
  if (collections.length > MAX_COLLECTIONS) warnings.push(`Only the first ${MAX_COLLECTIONS} collections holding this recipe are shown.`);

  const groupDid = group?.group_did ?? null;
  const spaceRef = groupDid ? householdSpaceRef(groupDid) : null;
  const inSpace = (collection: string, rkey: string) => ({ space: spaceRef ?? "", repo: groupDid ?? "", collection, rkey });

  // Every host read at once; each settles on its own.
  const noHost: Read = { record: null, error: null };
  const [about, memberships, space, saved, ...collectionReads] = await Promise.all([
    groupDid ? read(readHost, groupDid, "com.atproto.space.getRecord", { space: metaSpaceRef(groupDid), repo: groupDid, collection: ABOUT_NSID, rkey: "self" }) : noHost,
    groupDid ? read(readHost, groupDid, "com.atproto.space.listRecords", { space: membersSpaceRef(groupDid), repo: groupDid, collection: MEMBERSHIP_NSID, limit: "100" }) : noHost,
    groupDid && spaceRef ? read(readHost, groupDid, "com.atproto.space.getSpace", { space: spaceRef }) : noHost,
    groupDid && box.rkey ? read(readHost, groupDid, "com.atproto.space.getRecord", inSpace(SAVED_RECIPE_NSID, box.rkey)) : noHost,
    ...shownCollections.map((c) => (groupDid ? read(readHost, groupDid, "com.atproto.space.getRecord", inSpace(HOUSEHOLD_COLLECTION_NSID, c.id)) : noHost)),
  ]);

  // --- the group, its members, its household space --------------------------
  const noAccount = "This household has no household account; it lives in Postgres only.";
  const groupBase = {
    id: "group",
    kind: "group" as const,
    type: ABOUT_NSID,
    name: household.name,
    did: groupDid,
    where: group ? `Group host · ${group.host}` : "Postgres only",
    index: toJson({ household, household_group: group ?? null }),
  };
  nodes.push(
    groupDid
      ? {
          ...hostNode({ ...groupBase, address: `${metaSpaceRef(groupDid)}/${ABOUT_NSID}/self` }, about, false),
          ...(group?.state === "active" ? {} : { stateNote: `household_group.state is "${group?.state}".` }),
        }
      : { ...groupBase, address: null, state: "absent", stateNote: noAccount, record: null, recordError: null },
  );

  const membersBase = {
    id: "membership",
    kind: "membership" as const,
    type: MEMBERSHIP_NSID,
    name: `${members.length} member${members.length === 1 ? "" : "s"}`,
    did: groupDid,
    where: groupDid ? "Group host · members space" : "Postgres only",
    index: toJson(members),
  };
  nodes.push(
    groupDid
      ? hostNode({ ...membersBase, address: membersSpaceRef(groupDid) }, memberships, false)
      : { ...membersBase, address: null, state: "absent", stateNote: noAccount, record: null, recordError: null },
  );
  edges.push({ from: "group", to: "membership", label: "admits", missing: !groupDid });

  const spaceBase = {
    id: "space",
    kind: "space" as const,
    type: HOUSEHOLD_SPACE_NSID,
    name: "Household space",
    did: groupDid,
    where: groupDid ? "Group host" : "Postgres only",
    index: null,
  };
  nodes.push(
    groupDid
      ? hostNode({ ...spaceBase, address: spaceRef }, space, false)
      : { ...spaceBase, address: null, state: "absent", stateNote: noAccount, record: null, recordError: null },
  );
  edges.push({ from: "group", to: "space", label: "owns", missing: !groupDid });

  // --- the record that puts the recipe in the household ---------------------
  const savedBase = {
    id: "saved-recipe",
    kind: "saved-recipe" as const,
    type: SAVED_RECIPE_NSID,
    name: recipe.name,
    did: groupDid,
    where: groupDid ? "Group host · household space" : "Postgres only",
    address: spaceRef && box.rkey ? `${spaceRef}/${SAVED_RECIPE_NSID}/${box.rkey}` : null,
    index: toJson({ household_recipe: box }),
  };
  if (groupDid && box.rkey) {
    nodes.push(hostNode(savedBase, saved, box.publish_state !== "synced"));
  } else {
    nodes.push({
      ...savedBase,
      state: "absent",
      stateNote: groupDid ? `A draft: publish_state is "${box.publish_state}" and it has no record key.` : noAccount,
      record: null,
      recordError: null,
    });
  }
  edges.push({ from: "space", to: "saved-recipe", label: "holds", missing: nodes.at(-1)?.state === "absent" });

  // --- collections that list it ---------------------------------------------
  shownCollections.forEach((c, i) => {
    const id = `collection:${c.id}`;
    const base = {
      id,
      kind: "collection" as const,
      type: HOUSEHOLD_COLLECTION_NSID,
      name: c.name,
      did: groupDid,
      where: groupDid ? "Group host · household space" : "Postgres only",
      address: spaceRef ? `${spaceRef}/${HOUSEHOLD_COLLECTION_NSID}/${c.id}` : null,
      index: toJson({ recipe_collection: c }),
    };
    const got = collectionReads[i] ?? noHost;
    const draft = c.publish_state === "draft";
    nodes.push(
      groupDid && !draft
        ? hostNode(base, got, c.publish_state !== "synced")
        : { ...base, state: "absent", stateNote: groupDid ? "A draft collection: never written to the household space." : noAccount, record: null, recordError: null },
    );
    edges.push({ from: "space", to: id, label: "holds", missing: nodes.at(-1)?.state === "absent" });
    edges.push({ from: id, to: "saved-recipe", label: "lists", missing: false });
  });

  // --- the public recipe record ---------------------------------------------
  const indexed =
    recipe.did && recipe.rkey
      ? await db.selectFrom("atproto_collection_recipe").selectAll().where("did", "=", recipe.did).where("rkey", "=", recipe.rkey).executeTakeFirst()
      : undefined;
  const publicBase = {
    id: "public-recipe",
    kind: "public-recipe" as const,
    type: PUBLIC_RECIPE_NSID,
    name: recipe.name,
    did: recipe.did,
    index: toJson({ recipe, atproto_collection_recipe: indexed ? { ...indexed, record: undefined } : null }),
  };
  if (recipe.did && recipe.rkey) {
    const address = indexed?.uri ?? `at://${recipe.did}/${PUBLIC_RECIPE_NSID}/${recipe.rkey}`;
    nodes.push(
      indexed
        ? {
            ...publicBase,
            where: "Author's repo · public",
            address,
            state: indexed.deleted_at ? "error" : "present",
            stateNote: indexed.deleted_at ? "A sweep found it gone from its repo." : "As the sweep indexed it from the author's repo.",
            record: toJson(indexed.record),
            recordError: null,
          }
        : {
            ...publicBase,
            where: "Author's repo · public",
            address,
            state: "pending",
            stateNote: "Published, but the sweep has not indexed it yet.",
            record: null,
            recordError: null,
          },
    );
    edges.push({ from: "saved-recipe", to: "public-recipe", label: "source", missing: false });
  } else {
    nodes.push({
      ...publicBase,
      where: "Nowhere",
      address: null,
      state: "absent",
      stateNote: "Never published. The whole recipe is inside the savedRecipe record (or only in Postgres, for a draft).",
      record: null,
      recordError: null,
    });
    edges.push({ from: "saved-recipe", to: "public-recipe", label: "no public copy", missing: true });
  }

  return { recipeId, found: true, nodes, edges, warnings };
}

export const getRecipeProtocolPayload = createServerFn({ method: "GET" })
  .validator((data: unknown) => recipeIdInput.parse(data))
  .handler(async ({ data }): Promise<RecipeProtocolPayload> => {
    if (process.env.NODE_ENV === "production") {
      throw new Error("The recipe protocol panel is not available in production.");
    }

    const { getDb } = await import("#/lib/db");
    const { assertMember } = await import("./authz");
    const { activeContext } = await import("./recipe-context");
    const { callAsGroup } = await import("#/lib/atproto/group-host");

    const { did, householdId } = await activeContext();
    await assertMember(did, householdId);

    return computeRecipeProtocol(getDb(), householdId, data.recipeId, (groupDid, nsid, params) => callAsGroup(groupDid, nsid, { params }));
  });
