import type { LibraryCollectionType, LibraryQuery, PersonInfo } from "../api/types.ts";

export type Route =
  | { kind: "home" }
  | { kind: "library"; libraryId: string; title: string; collectionType: LibraryCollectionType }
  | { kind: "favorites" }
  | { kind: "person"; person: PersonInfo }
  | { kind: "detail"; itemId: string; titleHint?: string };

export interface HistoryEntry {
  route: Route;
  scrollTop: number;
  castOffset?: number;
  overviewExpanded?: boolean;
  worksQuery?: Pick<LibraryQuery, "searchTerm" | "genre" | "minCommunityRating" | "sortBy" | "sortOrder" | "filter" | "limit">;
}

export class NavigationStack {
  private entries: HistoryEntry[] = [{ route: { kind: "home" }, scrollTop: 0 }];

  current(): HistoryEntry {
    return this.entries[this.entries.length - 1];
  }

  canGoBack(): boolean {
    return this.entries.length > 1;
  }

  depth(): number {
    return this.entries.length;
  }

  /** The entry below the top one, i.e. where Back goes. */
  previous(): HistoryEntry | null {
    return this.entries.length > 1 ? this.entries[this.entries.length - 2] : null;
  }

  /**
   * Details and filmographies keep the originating sidebar section highlighted.
   */
  section(): Route {
    for (let i = this.entries.length - 1; i >= 0; i--) {
      const route = this.entries[i].route;
      if (route.kind !== "detail" && route.kind !== "person") return route;
    }
    return { kind: "home" };
  }

  setCurrentScrollTop(scrollTop: number): void {
    this.entries[this.entries.length - 1].scrollTop = Math.max(0, scrollTop);
  }

  push(route: Route, currentScrollTop = 0): Route {
    this.setCurrentScrollTop(currentScrollTop);
    const cur = this.current().route;
    if (routesEqual(cur, route)) return cur;
    this.entries = [...this.entries, { route, scrollTop: 0 }];
    return route;
  }

  replaceTop(route: Route): Route {
    this.entries = [...this.entries.slice(0, -1), { route, scrollTop: 0 }];
    return route;
  }

  reset(route: Route = { kind: "home" }): Route {
    this.entries = [{ route, scrollTop: 0 }];
    return route;
  }

  back(): HistoryEntry {
    if (this.entries.length <= 1) return this.entries[0];
    this.entries = this.entries.slice(0, -1);
    return this.current();
  }
}

export function routesEqual(a: Route, b: Route): boolean {
  if (a.kind !== b.kind) return false;
  switch (a.kind) {
    case "home":
    case "favorites":
      return true;
    case "library":
      return b.kind === "library" && a.libraryId === b.libraryId;
    case "person":
      return b.kind === "person" && (a.person.id
        ? a.person.id === b.person.id
        : !b.person.id && a.person.name === b.person.name);
    case "detail":
      return b.kind === "detail" && a.itemId === b.itemId;
  }
}
