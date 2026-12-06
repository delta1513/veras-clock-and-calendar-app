import { expect, test, type Page } from "@playwright/test";

/*
 * The app always starts in Sydney time. The device is pinned to London, to
 * prove that the device zone is ignored. Sydney is far from Vancouver, so the
 * 🇨🇦 button always changes the date as well as the time. The clock is faked
 * and paused.
 */
const DEVICE = "Europe/London";
const LOCAL = "Australia/Sydney";
const VANCOUVER = "America/Vancouver";
// 2026-10-15 10:00 in Sydney (AEDT, UTC+11) = 2026-10-14 16:00 in Vancouver.
const MORNING = new Date("2026-10-14T23:00:00Z");
// 2026-10-15 20:00 in Sydney.
const EVENING = new Date("2026-10-15T09:00:00Z");

test.use({ timezoneId: DEVICE });

// Vera cannot read a dialog, so any dialog fails the test.
let dialogs: string[] = [];
test.beforeEach(async ({ page }) => {
  dialogs = [];
  page.on("dialog", async (dialog) => {
    dialogs.push(`${dialog.type()}: ${dialog.message()}`);
    await dialog.dismiss();
  });
});
test.afterEach(() => {
  expect(dialogs, "no browser dialogs").toEqual([]);
});

async function open(page: Page, at: Date = MORNING) {
  await page.clock.install({ time: new Date(at.getTime() - 5_000) });
  await page.goto("/");
  await page.clock.pauseAt(at);
  await expect(page.getByTestId("app")).toBeVisible();
}

const app = (page: Page) => page.getByTestId("app");

/** Wall time "YYYY-MM-DDTHH:mm" of an instant in a zone, computed with Intl. */
function wallIn(instant: Date, zone: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    })
      .formatToParts(instant)
      .map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

/** Tap the clock face at a clock position (1–12). */
async function tapFace(page: Page, position: number) {
  const box = (await page.getByTestId("clock-face").boundingBox())!;
  const a = (position / 12) * Math.PI * 2;
  const r = box.width * 0.3;
  await page.mouse.click(
    box.x + box.width / 2 + Math.sin(a) * r,
    box.y + box.height / 2 - Math.cos(a) * r,
  );
}

test("opens live on the current date and time", async ({ page }) => {
  await open(page);
  await expect(app(page)).toHaveAttribute("data-time", "2026-10-15T10:00");
  await expect(app(page)).toHaveAttribute("data-zone", LOCAL);
  await expect(app(page)).toHaveAttribute("data-live", "true");

  const today = page.getByTestId("day-2026-10-15");
  await expect(today).toHaveAttribute("data-today", "true");
  await expect(today).toHaveAttribute("data-selected", "true");
  await expect(page.getByTestId("month-label")).toHaveText("October 2026");

  await expect(page.getByTestId("live-badge")).toBeVisible();
  await expect(page.getByTestId("frozen-badge")).toHaveCount(0);
  await expect(page.getByTestId("second-hand")).toHaveCount(1);

  await page.clock.fastForward("05:00");
  await expect(app(page)).toHaveAttribute("data-time", "2026-10-15T10:05");
});

test("tapping a day selects it and freezes the time", async ({ page }) => {
  await open(page);
  await page.getByTestId("day-2026-10-20").click();

  await expect(app(page)).toHaveAttribute("data-time", "2026-10-20T10:00");
  await expect(page.getByTestId("day-2026-10-20")).toHaveAttribute("data-selected", "true");
  await expect(page.getByTestId("day-2026-10-15")).toHaveAttribute("data-today", "true");
  await expect(page.getByTestId("frozen-badge")).toBeVisible();
  await expect(page.getByTestId("second-hand")).toHaveCount(0);

  await page.clock.fastForward("10:00");
  await expect(app(page)).toHaveAttribute("data-time", "2026-10-20T10:00");
});

