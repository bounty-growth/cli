import { Command } from "commander";

import { getAuthenticatedApiClient } from "../lib/auth";
import type {
  CompanyGraphMetric,
  CompanyGraphMetricExecuteResponse,
  CompanyGraphMetricFilter,
  CompanyGraphMetricValuesResponse,
  CompanyGraphResponse,
} from "../lib/api-contracts";
import {
  formatNumber,
  writeJson,
  writeKeyValues,
  writeOutput,
  writeTable,
} from "../lib/output";

type JsonOptions = { json?: boolean };
type FullOptions = JsonOptions & { full?: boolean };
type MetricExecuteOptions = JsonOptions & {
  startDate?: string;
  endDate?: string;
  comparison?: boolean;
  filter: string[];
  breakdown?: string;
};

const FILTER_OPERATORS = new Set<CompanyGraphMetricFilter["operator"]>([
  "eq",
  "neq",
  "in",
  "not_in",
  "gt",
  "gte",
  "lt",
  "lte",
  "is_null",
  "not_null",
]);

export function registerCompanyGraphCommands(program: Command) {
  const graph = program
    .command("company-graph")
    .description("Inspect the organization Company Graph");

  graph
    .command("show")
    .description("Show graph status and catalog counts")
    .option("--full", "Include the complete catalog")
    .option("--json", "Print JSON output")
    .action(async (options: FullOptions) => {
      const response = await fetchCompanyGraph();
      if (options.full) {
        writeOutput(response, options, () => writeJson(response));
        return;
      }
      const summary = summarizeGraph(response);
      writeOutput(summary, options, () => writeKeyValues(summary));
    });

  graph
    .command("entities")
    .description("List projected business entities")
    .option("--json", "Print JSON output")
    .action(async (options: JsonOptions) => {
      const response = await fetchCompanyGraph();
      const entities = response.catalog.entities.map((entity) => ({
        id: entity.id,
        key: entity.key,
        name: entity.name ?? entity.key,
        status: entity.status ?? null,
        grain: entity.grain ?? null,
        fields: entity.definition.fields.length,
        lastProjectedAt: entity.lastProjectedAt ?? null,
      }));
      writeOutput({ entities, count: entities.length }, options, () =>
        writeTable(entities, [
          { header: "Key", value: (entity) => entity.key },
          { header: "Name", value: (entity) => entity.name },
          { header: "Status", value: (entity) => entity.status },
          { header: "Fields", value: (entity) => entity.fields },
          { header: "Last projected", value: (entity) => entity.lastProjectedAt },
        ])
      );
    });

  registerMetricCommands(program);
}

function registerMetricCommands(program: Command) {
  const metrics = program
    .command("metrics")
    .description("Discover and execute Company Graph metrics");

  metrics
    .command("list")
    .description("List Metric V4 definitions")
    .option("--json", "Print JSON output")
    .action(async (options: JsonOptions) => {
      const response = await fetchCompanyGraph();
      const rows = response.catalog.metrics.map((metric) =>
        summarizeMetric(metric, response)
      );
      writeOutput({ metrics: rows, count: rows.length }, options, () =>
        writeTable(rows, [
          { header: "Key", value: (metric) => metric.key },
          { header: "Name", value: (metric) => metric.name },
          { header: "Entity", value: (metric) => metric.subjectEntity },
          { header: "Unit", value: (metric) => metric.unit },
          { header: "Breakdowns", value: (metric) => metric.breakdowns },
        ])
      );
    });

  metrics
    .command("show")
    .description("Show one metric by UUID, key, or exact name")
    .argument("<metric>", "Metric UUID, key, or exact name")
    .option("--json", "Print JSON output")
    .action(async (selector: string, options: JsonOptions) => {
      const response = await fetchCompanyGraph();
      const metric = resolveMetric(response, selector);
      const subject = response.catalog.entities.find(
        (entity) => entity.id === metric.definition.subjectEntityId
      );
      const links = response.catalog.links.filter(
        (link) => link.fromId === metric.id || link.toId === metric.id
      );
      const detail = { metric, subject: subject ?? null, links };
      writeOutput(detail, options, () => writeJson(detail));
    });

  metrics
    .command("values")
    .description("Show the current all-time metric snapshot")
    .option("--json", "Print JSON output")
    .action(async (options: JsonOptions) => {
      const { client } = await getAuthenticatedApiClient();
      const response = await client.request<CompanyGraphMetricValuesResponse>(
        "/api/company-graph/metric-values"
      );
      writeOutput(response, options, () =>
        writeTable(response.values, [
          { header: "Key", value: (value) => value.metricKey },
          { header: "Total", value: (value) => formatNumber(value.total) },
        ])
      );
    });

  metrics
    .command("execute")
    .description("Execute one Metric V4 definition")
    .argument("<metric>", "Metric UUID, key, or exact name")
    .option("--start-date <date>", "Start date (YYYY-MM-DD)")
    .option("--end-date <date>", "End date (YYYY-MM-DD)")
    .option("--comparison", "Include the equal-length previous period")
    .option(
      "--filter <filter>",
      "Repeatable entityId:fieldKey:operator[:JSON-value] filter",
      collect,
      []
    )
    .option(
      "--breakdown <breakdown>",
      "Registered entityId:fieldKey breakdown"
    )
    .option("--json", "Print JSON output")
    .action(async (selector: string, options: MetricExecuteOptions) => {
      const response = await fetchCompanyGraph();
      const metric = resolveMetric(response, selector);
      const dateRange = parseDateRange(options.startDate, options.endDate);
      const filters = options.filter.map(parseFilter);
      const breakdown = options.breakdown
        ? parseEntityField(options.breakdown, "breakdown")
        : undefined;
      const { client } = await getAuthenticatedApiClient();
      const result = await client.request<CompanyGraphMetricExecuteResponse>(
        "/api/company-graph/metric-values",
        {
          method: "POST",
          body: {
            metricId: metric.id,
            ...(dateRange ? { dateRange } : {}),
            ...(options.comparison ? { includeComparison: true } : {}),
            ...(filters.length > 0 ? { filters } : {}),
            ...(breakdown ? { breakdown } : {}),
          },
        }
      );
      writeOutput(result, options, () => {
        writeKeyValues({
          metric: result.value.metricKey,
          total: formatNumber(result.value.total),
          previousTotal:
            result.value.previousTotal === undefined
              ? null
              : formatNumber(result.value.previousTotal),
          periodChange:
            result.value.pop === undefined
              ? null
              : `${formatNumber(result.value.pop)}%`,
          computedAt: result.computedAt,
        });
        if (result.value.breakdown) {
          writeTable(result.value.breakdown.segments, [
            { header: "Segment", value: (segment) => segment.segmentValue },
            { header: "Total", value: (segment) => formatNumber(segment.total) },
          ]);
        }
      });
    });
}

