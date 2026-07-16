import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { getAuthenticatedApiClientMock } = vi.hoisted(() => ({
  getAuthenticatedApiClientMock: vi.fn(),
}));

vi.mock("../lib/auth", () => ({
  getAuthenticatedApiClient: getAuthenticatedApiClientMock,
}));

import { createProgram } from "../program";

const requestMock = vi.fn();
let consoleLogSpy: ReturnType<typeof vi.spyOn>;

const graphResponse = {
  servingEnabled: true,
  catalog: {
    connections: [{ id: "connection-1", key: "snowflake" }],
    entities: [
      {
        id: "11111111-1111-4111-8111-111111111111",
        key: "customers",
        name: "Customers",
        status: "active",
        activeProjectionRunId: "run-1",
        definition: { fields: [] },
      },
    ],
    metrics: [
      {
        id: "22222222-2222-4222-8222-222222222222",
        key: "customers",
        name: "Customers",
        definition: {
          version: 4,
          subjectEntityId: "11111111-1111-4111-8111-111111111111",
          expression: {},
          defaultBreakdowns: [
            {
              entityId: "11111111-1111-4111-8111-111111111111",
              fieldKey: "source",
            },
          ],
          unit: "count",
        },
      },
    ],
    links: [],
    projectionRuns: [],
  },
  findings: [],
};

describe("Company Graph commands", () => {
  beforeEach(() => {
    requestMock.mockReset();
    getAuthenticatedApiClientMock.mockResolvedValue({
      client: { request: requestMock },
    });
    consoleLogSpy = vi.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(() => {
    consoleLogSpy.mockRestore();
  });

  it("prints a concise graph summary", async () => {
    requestMock.mockResolvedValue(graphResponse);

    await createProgram().parseAsync([
      "node",
      "bounty",
      "company-graph",
      "show",
      "--json",
    ]);

    expect(requestMock).toHaveBeenCalledWith("/api/company-graph");
    expect(JSON.parse(consoleLogSpy.mock.calls[0][0])).toEqual({
      servingEnabled: true,
      connections: 1,
      entities: 1,
      metrics: 1,
      links: 0,
      activeProjections: 1,
      errors: 0,
      warnings: 0,
    });
  });

  it("lists concise Metric V4 definitions", async () => {
    requestMock.mockResolvedValue(graphResponse);

    await createProgram().parseAsync([
      "node",
      "bounty",
      "metrics",
      "list",
      "--json",
    ]);

    expect(JSON.parse(consoleLogSpy.mock.calls[0][0])).toEqual({
      metrics: [
        {
          id: "22222222-2222-4222-8222-222222222222",
          key: "customers",
          name: "Customers",
          description: null,
          subjectEntity: "customers",
          unit: "count",
          lowerIsBetter: null,
          breakdowns: 1,
        },
      ],
      count: 1,
    });
  });

  it("executes a metric by key with runtime options", async () => {
    requestMock
      .mockResolvedValueOnce(graphResponse)
      .mockResolvedValueOnce({
        value: { metricId: "metric-1", metricKey: "customers", total: 12 },
        computedAt: "2026-07-16T00:00:00.000Z",
      });

    await createProgram().parseAsync([
      "node",
      "bounty",
      "metrics",
      "execute",
      "customers",
      "--start-date",
      "2026-07-01",
      "--end-date",
      "2026-07-15",
      "--comparison",
      "--filter",
      "11111111-1111-4111-8111-111111111111:source:eq:Paid Search",
      "--breakdown",
      "11111111-1111-4111-8111-111111111111:source",
      "--json",
    ]);

    expect(requestMock).toHaveBeenNthCalledWith(
      2,
      "/api/company-graph/metric-values",
      {
        method: "POST",
        body: {
          metricId: "22222222-2222-4222-8222-222222222222",
          dateRange: { startDate: "2026-07-01", endDate: "2026-07-15" },
          includeComparison: true,
          filters: [
            {
              entityId: "11111111-1111-4111-8111-111111111111",
              fieldKey: "source",
              operator: "eq",
              value: "Paid Search",
            },
          ],
          breakdown: {
            entityId: "11111111-1111-4111-8111-111111111111",
            fieldKey: "source",
          },
        },
      }
    );
  });

  it("reads the current metric snapshot", async () => {
    requestMock.mockResolvedValue({
      values: [],
      scope: "all_time",
      computedAt: "2026-07-16T00:00:00.000Z",
    });

    await createProgram().parseAsync([
      "node",
      "bounty",
      "metrics",
      "values",
      "--json",
    ]);

    expect(requestMock).toHaveBeenCalledWith(
      "/api/company-graph/metric-values"
    );
  });
});
