import { beforeEach, expect, it } from "vitest";
import { readWebsiteSession } from "../src/shared/auth-token";

const key = "ND_UC_AUTH-app&org&token";
const value = JSON.stringify({ access_token: "session-token", mac_key: "session-mac-key", diff: "1250" });

beforeEach(() => localStorage.clear());

it("reads a valid MAC credential after stale or malformed entries", () => {
  const expire = Date.now() + 60_000;
  localStorage.setItem("ND_UC_AUTH-other&org&token", "not-json");
  localStorage.setItem(key, JSON.stringify({ value, expire }));
  expect(readWebsiteSession(localStorage)).toEqual({
    credential: { accessToken: "session-token", macKey: "session-mac-key", clockDiff: 1250, expiresAt: expire }
  });
});

it("ignores SDK data, expired and incomplete entries", () => {
  localStorage.setItem("ND_UC_AUTH-app&org&sdk_cache", JSON.stringify({ value }));
  localStorage.setItem(key, JSON.stringify({ value, expire: Date.now() - 1 }));
  localStorage.setItem("ND_UC_AUTH-other&org&token", JSON.stringify({
    value: JSON.stringify({ access_token: "missing-key", diff: 0 })
  }));
  expect(readWebsiteSession(localStorage)).toEqual({});
});