async function fetchCompanyGraph() {
  const { client } = await getAuthenticatedApiClient();
  return client.request<CompanyGraphResponse>("/api/company-graph");
}

function summarizeGraph(response: CompanyGraphResponse) {
  return {
    servingEnabled: response.servingEnabled,
    connections: response.catalog.connections.length,
    entities: response.catalog.entities.length,
    metrics: response.catalog.metrics.length,
    links: response.catalog.links.length,
    activeProjections: response.catalog.entities.filter(
      (entity) => entity.activeProjectionRunId
    ).length,
    errors: response.findings.filter((finding) => finding.severity === "error")
      .length,
    warnings: response.findings.filter(
      (finding) => finding.severity === "warning"
    ).length,
  };
}

function summarizeMetric(
  metric: CompanyGraphMetric,
  response: CompanyGraphResponse
) {
  const subject = response.catalog.entities.find(
    (entity) => entity.id === metric.definition.subjectEntityId
  );
  return {
    id: metric.id,
    key: metric.key,
    name: metric.name ?? metric.key,
    description: metric.description ?? null,
    subjectEntity: subject?.key ?? metric.definition.subjectEntityId,
    unit: metric.definition.unit ?? null,
    lowerIsBetter: metric.definition.lowerIsBetter ?? null,
    breakdowns: metric.definition.defaultBreakdowns.length,
  };
}

function resolveMetric(response: CompanyGraphResponse, selector: string) {
  const normalized = selector.toLowerCase();
  const matches = response.catalog.metrics.filter(
    (metric) =>
      metric.id === selector ||
      metric.key.toLowerCase() === normalized ||
      metric.name?.toLowerCase() === normalized
  );
  if (matches.length === 0) {
    throw new Error(`Metric '${selector}' was not found.`);
  }
  if (matches.length > 1) {
    throw new Error(`Metric '${selector}' is ambiguous; use its UUID or key.`);
  }
  return matches[0]!;
}

function collect(value: string, previous: string[]) {
  return [...previous, value];
}

function parseDateRange(startDate?: string, endDate?: string) {
  if (!startDate && !endDate) {
    return undefined;
  }
  if (!startDate || !endDate) {
    throw new Error("--start-date and --end-date must be supplied together.");
  }
  return { startDate, endDate };
}

function parseEntityField(value: string, label: string) {
  const [entityId, fieldKey, ...extra] = value.split(":");
  if (!entityId || !fieldKey || extra.length > 0) {
    throw new Error(`Invalid ${label}; use entityId:fieldKey.`);
  }
  return { entityId, fieldKey };
}

function parseFilter(value: string): CompanyGraphMetricFilter {
  const [entityId, fieldKey, rawOperator, ...rawValue] = value.split(":");
  const operator = rawOperator as CompanyGraphMetricFilter["operator"];
  if (!entityId || !fieldKey || !FILTER_OPERATORS.has(operator)) {
    throw new Error(
      `Invalid filter '${value}'; use entityId:fieldKey:operator[:JSON-value].`
    );
  }
  const valueRequired = operator !== "is_null" && operator !== "not_null";
  if (valueRequired && rawValue.length === 0) {
    throw new Error(`Filter operator '${operator}' requires a value.`);
  }
  if (!valueRequired && rawValue.length > 0) {
    throw new Error(`Filter operator '${operator}' does not accept a value.`);
  }
  return {
    entityId,
    fieldKey,
    operator,
    ...(valueRequired ? { value: parseFilterValue(rawValue.join(":")) } : {}),
  };
}

function parseFilterValue(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}
