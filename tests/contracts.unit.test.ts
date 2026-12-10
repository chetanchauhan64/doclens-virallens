import { describe, expect, it } from "vitest";
import { credentials, questionInput } from "@doclens/shared";

describe("request contracts", () => {
  it("normalizes email without changing the password", () => {
    expect(credentials.parse({ email: " User@Example.com ", password: " exact password " }))
      .toEqual({ email: "user@example.com", password: " exact password " });
  });

  it("rejects caller-supplied ownership and empty explicit selection", () => {
    expect(questionInput.safeParse({ question: "Q", corpusRevision: 1, ownerId: "foreign" }).success).toBe(false);
    expect(questionInput.safeParse({ question: "Q", corpusRevision: 1, documentIds: [] }).success).toBe(false);
  });
});
