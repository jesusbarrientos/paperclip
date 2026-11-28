import { describe, expect, it } from "vitest";
import { safeSignInReturnPath } from "./return-path";

describe("safeSignInReturnPath", () => {
  it("keeps in-app paths with their query and hash", () => {
    expect(safeSignInReturnPath("/ORG/issues/1?tab=chat#c2")).toBe("/ORG/issues/1?tab=chat#c2");
  });

  it("rejects external, protocol-relative and malformed targets", () => {
    expect(safeSignInReturnPath("https://evil.example/x")).toBe("/");
    expect(safeSignInReturnPath("//evil.example/x")).toBe("/");
    expect(safeSignInReturnPath("/a\\b")).toBe("/");
    expect(safeSignInReturnPath("/a b")).toBe("/");
  });

  it("never returns to the login form", () => {
    expect(safeSignInReturnPath("/auth")).toBe("/");
    expect(safeSignInReturnPath("/auth/?next=/x")).toBe("/");
  });
});
