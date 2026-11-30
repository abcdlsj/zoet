import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  clampSidebarWidth,
  handleSidebarKeyDown,
  isMobileHostPlatform,
  isSidebarToggleShortcut,
  nextSidebarIndex,
  resolveSidebarMode,
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_ITEM_ATTR,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
} from "./sidebar.ts";

const key = (overrides: Partial<Parameters<typeof isSidebarToggleShortcut>[0]>) => ({
  key: "\\",
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...overrides,
});

describe("sidebar helpers", () => {
  it("detects Cmd+\\ and Ctrl+\\ only", () => {
    assert.equal(isSidebarToggleShortcut(key({ metaKey: true })), true);
    assert.equal(isSidebarToggleShortcut(key({ ctrlKey: true })), true);
    assert.equal(isSidebarToggleShortcut(key({ key: "Unidentified", code: "Backslash", metaKey: true })), true);
    assert.equal(isSidebarToggleShortcut(key({})), false);
    assert.equal(isSidebarToggleShortcut(key({ metaKey: true, shiftKey: true })), false);
    assert.equal(isSidebarToggleShortcut(key({ metaKey: true, altKey: true })), false);
    assert.equal(isSidebarToggleShortcut(key({ key: "b", metaKey: true })), false);
  });

  it("resolves the sidebar mode from width, preference and overlay state", () => {
    assert.equal(resolveSidebarMode({ narrow: false, collapsed: false, overlayOpen: false }), "full");
    assert.equal(resolveSidebarMode({ narrow: false, collapsed: true, overlayOpen: true }), "rail");
    assert.equal(resolveSidebarMode({ narrow: true, collapsed: false, overlayOpen: false }), "rail");
    assert.equal(resolveSidebarMode({ narrow: true, collapsed: true, overlayOpen: true }), "overlay");
    assert.equal(
      resolveSidebarMode({ narrow: true, compact: true, collapsed: false, overlayOpen: false }),
      "hidden",
    );
    assert.equal(
      resolveSidebarMode({ narrow: true, compact: true, collapsed: true, overlayOpen: true }),
      "hidden",
    );
    assert.equal(
      resolveSidebarMode({ narrow: false, compact: true, collapsed: false, overlayOpen: false }),
      "hidden",
    );
  });

  it("detects mobile host platforms from pushed theme variables", () => {
    assert.equal(isMobileHostPlatform({ "--zoet-platform": "ios" }), true);
    assert.equal(isMobileHostPlatform({ "--zoet-platform": "android" }), true);
    assert.equal(isMobileHostPlatform({ "--zoet-platform": "macos" }), false);
    assert.equal(isMobileHostPlatform({ "--zoet-platform": "desktop" }), false);
    assert.equal(isMobileHostPlatform({}), false);
  });

  it("computes the next focus index and clamps at the ends", () => {
    assert.equal(nextSidebarIndex("ArrowDown", 0, 3), 1);
    assert.equal(nextSidebarIndex("ArrowDown", 2, 3), 2);
    assert.equal(nextSidebarIndex("ArrowUp", 0, 3), 0);
    assert.equal(nextSidebarIndex("ArrowUp", -1, 3), 2);
    assert.equal(nextSidebarIndex("ArrowDown", -1, 3), 0);
    assert.equal(nextSidebarIndex("Home", 2, 3), 0);
    assert.equal(nextSidebarIndex("End", 0, 3), 2);
    assert.equal(nextSidebarIndex("Enter", 0, 3), null);
    assert.equal(nextSidebarIndex("ArrowDown", 0, 0), null);
  });

  it("moves focus between marked items", () => {
    const focused: number[] = [];
    const items = [0, 1, 2].map((i) => ({
      focus: () => focused.push(i),
      scrollIntoView: () => {},
    }));
    let selector = "";
    const container = {
      querySelectorAll: (sel: string) => {
        selector = sel;
        return items;
      },
    };
    let prevented = 0;
    const ev = (k: string, target: unknown) => ({
      key: k,
      target,
      preventDefault: () => {
        prevented++;
      },
    });

    assert.equal(handleSidebarKeyDown(ev("ArrowDown", items[0]), container), true);
    assert.equal(selector, `[${SIDEBAR_ITEM_ATTR}]`);
    assert.deepEqual(focused, [1]);
    assert.equal(handleSidebarKeyDown(ev("ArrowUp", items[0]), container), true);
    assert.deepEqual(focused, [1], "no move past the first item");
    assert.equal(handleSidebarKeyDown(ev("a", items[0]), container), false);
    assert.equal(prevented, 2);
  });

  it("clamps and rounds persisted sidebar widths within bounds", () => {
    assert.equal(clampSidebarWidth(undefined), SIDEBAR_DEFAULT_WIDTH);
    assert.equal(clampSidebarWidth("wide"), SIDEBAR_DEFAULT_WIDTH);
    assert.equal(clampSidebarWidth(Number.NaN), SIDEBAR_DEFAULT_WIDTH);
    assert.equal(clampSidebarWidth(80), SIDEBAR_MIN_WIDTH);
    assert.equal(clampSidebarWidth(900), SIDEBAR_MAX_WIDTH);
    assert.equal(clampSidebarWidth(264.6), 265);
  });
});
