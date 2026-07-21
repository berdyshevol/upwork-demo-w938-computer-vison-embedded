import { test, expect, type Page } from "@playwright/test";

/**
 * Acceptance tests for the FadeGuard vision demo. The Playwright environment has
 * no real webcam, so every test (except AC5, which relies on that fact) enters
 * "Seeded Demo" mode explicitly via the always-available demo button. Demo mode
 * runs the exact same smoothing/hysteresis/status pipeline as live tracking,
 * fed by seeded landmarks instead of a live MediaPipe detection stream.
 */

async function enterDemoMode(page: Page) {
  await page.goto("/");
  const demoBtn = page.getByTestId("enter-demo-btn");
  await demoBtn.waitFor({ state: "visible", timeout: 10_000 });
  await demoBtn.click();
  await expect(page.getByTestId("mode-badge")).toHaveText("Seeded Demo");
}

async function readLineY(page: Page): Promise<number> {
  const raw = await page.getByTestId("hairline").getAttribute("data-line-y");
  return parseFloat(raw ?? "NaN");
}

async function dragClipperToViewportY(page: Page, targetViewportY: number) {
  const clipper = page.getByTestId("clipper");
  const box = await clipper.boundingBox();
  if (!box) throw new Error("clipper not visible");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, targetViewportY, { steps: 10 });
  await page.mouse.up();
}

test("AC1 - the hairline boundary is derived from head landmarks and recomputes over time (FR2, FR3, FR4)", async ({
  page,
}) => {
  await enterDemoMode(page);
  const hairline = page.getByTestId("hairline");
  await expect(hairline).toBeVisible();

  const y1 = await readLineY(page);
  expect(y1).toBeGreaterThan(0);
  expect(y1).toBeLessThan(480);

  await page.waitForTimeout(900);
  const y2 = await readLineY(page);

  // proves the boundary is recomputed from the landmark stream each cycle,
  // not a static hardcoded position
  expect(y2).not.toBeNaN();
  expect(y1).not.toBe(y2);
});

test("AC2 - dragging the clipper below/above the hairline flips ON/OFF and logs the serial byte (FR6, FR7, FR9)", async ({
  page,
}) => {
  await enterDemoMode(page);

  const stageBox = await page.getByTestId("stage").boundingBox();
  if (!stageBox) throw new Error("stage not visible");

  const lineY = await readLineY(page);
  await dragClipperToViewportY(page, stageBox.y + lineY + 100);
  await expect(page.getByTestId("status")).toHaveText("ON");
  await expect(page.getByTestId("serial-log-entry").first()).toContainText("0x01");

  const lineY2 = await readLineY(page);
  await dragClipperToViewportY(page, stageBox.y + Math.max(lineY2 - 100, 5));
  await expect(page.getByTestId("status")).toHaveText("OFF");
  await expect(page.getByTestId("serial-log-entry").first()).toContainText("0x00");
});

test("AC3 - simulating turning away forces status OFF and drops the shown confidence (FR8)", async ({
  page,
}) => {
  await enterDemoMode(page);

  const stageBox = await page.getByTestId("stage").boundingBox();
  if (!stageBox) throw new Error("stage not visible");

  const lineY = await readLineY(page);
  await dragClipperToViewportY(page, stageBox.y + lineY + 100);
  await expect(page.getByTestId("status")).toHaveText("ON");

  const confBefore = parseFloat(await page.getByTestId("confidence-value").innerText());
  expect(confBefore).toBeGreaterThan(50);

  await page.getByTestId("lookaway-toggle").click();
  await expect(page.getByTestId("status")).toHaveText("OFF", { timeout: 5000 });

  await page.waitForTimeout(500);
  const confAfter = parseFloat(await page.getByTestId("confidence-value").innerText());
  expect(confAfter).toBeLessThan(confBefore);
});

test("AC4 - the hairline stays smooth with no rapid flicker while holding still (FR5)", async ({
  page,
}) => {
  await enterDemoMode(page);
  const hairline = page.getByTestId("hairline");

  const samples: number[] = [];
  for (let i = 0; i < 8; i++) {
    samples.push(parseFloat((await hairline.getAttribute("data-line-y")) ?? "NaN"));
    await page.waitForTimeout(150);
  }

  const jumps = samples.slice(1).map((y, i) => Math.abs(y - samples[i]));
  const maxJump = Math.max(...jumps);
  expect(maxJump).toBeLessThan(10);
});

test("AC5 - denying/lacking a camera falls back to the seeded demo with a working overlay and status, no crash (FR10)", async ({
  page,
}) => {
  await page.goto("/");

  // no camera is available in the test environment, so the app must fall back
  // automatically without any manual interaction
  await expect(page.getByTestId("mode-badge")).toHaveText("Seeded Demo", { timeout: 10_000 });

  await expect(page.getByTestId("stage")).toBeVisible();
  await expect(page.getByTestId("hairline")).toBeVisible();
  await expect(page.getByTestId("clipper")).toBeVisible();
  await expect(page.getByTestId("status")).toBeVisible();
  await expect(page.getByTestId("confidence")).toBeVisible();
  await expect(page.getByTestId("serial-log")).toBeVisible();
  await expect(page.getByTestId("fatal-error")).toHaveCount(0);
});

test("EDGE - hysteresis holds the status steady when the clipper sits right at the boundary (FR5)", async ({
  page,
}) => {
  await enterDemoMode(page);
  const stageBox = await page.getByTestId("stage").boundingBox();
  if (!stageBox) throw new Error("stage not visible");

  let lineY = await readLineY(page);
  await dragClipperToViewportY(page, stageBox.y + lineY + 100);
  await expect(page.getByTestId("status")).toHaveText("ON");

  // nudge to within a couple px of the line - inside the hysteresis band, must not flip
  lineY = await readLineY(page);
  await dragClipperToViewportY(page, stageBox.y + lineY + 2);
  await expect(page.getByTestId("status")).toHaveText("ON");

  // now move clearly past the band on the other side - this must flip
  lineY = await readLineY(page);
  await dragClipperToViewportY(page, stageBox.y + lineY - 100);
  await expect(page.getByTestId("status")).toHaveText("OFF");
});

test("EDGE - the serial log records a byte only on an actual state change, not on every movement (FR9)", async ({
  page,
}) => {
  await enterDemoMode(page);
  const stageBox = await page.getByTestId("stage").boundingBox();
  if (!stageBox) throw new Error("stage not visible");

  const lineY = await readLineY(page);
  await dragClipperToViewportY(page, stageBox.y + lineY + 80);
  await expect(page.getByTestId("status")).toHaveText("ON");
  const countAfterFirst = await page.getByTestId("serial-log-entry").count();

  // still below the line - state does not change, log must not grow
  await dragClipperToViewportY(page, stageBox.y + lineY + 130);
  await expect(page.getByTestId("status")).toHaveText("ON");
  const countAfterWiggle = await page.getByTestId("serial-log-entry").count();
  expect(countAfterWiggle).toBe(countAfterFirst);

  await dragClipperToViewportY(page, stageBox.y + Math.max(lineY - 80, 5));
  await expect(page.getByTestId("status")).toHaveText("OFF");
  const countAfterFlip = await page.getByTestId("serial-log-entry").count();
  expect(countAfterFlip).toBe(countAfterFirst + 1);
});
