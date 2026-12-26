import { describe, expect, it } from "vitest";
import { createOptimisticHold } from "./optimisticHold";

type Snap = { paused: boolean; muted: boolean; position: number };

describe("optimistic hold", () => {
  it("keeps a clicked value while stale samples still report the old one", () => {
    const h = createOptimisticHold<Snap>(800);
    h.hold({ paused: true }, 0);
    expect(h.reconcile({ paused: false, position: 3 }, 100)).toEqual({ paused: true, position: 3 });
  });

  it("releases the hold once the player confirms the value", () => {
    const h = createOptimisticHold<Snap>(800);
    h.hold({ paused: true }, 0);
    expect(h.reconcile({ paused: true }, 150)).toEqual({ paused: true });
    // A later genuine change (e.g. resumed from a remote) is no longer overridden.
    expect(h.reconcile({ paused: false }, 200)).toEqual({ paused: false });
  });

  it("gives up after the hold expires so a rejected command cannot pin the UI", () => {
    const h = createOptimisticHold<Snap>(800);
    h.hold({ muted: true }, 0);
    expect(h.reconcile({ muted: false }, 900)).toEqual({ muted: false });
  });

  it("leaves events without held fields untouched", () => {
    const h = createOptimisticHold<Snap>(800);
    h.hold({ paused: true }, 0);
    const incoming = { position: 5 };
    expect(h.reconcile(incoming, 10)).toBe(incoming);
  });
});
