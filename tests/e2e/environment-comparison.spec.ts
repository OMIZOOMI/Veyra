import { randomUUID } from "node:crypto";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { environmentFixture } from "../fixtures/environment-comparison";

test("compares staging and production, traces evidence and verifies repair on Compare again", async ({
  page,
  baseURL,
}) => {
  const ids = [randomUUID(), randomUUID()];
  const directory = path.join(process.cwd(), "apps/web/.crossexam/reports");
  await mkdir(directory, { recursive: true });
  const files = ids.map((id) => path.join(directory, `${id}.json`));
  for (const [index, id] of ids.entries())
    await writeFile(
      path.join(directory, `${id}.json`),
      JSON.stringify(environmentFixture(id, index === 1)),
    );
  const external: string[] = [];
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => {
    if (!request.url().startsWith(`${baseURL}/`) && !request.url().startsWith("data:"))
      external.push(request.url());
  });
  let attempts = 0;
  await page.route("**/api/comparisons", async (route) => {
    expect(route.request().postDataJSON()).toEqual({
      stagingUrl: "https://staging.example.com/",
      productionUrl: "https://example.com/",
    });
    await route.fulfill({ status: 201, json: { id: ids[attempts++] } });
  });
  try {
    await page.goto("/");
    await page.getByRole("link", { name: "Compare staging and production" }).click();
    await expect(
      page.getByRole("heading", { name: "Compare staging and production" }),
    ).toBeVisible();
    await page.getByLabel("Staging URL").fill("http://localhost:3001/");
    await page.getByLabel("Production URL").fill("example.com");
    await page.getByRole("button", { name: "Compare websites" }).click();
    await expect(page.getByRole("status")).toContainText("Staging");
    expect(attempts).toBe(0);
    await page.getByLabel("Staging URL").fill("staging.example.com");
    await page.getByRole("button", { name: "Compare websites" }).click();
    await expect(page).toHaveURL(`/compare/${ids[0]}`);
    const regressions = page.getByRole("region", { name: "New problems on staging" });
    await expect(regressions.getByText("Missing page: /broken")).toBeVisible();
    const suggestions = page.getByRole("region", { name: "Worth checking differences" });
    await expect(suggestions.getByText("Check if intentional")).toBeVisible();
    await expect(page.getByRole("region", { name: "Coverage" })).toContainText("/broken");
    await regressions
      .getByRole("link", { name: /Staging · Check/ })
      .first()
      .click();
    await expect(page.getByRole("navigation", { name: "Investigation views" })).toBeVisible();
    await expect(page.getByText("Controlled test response: 404.", { exact: true })).toBeVisible();
    await page.getByRole("link", { name: "Back to comparison" }).click();
    await page.getByRole("button", { name: "Compare again" }).click();
    await expect(page).toHaveURL(`/compare/${ids[1]}?previous=${ids[0]}`);
    await expect(page.getByRole("region", { name: "Since your last comparison" })).toContainText(
      "1 earlier staging problem verified as resolved",
    );
    await expect(page.getByRole("region", { name: "New problems on staging" })).toContainText(
      "No new problems verified",
    );
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    expect(errors).toEqual([]);
    expect(external).toEqual([]);
    expect(attempts).toBe(2);
  } finally {
    await Promise.all(files.map((file) => unlink(file).catch(() => {})));
  }
});

test("comparison API rejects local destinations in either field on the default public gate", async ({
  request,
}) => {
  const origin = "http://127.0.0.1:3000";
  const targets = {
    stagingUrl: "https://staging.example.com/",
    productionUrl: "https://example.com/",
  };
  for (const field of ["stagingUrl", "productionUrl"]) {
    const response = await request.post("/api/comparisons", {
      headers: { origin },
      data: { ...targets, [field]: "http://127.0.0.1:4173/" },
    });
    expect(response.status()).toBe(400);
  }
});
