import { describe, it, expect } from "vitest";
import { normalizePhone, parseLoginIdentifier } from "../lib/phone";

describe("normalizePhone", () => {
  it("strips formatting and the Indian country / trunk prefix", () => {
    expect(normalizePhone("9876543210")).toBe("9876543210");
    expect(normalizePhone("+91 98765 43210")).toBe("9876543210");
    expect(normalizePhone("919876543210")).toBe("9876543210");
    expect(normalizePhone("09876543210")).toBe("9876543210");
    expect(normalizePhone("(987) 654-3210")).toBe("9876543210");
  });

  it("keeps other international numbers as bare digits", () => {
    expect(normalizePhone("+1 415 555 2671")).toBe("14155552671");
  });

  it("rejects things that are not phone numbers", () => {
    expect(normalizePhone("")).toBeNull();
    expect(normalizePhone("12345")).toBeNull();
    expect(normalizePhone("98765abc10")).toBeNull();
    expect(normalizePhone("1234567890123456")).toBeNull();
  });
});

describe("parseLoginIdentifier", () => {
  it("recognises usernames case-insensitively", () => {
    expect(parseLoginIdentifier("  Ravi_Kumar.1 ")).toEqual({ kind: "username", value: "ravi_kumar.1" });
  });

  it("recognises mobile numbers", () => {
    expect(parseLoginIdentifier("+91 98765 43210")).toEqual({ kind: "phone", value: "9876543210" });
  });

  it("does not accept an email address", () => {
    expect(parseLoginIdentifier("admin@goldsilver.local")).toBeNull();
  });

  it("rejects too-short and malformed identifiers", () => {
    expect(parseLoginIdentifier("ab")).toBeNull();
    expect(parseLoginIdentifier("_admin")).toBeNull();
    expect(parseLoginIdentifier("")).toBeNull();
  });
});
