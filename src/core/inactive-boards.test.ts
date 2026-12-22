import { describe, expect, it } from "vitest";
import { createTestCrm } from "@/test/harness";

const ACME_BOARD = "https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true";
const FIGMA_BOARD = "https://boards-api.greenhouse.io/v1/boards/figma/jobs?content=true";
const DOWN = { status: 503, body: "Service Unavailable" };

async function syncTimes(crm: { sync(): Promise<unknown> }, times: number) {
  for (let i = 0; i < times; i++) await crm.sync();
}

describe("failing boards", () => {
  it("marks a board inactive once it fails the configured number of times in a row, and stops fetching it", async () => {
    const { crm, http } = createTestCrm({ inactiveAfterFailures: 3 });
    await crm.seedCompanies([
      { name: "Acme", platform: "greenhouse", slug: "acme" },
      { name: "Figma", platform: "greenhouse", slug: "figma" },
    ]);
    http.respond(ACME_BOARD, DOWN).replay(FIGMA_BOARD, "greenhouse/figma.json");

    await syncTimes(crm, 3);
    http.requested.length = 0;
    await crm.sync();

    expect(http.requested).toEqual([FIGMA_BOARD]);
  });

  it("keeps fetching a board that has failed fewer times than the threshold", async () => {
    const { crm, http } = createTestCrm({ inactiveAfterFailures: 3 });
    await crm.seedCompanies([{ name: "Acme", platform: "greenhouse", slug: "acme" }]);
    http.respond(ACME_BOARD, DOWN);

    await syncTimes(crm, 2);
    http.requested.length = 0;
    await crm.sync();

    expect(http.requested).toEqual([ACME_BOARD]);
  });

  it("only counts consecutive failures: a successful fetch resets the count", async () => {
    const { crm, http } = createTestCrm({ inactiveAfterFailures: 3 });
    await crm.seedCompanies([{ name: "Acme", platform: "greenhouse", slug: "acme" }]);
    const ok = { status: 200, body: JSON.stringify({ jobs: [], meta: { total: 0 } }) };

    http.respond(ACME_BOARD, DOWN);
    await syncTimes(crm, 2);
    http.respond(ACME_BOARD, ok);
    await crm.sync();
    http.respond(ACME_BOARD, DOWN);
    await syncTimes(crm, 2);
    http.requested.length = 0;
    await crm.sync();

    expect(http.requested).toEqual([ACME_BOARD]);
  });

  it("reports the board as deactivated in the sync that crosses the threshold", async () => {
    const { crm, http } = createTestCrm({ inactiveAfterFailures: 2 });
    await crm.seedCompanies([{ name: "Acme", platform: "greenhouse", slug: "acme" }]);
    http.respond(ACME_BOARD, DOWN);

    const first = await crm.sync();
    const second = await crm.sync();

    expect(first.boards[0]).toMatchObject({ ok: false, deactivated: false });
    expect(second.boards[0]).toMatchObject({ ok: false, error: "HTTP 503", deactivated: true });
  });
});
