import { describe, expect, it } from "vitest";
import { HANDLE_MALFORMED, HANDLE_NOT_FOUND, SIGN_IN_UNAVAILABLE, SignInRefusal, signInFailureMessage } from "./sign-in-error";

describe("signInFailureMessage", () => {
  it("says the handle cannot be found when it does not resolve", () => {
    expect(signInFailureMessage(new Error("Invalid status code from resolveHandle method"))).toBe(HANDLE_NOT_FOUND);
    expect(signInFailureMessage(new Error("Failed to resolve identity: nobody.example"))).toBe(HANDLE_NOT_FOUND);
    expect(signInFailureMessage(new Error('Handle "nobody.example" does not resolve to a DID'))).toBe(HANDLE_NOT_FOUND);
  });

  it("reads the cause when the outer error is vague", () => {
    expect(signInFailureMessage(new Error("authorize failed", { cause: new Error("Invalid status code from resolveHandle method") }))).toBe(HANDLE_NOT_FOUND);
  });

  it("says a badly shaped handle does not look like one", () => {
    expect(signInFailureMessage(new Error('Invalid handle "not a handle" provided.'))).toBe(HANDLE_MALFORMED);
  });

  it("shows Buttery's own refusals as written", () => {
    expect(signInFailureMessage(new SignInRefusal("That handle belongs to a household. Sign in with your own."))).toBe(
      "That handle belongs to a household. Sign in with your own.",
    );
  });

  it("never shows a message it does not know", () => {
    expect(signInFailureMessage(new Error("ECONNREFUSED 127.0.0.1:2583"))).toBe(SIGN_IN_UNAVAILABLE);
    expect(signInFailureMessage("boom")).toBe(SIGN_IN_UNAVAILABLE);
  });
});