test("month arrows change month and freeze", async ({ page }) => {
  await open(page);
  await page.getByTestId("month-next").click();
  await expect(page.getByTestId("month-label")).toHaveText("November 2026");
  await expect(app(page)).toHaveAttribute("data-time", "2026-11-15T10:00");
  await expect(page.getByTestId("frozen-badge")).toBeVisible();

  await page.getByTestId("month-prev").click();
  await page.getByTestId("month-prev").click();
  await expect(page.getByTestId("month-label")).toHaveText("September 2026");
  await expect(app(page)).toHaveAttribute("data-time", "2026-09-15T10:00");
});

test("clock: tap hour, then minute", async ({ page }) => {
  await open(page);
  await expect(page.getByTestId("hand-hour")).toHaveAttribute("aria-pressed", "true");

  await tapFace(page, 3);
  await expect(app(page)).toHaveAttribute("data-time", "2026-10-15T03:00");
  await expect(app(page)).toHaveAttribute("data-active-hand", "minute");
  await expect(page.getByTestId("hand-minute")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("frozen-badge")).toBeVisible();

  await tapFace(page, 6);
  await expect(app(page)).toHaveAttribute("data-time", "2026-10-15T03:30");
  await expect(app(page)).toHaveAttribute("data-active-hand", "hour");

  // Minute snaps to 5 and never rolls the hour over.
  await page.getByTestId("hand-minute").click();
  await tapFace(page, 11.9);
  await expect(app(page)).toHaveAttribute("data-time", "2026-10-15T03:00");
});

test("clock: the hour keeps PM", async ({ page }) => {
  await open(page, EVENING);
  await tapFace(page, 9);
  await expect(app(page)).toHaveAttribute("data-time", "2026-10-15T21:00");
});

test("clock: dragging a hand works too", async ({ page }) => {
  await open(page);
  await page.getByTestId("hand-minute").click();
  const box = (await page.getByTestId("clock-face").boundingBox())!;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const r = box.width * 0.3;
  await page.mouse.move(cx, cy - r);
  await page.mouse.down();
  await page.mouse.move(cx + r, cy, { steps: 5 });
  await page.mouse.move(cx, cy + r, { steps: 5 });
  await page.mouse.move(cx - r, cy, { steps: 5 });
  await page.mouse.up();
  await expect(app(page)).toHaveAttribute("data-time", "2026-10-15T10:45");
  await expect(app(page)).toHaveAttribute("data-active-hand", "hour");
});

test("AM/PM flips 12 hours on the same date", async ({ page }) => {
  await open(page);
  await expect(page.getByTestId("ampm-am")).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("ampm-pm").click();
  await expect(app(page)).toHaveAttribute("data-time", "2026-10-15T22:00");
  await expect(page.getByTestId("ampm-pm")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("frozen-badge")).toBeVisible();
  await page.getByTestId("ampm-am").click();
  await expect(app(page)).toHaveAttribute("data-time", "2026-10-15T10:00");
});

test("🇨🇦 shows the same moment in Vancouver, 🇦🇺 brings it back", async ({ page }) => {
  await open(page);
  const canada = page.getByTestId("btn-canada");
  const sydney = page.getByTestId("btn-sydney");
  await expect(canada).toHaveText("🇨🇦");
  await expect(canada).toHaveAttribute("aria-pressed", "false");
  await expect(sydney).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("canada-badge")).toHaveCount(0);

  await canada.click();
  const expected = wallIn(MORNING, VANCOUVER);
  expect(expected).toBe("2026-10-14T16:00");
  await expect(app(page)).toHaveAttribute("data-time", expected);
  await expect(app(page)).toHaveAttribute("data-zone", VANCOUVER);
  await expect(page.getByTestId("canada-badge")).toBeVisible();
  await expect(canada).toHaveAttribute("aria-pressed", "true");
  await expect(sydney).toHaveAttribute("aria-pressed", "false");
  // Tapping the side that is already pressed changes nothing.
  await canada.click();
  await expect(app(page)).toHaveAttribute("data-zone", VANCOUVER);
  await expect(page.getByTestId("day-2026-10-14")).toHaveAttribute("data-selected", "true");
  await expect(page.getByTestId("ampm-pm")).toHaveAttribute("aria-pressed", "true");
  await expect(app(page)).toHaveAttribute("data-phase", "golden");
  await expect(page.getByTestId("frozen-badge")).toBeVisible();

  await sydney.click();
  await expect(app(page)).toHaveAttribute("data-time", "2026-10-15T10:00");
  await expect(app(page)).toHaveAttribute("data-zone", LOCAL);
  await expect(page.getByTestId("canada-badge")).toHaveCount(0);
  await expect(sydney).toHaveAttribute("aria-pressed", "true");
});

