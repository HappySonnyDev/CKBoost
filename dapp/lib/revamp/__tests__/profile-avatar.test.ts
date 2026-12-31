import {ccc} from "@ckb-ccc/core";
import {createDisplayNameRecord, getLatestProfileAvatar, getLatestDisplayName} from "@/lib/profile/profile-data";
import {avatarUrl, avatarPresets, isProfileAvatar} from "@/lib/profile/avatar";

jest.mock("@ckb-ccc/connector-react", () => ({ccc: jest.requireActual("@ckb-ccc/core")}));

it("keeps a legacy name record byte-compatible and preserves a previously chosen avatar after a name-only edit", () => {
  const time = jest.spyOn(Date, "now").mockReturnValue(123);
  try {
    const old = createDisplayNameRecord("Yuqi");
    expect(ccc.bytesTo(ccc.bytesFrom(old),"utf8")).toEqual('{"kind":"display_name","version":1,"createdAt":123,"payload":{"value":"Yuqi"}}');
    expect(getLatestProfileAvatar([old])).toBeNull();
    const records = ["0x",old,createDisplayNameRecord("Yuqi","zuri"),createDisplayNameRecord("New name")];
    expect(getLatestProfileAvatar(records)).toBe("zuri");
    expect(getLatestDisplayName(records)).toBe("New name");
  } finally {time.mockRestore();}
});

it("resolves only the bundled portraits or the exact local digest endpoint", () => {
  for (const {id,file} of avatarPresets) expect(avatarUrl(id)).toBe("/assets/revamp/onboarding/" + file + ".svg");
  const digest = "f1".repeat(32);
  expect(avatarUrl("sha256:"+digest)).toBe("/revamp/qa/avatar/"+digest);
  for (const invalid of ["../","data:image/svg+xml,...","https://example.net", "sha256:"+digest+"1", "kai?x", "KAI"]) {
    expect(isProfileAvatar(invalid)).toBe(false);
    expect(() => createDisplayNameRecord("Member",invalid)).toThrow();
    expect(() => avatarUrl(invalid)).toThrow();
  }
});
