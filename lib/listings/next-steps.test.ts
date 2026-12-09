import { describe, expect, it } from "vitest";
import { nextStepsFrom, publishBlockersFrom, type NextStepsInput } from "./next-steps";

const base: NextStepsInput["listing"] = {
  id: "00000000-0000-4000-8000-000000000001",
  source: "hosted",
  description: "A thing",
  trigger_hint: "When you need the thing",
  licence_verdict: "pass",
  published_at: null,
  retired_at: null,
};

function steps(listing: Partial<NextStepsInput["listing"]>, releases: NextStepsInput["releases"] = [{ scan: "pass" }], repoPublic = false) {
  return nextStepsFrom({ listing: { ...base, ...listing }, releases, repoPublic });
}

describe("next_steps", () => {
  it("a fresh draft needs a version and a description, and is told to include a LICENSE", () => {
    const s = steps({ description: null, trigger_hint: null, licence_verdict: null }, []);
    expect(s.ready_to_publish).toBe(false);
    expect(s.required.map((r) => r.code)).toEqual(["no_release", "description_missing"]);
    expect(s.required[0].action).toContain("git push x402 v1.0.0");
    expect(s.recommended.map((r) => r.code)).toEqual(["licence_unchecked"]);
    expect(s.recommended[0].action).toContain(`/api/listings/${base.id}/licence`);
  });

  it("a missing licence is recommended, never required: the draft is still ready to publish", () => {
    const s = steps({ licence_verdict: "block" });
    expect(s.ready_to_publish).toBe(true);
    expect(s.required).toEqual([]);
    expect(s.recommended.map((r) => r.code)).toEqual(["licence_missing"]);
  });

  it("an unrecognised licence is its own recommendation", () => {
    expect(steps({ licence_verdict: "manual" }).recommended.map((r) => r.code)).toEqual(["licence_unrecognised"]);
  });

  it("Rail A is told to commit the file itself, not to call the hosted-only licence route", () => {
    const s = steps({ source: "github", licence_verdict: "block" });
    expect(s.recommended[0].action).not.toContain("/licence");
    expect(s.recommended[0].action).toContain("Commit a LICENSE file");
  });

  it("a passing licence recommends nothing", () => {
    expect(steps({}).recommended).toEqual([]);
  });

  it("scan_failed and scan_pending are different instructions", () => {
    expect(publishBlockersFrom({ listing: base, releases: [{ scan: "fail" }], repoPublic: false })).toEqual(["scan_failed"]);
    expect(publishBlockersFrom({ listing: base, releases: [{ scan: "pending" }], repoPublic: false })).toEqual(["scan_pending"]);
  });

  it("a public Rail A repo blocks", () => {
    expect(steps({ source: "github" }, [{ scan: "pass" }], true).required.map((r) => r.code)).toEqual(["public_repo"]);
  });

  it("a live listing has nothing required but still carries the licence recommendation", () => {
    const s = steps({ published_at: "2026-12-09T00:00:00Z", licence_verdict: "block", description: null });
    expect(s.ready_to_publish).toBe(false);
    expect(s.required).toEqual([]);
    expect(s.recommended.map((r) => r.code)).toEqual(["licence_missing"]);
  });

  it("a retired listing has no next steps", () => {
    const s = steps({ retired_at: "2026-12-09T00:00:00Z", licence_verdict: "block" });
    expect(s).toEqual({ ready_to_publish: false, required: [], recommended: [] });
  });

  it("licence_block is never returned", () => {
    for (const licence_verdict of ["pass", "manual", "block", null] as const) {
      expect(publishBlockersFrom({ listing: { ...base, licence_verdict }, releases: [], repoPublic: false })).not.toContain("licence_block");
    }
  });
});