test("edits in Vancouver are Vancouver wall time", async ({ page }) => {
  await open(page);
  await page.getByTestId("btn-canada").click();
  // 9:00 PM on 14 October in Vancouver …
  await tapFace(page, 9);
  await tapFace(page, 12);
  await expect(app(page)).toHaveAttribute("data-time", "2026-10-14T21:00");
  // … is 3:00 PM on 15 October in Sydney.
  await page.getByTestId("btn-sydney").click();
  const expected = wallIn(new Date("2026-10-15T04:00:00Z"), LOCAL);
  expect(expected).toBe("2026-10-15T15:00");
  await expect(app(page)).toHaveAttribute("data-time", expected);
});

test("background follows the time of day", async ({ page }) => {
  await open(page, EVENING);
  await expect(app(page)).toHaveAttribute("data-phase", "dusk");
  await page.getByTestId("ampm-am").click(); // 8 AM
  await expect(app(page)).toHaveAttribute("data-phase", "morning");
  await tapFace(page, 2); // 2 AM
  await expect(app(page)).toHaveAttribute("data-phase", "night");
  await page.getByTestId("ampm-pm").click(); // 2 PM
  await expect(app(page)).toHaveAttribute("data-phase", "midday");
});

test("10am is morning", async ({ page }) => {
  await open(page);
  await expect(app(page)).toHaveAttribute("data-phase", "morning");
});

test("🔄 returns to live Sydney time", async ({ page }) => {
  await open(page);
  await page.getByTestId("day-2026-10-03").click();
  await page.getByTestId("ampm-pm").click();
  await page.getByTestId("btn-canada").click();
  await expect(page.getByTestId("canada-badge")).toBeVisible();

  await page.clock.fastForward("30:00");
  await page.getByTestId("btn-reset").click();

  await expect(app(page)).toHaveAttribute("data-live", "true");
  await expect(app(page)).toHaveAttribute("data-zone", LOCAL);
  await expect(app(page)).toHaveAttribute("data-time", "2026-10-15T10:30");
  await expect(app(page)).toHaveAttribute("data-active-hand", "hour");
  await expect(page.getByTestId("live-badge")).toBeVisible();
  await expect(page.getByTestId("canada-badge")).toHaveCount(0);
  await expect(page.getByTestId("btn-sydney")).toHaveAttribute("aria-pressed", "true");

  await page.clock.fastForward("01:00");
  await expect(app(page)).toHaveAttribute("data-time", "2026-10-15T10:31");
});

test("big buttons, no sideways scroll, nothing hidden under the bar", async ({ page }) => {
  await open(page);
  for (const button of await page.getByRole("button").all()) {
    const box = (await button.boundingBox())!;
    const id = await button.getAttribute("data-testid");
    expect(box.width, `${id} width`).toBeGreaterThanOrEqual(44);
    expect(box.height, `${id} height`).toBeGreaterThanOrEqual(44);
  }
  for (const id of ["btn-canada", "btn-reset"]) {
    const box = (await page.getByTestId(id).boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(56);
  }

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);

  // Scrolled to the bottom, the AM/PM switch sits fully above the action bar.
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  const pm = (await page.getByTestId("ampm-pm").boundingBox())!;
  const bar = (await page.getByTestId("btn-canada").boundingBox())!;
  expect(pm.y + pm.height).toBeLessThan(bar.y - 8);
});

