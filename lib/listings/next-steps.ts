/**
 * lib/listings/next-steps.ts — what a creator still has to do, on every listing response.
 *
 * Until 9 Dec 2026 an agent learned what stood between a draft and `live` only by
 * calling publish and reading the 409. And the licence, which does not block (DECISIONS.md,
 * "The licence gate is a signal, not a gate"), was never raised at all, so agents
 * reasonably skipped it and drafts arrived with no LICENSE. `next_steps` puts both lists
 * on create, GET, PATCH and sync, each item carrying the exact call that clears it.
 *
 * `required` is FR-42's `blocking[]` and nothing else. If the two ever disagree, the
 * dashboard and the API promise different things. `recommended` never stops a publish.
 *
 * Pure: the service does the reads (releases, repo visibility) and passes them in.
 */

import type { ListingRow, ReleaseRow } from "@/lib/db/types";
import { appUrl } from "@/lib/env";

export type PublishBlocking = "no_release" | "scan_pending" | "scan_failed" | "licence_block" | "description_missing" | "public_repo";
export type Recommendation = "licence_unchecked" | "licence_missing" | "licence_unrecognised";

export type NextStep<C extends string> = { code: C; action: string };

export type NextSteps = {
  /** True when `POST /publish` would succeed now. False on a live or retired listing: there is nothing to publish. */
  ready_to_publish: boolean;
  required: NextStep<PublishBlocking>[];
  recommended: NextStep<Recommendation>[];
};

export type NextStepsInput = {
  listing: Pick<ListingRow, "id" | "source" | "description" | "trigger_hint" | "licence_verdict" | "published_at" | "retired_at">;
  releases: Pick<ReleaseRow, "scan">[];
  /** Rail A only: GitHub says the repo is public right now. */
  repoPublic: boolean;
};

/** FR-42. The order is the order a creator fixes them in. */
export function publishBlockersFrom({ listing, releases, repoPublic }: NextStepsInput): PublishBlocking[] {
  const blocking: PublishBlocking[] = [];
  // `scan_pending` and `scan_failed` are different instructions: `fail` is terminal (§12),
  // so the answer is a new version, not a wait.
  if (releases.length === 0) blocking.push("no_release");
  else if (!releases.some((r) => r.scan === "pass")) {
    blocking.push(releases.some((r) => r.scan === "fail") ? "scan_failed" : "scan_pending");
  }
  // The licence does not block (DECISIONS.md, 2026-09-02). It is in `recommended` below.
  // FR-51: both are required, and both are badged self_reported on the manifest.
  if (!listing.description || !listing.trigger_hint) blocking.push("description_missing");
  // FR-10: Rail B repos are private by construction; the service only asks GitHub for Rail A.
  if (repoPublic) blocking.push("public_repo");
  return blocking;
}

export function nextStepsFrom(input: NextStepsInput): NextSteps {
  const { listing } = input;
  const api = `${appUrl()}/api/listings/${listing.id}`;
  const hosted = listing.source === "hosted";
  const draft = !listing.published_at && !listing.retired_at;

  const required = draft ? publishBlockersFrom(input).map((code) => ({ code, action: requiredAction(code, api, hosted) })) : [];
  const recommended = listing.retired_at ? [] : licenceSteps(listing.licence_verdict, api, hosted);

  return { ready_to_publish: draft && required.length === 0, required, recommended };
}

function requiredAction(code: PublishBlocking, api: string, hosted: boolean): string {
  switch (code) {
    case "no_release":
      return hosted
        ? "Cut a version: push a vX.Y.Z tag (`git tag v1.0.0 && git push x402 v1.0.0`), or POST " + api + "/sync with { \"ref\": \"main\", \"version\": \"1.0.0\" }."
        : "Cut a version: push a vX.Y.Z tag to the repo, or POST " + api + "/sync with { \"ref\": \"main\", \"version\": \"1.0.0\" }.";
    case "scan_pending":
      return "The newest version is still being scanned. GET " + api + " again in a few seconds.";
    case "scan_failed":
      return "The scan refused the newest version and the verdict is final. Read latest_release/newest_release.scan_report, fix the findings, and push a new vX.Y.Z tag.";
    case "description_missing":
      return "PATCH " + api + " with both `description` (what it is) and `trigger_hint` (when an agent should reach for it).";
    case "public_repo":
      return "The repository is public. Make it private on GitHub, then publish again.";
    case "licence_block":
      // Retained in the enum for compatibility; publishBlockersFrom never returns it.
      return "Add a LICENSE file.";
  }
}

const WHY =
  "It does not block publishing, but buyers and their agents read the licence on the manifest before they pay, and agents that check licences may pass over code with no written grant.";

function licenceSteps(verdict: ListingRow["licence_verdict"], api: string, hosted: boolean): NextStep<Recommendation>[] {
  if (verdict === "pass") return [];
  const fix = hosted
    ? `POST ${api}/licence with { "spdx": "MIT" } (or Apache-2.0, BSD-3-Clause, MPL-2.0) commits a LICENSE to the repo; \`git pull x402 main\`, then push a new vX.Y.Z tag so the version buyers receive includes it.`
    : "Commit a LICENSE file (MIT, Apache-2.0, BSD-2/3-Clause, MPL-2.0, ISC…) to the repo and push a new vX.Y.Z tag.";

  if (verdict === "block") return [{ code: "licence_missing", action: `No LICENSE file was found, so buyers see "no licence — no rights granted". ${fix} ${WHY}` }];
  if (verdict === "manual") return [{ code: "licence_unrecognised", action: `A licence file exists but was not recognised as a standard SPDX licence, so buyers see "licence undetermined". Use an unmodified standard text. ${fix}` }];
  // null: no version cut yet, so nothing has been read.
  return [
    {
      code: "licence_unchecked",
      action: `Include a LICENSE file (MIT, Apache-2.0, BSD-3-Clause, MPL-2.0…) in the commit you tag; it is read when the version is cut.${hosted ? ` Or POST ${api}/licence with { "spdx": "MIT" } and \`git pull x402 main\` before you tag.` : ""} ${WHY}`,
    },
  ];
}
