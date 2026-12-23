import { describe, expect, it } from "vitest";
import { installCryptoRandomUuidPolyfill } from "./crypto-random-uuid-polyfill";
import { createUuid, randomUuidV4 } from "./uuid";

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("installCryptoRandomUuidPolyfill", () => {
  it("adds randomUUID when the context is insecure (getRandomValues only)", () => {
    const insecure = { getRandomValues: (a: Uint8Array<ArrayBuffer>) => globalThis.crypto.getRandomValues(a) } as unknown as Crypto;
    const target = { crypto: insecure };
    expect(installCryptoRandomUuidPolyfill(target)).toBe(true);
    const a = target.crypto.randomUUID();
    const b = target.crypto.randomUUID();
    expect(a).toMatch(UUID_V4);
    expect(a).not.toBe(b);
  });

  it("keeps the native implementation when it exists", () => {
    const native = () => "00000000-0000-4000-8000-000000000000";
    const target = { crypto: { randomUUID: native } as unknown as Crypto };
    expect(installCryptoRandomUuidPolyfill(target)).toBe(false);
    expect(target.crypto.randomUUID).toBe(native);
  });

  it("does not recurse through createUuid once installed on the global crypto", () => {
    const original = Object.getOwnPropertyDescriptor(globalThis.crypto, "randomUUID");
    const proto = Object.getPrototypeOf(globalThis.crypto);
    const protoDesc = Object.getOwnPropertyDescriptor(proto, "randomUUID");
    try {
      // Simulate an insecure context: no randomUUID anywhere on the global crypto.
      if (original) delete (globalThis.crypto as { randomUUID?: unknown }).randomUUID;
      if (protoDesc) delete proto.randomUUID;
      expect(typeof globalThis.crypto.randomUUID).toBe("undefined");
      expect(installCryptoRandomUuidPolyfill()).toBe(true);
      expect(createUuid()).toMatch(UUID_V4);
      expect(globalThis.crypto.randomUUID()).toMatch(UUID_V4);
    } finally {
      delete (globalThis.crypto as { randomUUID?: unknown }).randomUUID;
      if (protoDesc) Object.defineProperty(proto, "randomUUID", protoDesc);
      if (original) Object.defineProperty(globalThis.crypto, "randomUUID", original);
    }
  });

  it("randomUuidV4 falls back to Math.random without getRandomValues", () => {
    expect(randomUuidV4(undefined)).toMatch(UUID_V4);
  });

  it("does nothing without a crypto object", () => {
    expect(installCryptoRandomUuidPolyfill({})).toBe(false);
  });
});