test("iPad landscape: the bar covers neither the calendar nor the clock", async ({ page }) => {
  // Vera photographs her iPad screen, so everything must be in view at once.
  await page.setViewportSize({ width: 1080, height: 810 });
  await open(page);
  const bar = (await page.getByTestId("action-bar").boundingBox())!;
  for (const id of ["calendar", "clock-face", "ampm-pm"]) {
    const box = (await page.getByTestId(id).boundingBox())!;
    expect(box.y + box.height, id).toBeLessThan(bar.y);
  }
});

test.describe("day bar", () => {
  const nowY = async (page: Page) => {
    const b = (await page.getByTestId("day-bar-now").boundingBox())!;
    return b.y + b.height / 2;
  };
  const markY = async (page: Page, hour: number) => {
    const b = (await page.getByTestId(`day-mark-${hour}`).boundingBox())!;
    return b.y + b.height / 2;
  };

  test("sits on the right with 12 AM, ☕ 9 AM, 🥪 12 PM and 😴 9 PM in order", async ({ page }) => {
    await open(page);
    const bar = (await page.getByTestId("day-bar").boundingBox())!;
    const clock = (await page.getByTestId("clock-face").boundingBox())!;
    const calendar = (await page.getByTestId("calendar").boundingBox())!;
    expect(bar.x).toBeGreaterThanOrEqual(clock.x + clock.width);
    expect(bar.x).toBeGreaterThanOrEqual(calendar.x + calendar.width);

    const marks = [
      [0, "", "12 AM"],
      [9, "☕", "9 AM"],
      [12, "🥪", "12 PM"],
      [21, "😴", "9 PM"],
    ] as const;
    let last = -Infinity;
    for (const [hour, emoji, label] of marks) {
      const mark = page.getByTestId(`day-mark-${hour}`);
      if (emoji) await expect(mark).toContainText(emoji);
      else await expect(mark).toHaveText(label);
      await expect(mark).toContainText(label);
      const y = await markY(page, hour);
      expect(y).toBeGreaterThan(last);
      last = y;
    }
    // A notch for every hour between the two midnights.
    await expect(page.getByTestId("day-notch")).toHaveCount(23);
  });

  test("the yellow line never hides an emoji", async ({ page }) => {
    await open(page);
    // Set exactly 9 AM, 12 PM and 9 PM: the mark must still be on top.
    for (const [position, pm, mark] of [
      [9, false, 9],
      [12, true, 12],
      [9, true, 21],
    ] as const) {
      await page.getByTestId(pm ? "ampm-pm" : "ampm-am").click();
      await page.getByTestId("hand-hour").click();
      await tapFace(page, position);
      const bar = page.getByTestId("day-bar");
      await expect(bar).toHaveAttribute("data-progress", (mark / 24).toFixed(3));
      // Let the line slide into place, then look at what is on top.
      await page.waitForTimeout(800);
      const b = (await page.getByTestId(`day-mark-${mark}`).locator("span").first().boundingBox())!;
      const onTop = await page.evaluate(
        ([x, y]) =>
          document
            .elementFromPoint(x, y)
            ?.closest("[data-testid^='day-mark-']")
            ?.getAttribute("data-testid"),
        [b.x + b.width / 2, b.y + b.height / 2],
      );
      expect(onTop).toBe(`day-mark-${mark}`);
    }
  });

  test("shows how far through the day the shown time is", async ({ page }) => {
    await open(page); // 10:00 → between ☕ and 🥪, with the sun
    const bar = page.getByTestId("day-bar");
    await expect(bar).toHaveAttribute("data-progress", (10 / 24).toFixed(3));
    const y = await nowY(page);
    expect(y).toBeGreaterThan(await markY(page, 9));
    expect(y).toBeLessThan(await markY(page, 12));

    // PM moves it past 😴 9 PM.
    await page.getByTestId("ampm-pm").click();
    await expect(bar).toHaveAttribute("data-progress", (22 / 24).toFixed(3));
    // The sun slides to its new place, so wait for it to arrive.
    const sleep = await markY(page, 21);
    await expect.poll(() => nowY(page)).toBeGreaterThan(sleep);
  });

  test("follows Vancouver time", async ({ page }) => {
    await open(page); // Sydney 10:00 = Vancouver 16:00
    await page.getByTestId("btn-canada").click();
    await expect(page.getByTestId("day-bar")).toHaveAttribute("data-progress", (16 / 24).toFixed(3));
  });
});

