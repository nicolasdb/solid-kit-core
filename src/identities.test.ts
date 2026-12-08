import { describe, it, expect, beforeEach } from "vitest";
import { MAX_IDENTITIES, createIdentities } from "./identities";

const IDENTITIES_KEY = "test:identities";
const store = createIdentities(IDENTITIES_KEY);
const { list: listIdentities, remember: rememberIdentity, forget: forgetIdentity, forgetAll: forgetAllIdentities } = store;

const id = (n: number) => `https://pod${n}.example/profile/card#me`;

beforeEach(() => localStorage.clear());

describe("remembered identities", () => {
  it("lists the most recent first, and moves one that signs in again to the front", () => {
    rememberIdentity({ webId: id(1), issuer: "https://a.example/", name: "One" });
    rememberIdentity({ webId: id(2), issuer: "https://a.example/", name: "Two" });
    expect(listIdentities().map((i) => i.webId)).toEqual([id(2), id(1)]);
    rememberIdentity({ webId: id(1) });
    expect(listIdentities().map((i) => i.webId)).toEqual([id(1), id(2)]);
  });

  it("keeps what was known when a later call knows less", () => {
    rememberIdentity({ webId: id(1), issuer: "https://a.example/" });
    rememberIdentity({ webId: id(1), name: "One" });
    expect(listIdentities()).toEqual([{ webId: id(1), issuer: "https://a.example/", name: "One" }]);
  });

  it("keeps at most eight, dropping the oldest", () => {
    for (let n = 1; n <= MAX_IDENTITIES + 2; n++) rememberIdentity({ webId: id(n) });
    const list = listIdentities();
    expect(list).toHaveLength(MAX_IDENTITIES);
    expect(list[0].webId).toBe(id(MAX_IDENTITIES + 2));
    expect(list.some((i) => i.webId === id(1))).toBe(false);
  });

  it("forgets one, or all", () => {
    rememberIdentity({ webId: id(1) });
    rememberIdentity({ webId: id(2) });
    forgetIdentity(id(1));
    expect(listIdentities().map((i) => i.webId)).toEqual([id(2)]);
    forgetAllIdentities();
    expect(listIdentities()).toEqual([]);
    expect(localStorage.getItem(IDENTITIES_KEY)).toBeNull();
  });

  it("stores only the three fields, even when given or finding more", () => {
    rememberIdentity({ webId: id(1), issuer: "https://a.example/", name: "One", token: "secret", access_token: "x" } as never);
    expect(Object.keys(JSON.parse(localStorage.getItem(IDENTITIES_KEY)!)[0]).sort()).toEqual(["issuer", "name", "webId"]);
    localStorage.setItem(IDENTITIES_KEY, JSON.stringify([{ webId: id(2), issuer: "i", name: "Two", idToken: "secret" }, { nope: 1 }, "x"]));
    expect(listIdentities()).toEqual([{ webId: id(2), issuer: "i", name: "Two" }]);
    rememberIdentity({ webId: id(3) });
    expect(localStorage.getItem(IDENTITIES_KEY)).not.toMatch(/secret/);
  });

  it("keeps each app's list under its own key", () => {
    const other = createIdentities("other:identities");
    rememberIdentity({ webId: id(1) });
    expect(other.list()).toEqual([]);
    expect(() => createIdentities("")).toThrow(/one per app/);
  });

  it("survives unreadable storage", () => {
    localStorage.setItem(IDENTITIES_KEY, "{not json");
    expect(listIdentities()).toEqual([]);
  });
});
