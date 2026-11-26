import { describe, expect, it } from "vitest";
import { describePermissions } from "./pluginPermissions";

const none = {
  network: [],
  allowSelfSignedTls: false,
  storage: false,
  player: false,
  overlay: false,
};

describe("describePermissions", () => {
  it("returns no chips for a plugin without capabilities", () => {
    expect(describePermissions(none)).toEqual([]);
  });

  it("collapses wildcard network access into a single chip", () => {
    expect(describePermissions({ ...none, network: ["*"], player: true })).toEqual([
      "Any network host",
      "Playback",
    ]);
  });

  it("lists explicit hosts and every granted capability in a stable order", () => {
    expect(
      describePermissions({
        network: ["a.example", "b.example"],
        allowSelfSignedTls: true,
        storage: true,
        player: true,
        overlay: true,
      }),
    ).toEqual([
      "Network: a.example, b.example",
      "Self-signed TLS",
      "Storage",
      "Playback",
      "Overlay",
    ]);
  });
});
