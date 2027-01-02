import { describe, expect, it } from "vitest";
import { GroupForbiddenError, GroupHostError, GroupSessionLostError, LastAdminError, groupCallError, personHostError } from "./group-host-errors";
import { resolveGroupHostUrl, xrpcPath } from "./group-host-url";
import { asScopeError } from "./recipe-writes";

const body = (error: string, message = "why") => JSON.stringify({ error, message });

// The calls themselves need a live host and PDS; `scripts/e2e-households.mjs`
// covers them against the dev stack.

describe("groupCallError", () => {
  it.each([
    [401, "invalid_token", "why", GroupSessionLostError],
    [403, "Forbidden", "missing space.write", GroupForbiddenError],
    [403, "ScopeMissing", "why", GroupForbiddenError],
    [400, "LastConfigurer", "why", LastAdminError],
  ])("maps %i %s", (status, error, message, type) => {
    const mapped = groupCallError(status, body(error, message));
    expect(mapped).toBeInstanceOf(type);
    expect(mapped).toMatchObject({ status, error, message });
  });

  it("does not read a refused file type as a lost grant", () => {
    expect(groupCallError(403, body("Forbidden", "blob type not accepted")).constructor).toBe(GroupHostError);
  });

  it.each([
    [400, "JoinRequestNotFound"],
    [401, "use_dpop_nonce"],
    [403, "NotAuthorized"],
  ])("leaves %i %s generic", (status, error) => {
    expect(groupCallError(status, body(error)).constructor).toBe(GroupHostError);
  });

  it("survives a body that is not JSON", () => {
    expect(groupCallError(502, "<html>")).toMatchObject({ status: 502, error: "Unknown" });
    expect(groupCallError(500, "")).toMatchObject({ status: 500, error: "Unknown" });
  });
});

describe("personHostError", () => {
  it("does not read a person's refusal as a lost group session", () => {
    expect(personHostError(401, body("invalid_token")).constructor).toBe(GroupHostError);
    expect(personHostError(403, body("Forbidden")).constructor).toBe(GroupHostError);
  });

  it("recognises the last admin", () => {
    expect(personHostError(400, body("LastConfigurer"))).toBeInstanceOf(LastAdminError);
  });

  it("carries the PDS's missing-scope message through to AtprotoScopeError", () => {
    // Verbatim from @atproto/pds 0.7.0's getServiceAuth for a grant without the scope.
    const refusal = personHostError(403, body("ScopeMissingError", 'Missing required scope "rpc:org.atgrp.internal.createGroup?aud=did:web:localhost%3A2600"'));
    expect(asScopeError(refusal)?.missingScope).toBe("rpc:org.atgrp.internal.createGroup?aud=did:web:localhost%3A2600");
  });
});

describe("resolveGroupHostUrl", () => {
  it("uses the configured origin", () => {
    expect(resolveGroupHostUrl("https://groups.example/", false)).toBe("https://groups.example");
  });

  it("falls back to the dev stack only for a local app", () => {
    expect(resolveGroupHostUrl(undefined, true)).toBe("http://localhost:2600");
    expect(() => resolveGroupHostUrl(undefined, false)).toThrow("GROUP_HOST_URL");
    expect(() => resolveGroupHostUrl("", false)).toThrow("GROUP_HOST_URL");
  });
});

describe("xrpcPath", () => {
  it("escapes parameters", () => {
    expect(xrpcPath("a.b.c")).toBe("/xrpc/a.b.c");
    expect(xrpcPath("a.b.c", { aud: "did:web:localhost%3A2600" })).toBe("/xrpc/a.b.c?aud=did%3Aweb%3Alocalhost%253A2600");
  });
});
