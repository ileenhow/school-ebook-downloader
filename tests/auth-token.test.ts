import { describe, expect, it } from "vitest";
import { readSmartEduCredential } from "../src/shared/auth-token";

describe("readSmartEduCredential", () => {
  it("reads the three fields required for MAC authentication", () => {
    const storage = createStorage({
      "ND_UC_AUTH-app&org&token": JSON.stringify({
        value: JSON.stringify({
          access_token: "session-token",
          mac_key: "session-mac-key",
          diff: "1250"
        })
      })
    });

    expect(readSmartEduCredential(storage)).toEqual({
      accessToken: "session-token",
      macKey: "session-mac-key",
      clockDiff: 1250
    });
  });

  it("does not mistake the SDK cache for the token entry", () => {
    const storage = createStorage({
      "ND_UC_AUTH-app&org&sdk_cache": JSON.stringify({
        value: JSON.stringify({
          access_token: "cache-token",
          mac_key: "cache-mac-key",
          diff: 0
        })
      })
    });

    expect(readSmartEduCredential(storage)).toBeUndefined();
  });

  it("ignores credentials whose storage wrapper has expired", () => {
    const storage = createStorage({
      "ND_UC_AUTH-app&org&token": JSON.stringify({
        value: JSON.stringify({
          access_token: "expired-token",
          mac_key: "expired-mac-key",
          diff: 0
        }),
        expire: Date.now() - 1
      })
    });

    expect(readSmartEduCredential(storage)).toBeUndefined();
  });

  it("preserves the platform expiration so background downloads can recheck it", () => {
    const expiresAt = Date.now() + 60_000;
    const credential = readSmartEduCredential(createStorage({
      "ND_UC_AUTH-app&org&token": JSON.stringify({
        value: JSON.stringify({ access_token: "token", mac_key: "key", diff: 0 }), expire: expiresAt
      })
    }));
    expect(credential?.expiresAt).toBe(expiresAt);
  });

  it("ignores malformed or incomplete credentials", () => {
    expect(
      readSmartEduCredential(createStorage({ "ND_UC_AUTH-app&org&token": "not-json" }))
    ).toBeUndefined();
    expect(
      readSmartEduCredential(
        createStorage({
          "ND_UC_AUTH-app&org&token": JSON.stringify({
            value: JSON.stringify({ access_token: "token-without-mac-key", diff: 0 })
          })
        })
      )
    ).toBeUndefined();
  });

  it("finds a valid website session after expired or malformed SDK entries", () => {
    const storage = createStorage({
      "ND_UC_AUTH-expired&org&token": JSON.stringify({
        value: JSON.stringify({ access_token: "expired", mac_key: "old-key", diff: 0 }), expire: Date.now() - 1
      }),
      "ND_UC_AUTH-broken&org&token": "not-json",
      "ND_UC_AUTH-current&org&token": JSON.stringify({
        value: JSON.stringify({ access_token: "current", mac_key: "current-key", diff: 0 })
      })
    });

    expect(readSmartEduCredential(storage)).toEqual({ accessToken: "current", macKey: "current-key", clockDiff: 0 });
  });
});

function createStorage(values: Record<string, string>): Storage {
  const storage = window.localStorage;
  storage.clear();
  Object.entries(values).forEach(([key, value]) => storage.setItem(key, value));
  return storage;
}
