import { expect, test } from "@playwright/test";

test.describe("Stratum Tabular Engine E2E", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("active-filename")).toHaveText("telemetry-events.csv");
    await expect(page.getByTestId("data-grid")).toBeVisible();
  });

  test("renders 25,000-row virtualized grid with status telemetry", async ({ page }) => {
    await expect(page.getByTestId("match-count")).toContainText("25,000 rows");
    await expect(page.getByTestId("status-bar")).toContainText("Local only");
    await expect(page.getByRole("columnheader", { name: /latency_ms/i })).toBeVisible();
  });

  test("filters rows using Text, Regex, and structured Query modes", async ({ page }) => {
    const input = page.getByTestId("filter-input");

    await input.fill("billing-worker");
    await expect(page.getByTestId("match-count")).toContainText("/ 25,000 rows");

    await page.getByRole("button", { name: "Regex", exact: true }).click();
    await input.fill("error|timeout");
    await expect(page.getByTestId("match-count")).toContainText("/ 25,000 rows");

    await page.getByRole("button", { name: "Query", exact: true }).click();
    await input.fill("latency_ms > 70 && status == error");
    await expect(page.getByTestId("match-count")).toContainText("/ 25,000 rows");

    await page.getByRole("button", { name: "Clear filter" }).click();
    await expect(page.getByTestId("match-count")).toHaveText("25,000 rows");
  });

  test("reports invalid regex syntax cleanly", async ({ page }) => {
    await page.getByRole("button", { name: "Regex", exact: true }).click();
    await page.getByTestId("filter-input").fill("[unclosed");
    await expect(page.getByRole("alert")).toContainText("Invalid regex");
  });

  test("opens column profiler drawer with numeric distribution", async ({ page }) => {
    await page.getByRole("columnheader", { name: /latency_ms/i }).click();
    const drawer = page.getByTestId("inspector-drawer");
    await expect(drawer).toBeVisible();
    await expect(drawer).toContainText("Column: latency_ms");
    await expect(drawer).toContainText("Numeric distribution");
    await expect(drawer).toContainText("Median");

    await page.getByRole("button", { name: "Close inspector" }).click();
    await expect(drawer).not.toBeVisible();
  });

  test("switches to JSONL dataset and inspects nested row JSON", async ({ page }) => {
    await page.getByRole("button", { name: "Datasets" }).click();
    await page.getByRole("menuitem", { name: /Audit logs \(JSONL\)/i }).click();
    await expect(page.getByTestId("active-filename")).toHaveText("audit-logs.jsonl");
    await expect(page.getByTestId("match-count")).toHaveText("10,000 rows");

    await page.getByRole("row").nth(1).click();
    const drawer = page.getByTestId("inspector-drawer");
    await expect(drawer).toBeVisible();
    await expect(drawer).toContainText("Row #1");
    await expect(drawer).toContainText('"tls": "1.3"');
  });

  test("exports filtered dataset as CSV and JSONL", async ({ page }) => {
    await page.getByRole("button", { name: "Export" }).click();
    const csvDownload = page.waitForEvent("download");
    await page.getByRole("menuitem", { name: "Export filtered CSV" }).click();
    expect((await csvDownload).suggestedFilename()).toBe("telemetry-events-filtered.csv");

    await page.getByRole("button", { name: "Export" }).click();
    const jsonlDownload = page.waitForEvent("download");
    await page.getByRole("menuitem", { name: "Export filtered JSONL" }).click();
    expect((await jsonlDownload).suggestedFilename()).toBe("telemetry-events-filtered.jsonl");
  });
});
