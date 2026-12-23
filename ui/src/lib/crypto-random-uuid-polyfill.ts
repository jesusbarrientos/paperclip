import { randomUuidV4 } from "./uuid";

/**
 * `crypto.randomUUID` only exists in secure contexts (HTTPS, localhost, 127.0.0.1). On a plain-HTTP host such as
 * `http://staging.paperclip.local` it is undefined, and every caller that uses it directly throws — for example the
 * issue composer's Send silently did nothing. Install a spec-compatible fallback once at boot so all call sites
 * (and third-party code) keep working. `crypto.getRandomValues` is available in insecure contexts.
 * Returns true when the fallback was installed.
 */
export function installCryptoRandomUuidPolyfill(target: { crypto?: Crypto } = globalThis): boolean {
  const webCrypto = target.crypto;
  if (!webCrypto || typeof webCrypto.randomUUID === "function") return false;
  Object.defineProperty(webCrypto, "randomUUID", {
    // Never createUuid here: it delegates to crypto.randomUUID, so it would call itself forever.
    value: (() => randomUuidV4(webCrypto)) as Crypto["randomUUID"],
    configurable: true,
    writable: true,
  });
  return true;
}

installCryptoRandomUuidPolyfill();
