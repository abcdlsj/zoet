import { describe, expect, it } from "vitest";
import { describeFetchError } from "./feedClient.ts";

describe("describeFetchError", () => {
  it("strips the host proxy prefix", () => {
    expect(
      describeFetchError(new Error("plugin network proxy error: feeds.example.com took too long to respond")),
    ).toBe("feeds.example.com took too long to respond");
  });

  it("explains RPC timeouts in plain words", () => {
    expect(describeFetchError(new Error("Zoet host RPC timed out (http.fetch)"))).toBe(
      "The feed took too long to download",
    );
  });

  it("falls back to a generic message", () => {
    expect(describeFetchError("")).toBe("Network request failed");
  });
});
