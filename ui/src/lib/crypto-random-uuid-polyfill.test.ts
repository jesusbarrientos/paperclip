import { describe, expect, it } from "vitest";
import { installCryptoRandomUuidPolyfill } from "./crypto-random-uuid-polyfill";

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

  it("does nothing without a crypto object", () => {
    expect(installCryptoRandomUuidPolyfill({})).toBe(false);
  });
});
