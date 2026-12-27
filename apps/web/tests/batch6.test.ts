import { describe, expect, it } from "vitest";
import { shouldCloseOnKey } from "../src/components/AuthModal";
import { resolveInitialMatchId } from "../src/utils/urlMatch";

describe("Batch 6 Web Helpers", () => {
  it("closes AuthModal on Escape key only", () => {
    expect(shouldCloseOnKey("Escape")).toBe(true);
    expect(shouldCloseOnKey("Enter")).toBe(false);
    expect(shouldCloseOnKey("Tab")).toBe(false);
  });

  it("parses ?matchId= query parameter cleanly with safe demo fallback", () => {
    expect(resolveInitialMatchId("?matchId=sandbox")).toBe("sandbox");
    expect(resolveInitialMatchId("?matchId=demo")).toBe("demo");
    expect(resolveInitialMatchId("?matchId=unknown")).toBe("demo");
    expect(resolveInitialMatchId("")).toBe("demo");
  });
});