test("digital time above the clock follows the shown time", async ({ page }) => {
  await open(page); // 10:00 AM in Sydney
  const digital = page.getByTestId("digital-time");
  const clock = (await page.getByTestId("clock-face").boundingBox())!;
  const box = (await digital.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(clock.y);
  await expect(digital).toHaveText("OCT15☀️10:00AM");
  await expect(digital).toHaveAttribute("data-live", "true");

  await page.clock.runFor(60_000);
  await expect(digital).toHaveText("OCT15☀️10:01AM");

  // Editing freezes it and it shows the edit.
  await tapFace(page, 3);
  await tapFace(page, 6);
  await page.getByTestId("ampm-pm").click();
  await expect(digital).toHaveText("OCT15🌙3:30PM");
  await expect(digital).toHaveAttribute("data-live", "false");
  await expect(digital).toHaveAttribute("aria-label", "3:30 PM");

  // 3:30 PM in Sydney is 9:30 PM the day before in Vancouver.
  await page.getByTestId("btn-canada").click();
  await expect(digital).toHaveText("OCT14🌙9:30PM");

  // It is read-only: tapping it changes nothing.
  await digital.click();
  await expect(app(page)).toHaveAttribute("data-time", "2026-10-14T21:30");
});

test("the layout never shifts when the date or time changes", async ({ page }) => {
  // One-digit and two-digit days, short and long hours, every month name.
  for (const size of [
    { width: 1080, height: 810 }, // iPad landscape
    { width: 810, height: 1080 }, // iPad portrait
    { width: 412, height: 915 }, // phone
  ]) {
    await page.setViewportSize(size);
    await open(page);
    const ids = ["calendar", "clock-face", "digital-time", "digital-date", "action-bar", "day-bar"];
    const snapshot = async (sideways = false) =>
      Promise.all(
        ids.map(async (id) => {
          const b = (await page.getByTestId(id).boundingBox())!;
          // Some months have a sixth week, which makes the calendar taller on
          // purpose, so for those only the sideways position and width count.
          return (sideways ? [id, b.x, b.width] : [id, b.x, b.y, b.width, b.height]).join(" ");
        }),
      );
    const base = await snapshot();
    const baseSideways = await snapshot(true);
    const label = (s: string) => `${size.width}x${size.height} ${s}`;

    for (const day of [1, 2, 9, 10, 14, 22, 31]) {
      await page.getByTestId(`day-2026-10-${String(day).padStart(2, "0")}`).click();
      expect(await snapshot(), label(`day ${day}`)).toEqual(base);
    }
    for (const [pos, minute] of [[1, 5], [9, 12], [12, 6], [10, 11]] as const) {
      await tapFace(page, pos);
      await tapFace(page, minute);
      expect(await snapshot(), label(`time ${pos}:${minute}`)).toEqual(base);
    }
    await page.getByTestId("ampm-pm").click();
    expect(await snapshot(), label("pm")).toEqual(base);
    for (let i = 0; i < 12; i++) {
      await page.getByTestId("month-next").click();
      expect(await snapshot(true), label(`month +${i + 1}`)).toEqual(baseSideways);
    }
  }
});
