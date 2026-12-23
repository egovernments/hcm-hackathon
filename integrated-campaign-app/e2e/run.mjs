// Drives the demo in Chrome. Start `npm run dev` first (a fresh one: records stay in its memory).
// CHROME = browser path, URL = app address, SHOTS = folder for screenshots.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const url = process.env.URL ?? "http://localhost:5180";
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/usr/bin/google-chrome" });
const problems = [];

async function openAs(worker, viewport = { width: 390, height: 844 }) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on("pageerror", (error) => problems.push(`${worker}: ${error.message}`));
  page.on("console", (message) => message.type() === "error" && !message.text().includes("Failed to load resource") && problems.push(`${worker}: ${message.text()}`));
  await page.goto(url);
  await page.getByRole("button", { name: worker }).click();
  return page;
}
const shot = async (page, name) => {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name}: page scrolls sideways`);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true });
};
const plan = async (page) => {
  await page.locator(".plan-task").first().waitFor();
  return page.locator(".plan-task").evaluateAll((items) => items.map((i) => `${i.querySelector("h3").textContent}:${i.classList[1]}`));
};

const EXPECTED = {
  Asha: ["Malaria:open", "Polio:open"],
  Brian: ["Polio:ended", "Vitamin A:open"],
  Chipo: ["Malaria:open", "Polio:open", "Vitamin A:open"],
  Daudi: ["Malaria:open"],
  Esther: ["Malaria:open", "Vitamin A:upcoming"],
};

const checks = {
  ...Object.fromEntries(Object.entries(EXPECTED).map(([worker, tasks]) => [`${worker} sees only the tasks of that boundary`, async () => {
    const page = await openAs(new RegExp(`^${worker}`));
    assert.deepEqual(await plan(page), tasks);
    await shot(page, `home-${worker}`);
    await page.getByRole("button", { name: /Neema Kato/ }).click();
    const open = tasks.filter((t) => t.endsWith(":open")).map((t) => t.split(":")[0]);
    const offered = new Set(await page.locator(".step.due legend, .step h4").allTextContents());
    assert.deepEqual([...offered].sort(), [...open].sort());
  }])),

  "changing the date opens and closes tasks": async () => {
    const page = await openAs(/^Esther/);
    await plan(page);
    const date = new Date(); date.setDate(date.getDate() + 9);
    await page.getByLabel(/Show the app as on/).fill(date.toLocaleDateString("en-CA"));
    assert.deepEqual(await plan(page), ["Malaria:ended", "Vitamin A:open"]);
    await shot(page, "home-Esther-later");
    date.setDate(date.getDate() + 30);
    await page.getByLabel(/Show the app as on/).fill(date.toLocaleDateString("en-CA"));
    await page.getByText("No task is open today").waitFor();
    assert.ok(await page.getByRole("button", { name: "Register household" }).isDisabled());
  },

  "a worker with two boundaries chooses one": async () => {
    const page = await openAs(/^Farida/);
    await page.getByRole("heading", { name: "Where are you working today?" }).waitFor();
    await shot(page, "choose");
    await page.getByRole("button", { name: /^Baraka/ }).click();
    assert.deepEqual(await plan(page), EXPECTED.Brian);
  },

  "the boundary list switches tasks, also when an older answer comes late": async () => {
    const page = await openAs(/^Grace/);
    await page.getByRole("button", { name: /^Amani/ }).click();
    const list = page.getByRole("combobox", { name: "Boundary", exact: true });
    await list.waitFor();
    const villages = { Amani: "Asha", Baraka: "Brian", Chanza: "Chipo", Dunga: "Daudi", Elimu: "Esther" };
    assert.deepEqual(await list.locator("option").allTextContents(), Object.keys(villages));
    for (const [village, worker] of Object.entries(villages)) {
      await list.selectOption({ label: village });
      await page.getByRole("heading", { level: 1, name: village }).waitFor();
      assert.deepEqual(await plan(page), EXPECTED[worker]);
    }
    await shot(page, "boundary-list");
    await page.route("**/health-project/beneficiary/v1/_search*", async (route) => {
      if (route.request().postData().includes("LAKESIDE_CHANZA")) await new Promise((resolve) => setTimeout(resolve, 1500));
      await route.continue();
    });
    await list.selectOption({ label: "Chanza" });
    await list.selectOption({ label: "Dunga" });
    await page.getByRole("button", { name: /Neema Kato.*2 to give/ }).click();
    assert.equal(await list.count(), 0);
    await page.waitForTimeout(2000);
    await page.getByRole("button", { name: "Back to households" }).click();
    assert.deepEqual(await plan(page), EXPECTED.Daudi);
    await page.getByRole("button", { name: /Neema Kato.*2 to give/ }).waitFor();
  },

  "register once, deliver three tasks, finish": async () => {
    const page = await openAs(/^Chipo/, { width: 1280, height: 900 });
    await plan(page);
    await shot(page, "home-desktop");
    await page.getByRole("button", { name: "Register household" }).click();
    await page.getByRole("button", { name: "Save and go to delivery" }).click();
    await page.getByText("Choose a gender").first().waitFor();
    await shot(page, "register-errors");
    const [head, child] = [page.getByRole("group", { name: "Head of household" }), page.getByRole("group", { name: "Child or other member 1" })];
    await head.getByLabel("Full name").fill("Lindiwe Banda"); await head.getByLabel("Gender").selectOption("FEMALE"); await head.getByLabel("Age, years").fill("29");
    await child.getByLabel("Full name").fill("Themba Banda"); await child.getByLabel("Gender").selectOption("MALE"); await child.getByLabel("Age, months").fill("9");

    // The connection drops halfway through registration; saving again must not register anyone twice
    let calls = 0;
    await page.route("**/household/member/v1/_create*", (route) => (calls++ === 1 ? route.abort() : route.continue()));
    await page.getByRole("button", { name: "Save and go to delivery" }).click();
    await page.getByText(/nothing is registered twice/).waitFor();
    await page.getByRole("button", { name: "Save and go to delivery" }).click();
    await page.getByRole("heading", { level: 1, name: "Lindiwe Banda" }).waitFor();
    assert.equal(await page.locator(".step.due").count(), 3);
    assert.equal(await page.getByText("Vitamin A capsule, 100,000 IU").count(), 1);

    await page.getByRole("button", { name: "All given" }).click();
    const polio = page.getByRole("group", { name: "Polio" });
    await polio.getByLabel("Not given").check();
    assert.ok(await page.getByRole("button", { name: "Save 3 records" }).isDisabled());
    await polio.getByLabel("Reason").selectOption({ label: "Not at home" });
    await shot(page, "delivery");

    // The server saves the second record but its answer is lost
    let tasks = 0;
    const sent = [];
    await page.route("**/health-project/task/v1/_create*", async (route) => {
      sent.push(route.request().postDataJSON().Task);
      if (tasks++ === 1) { await route.fetch(); await route.abort(); } else await route.continue();
    });
    await page.getByRole("button", { name: "Save 3 records" }).click();
    await page.getByText("1 of 3 saved").waitFor();
    await page.getByRole("button", { name: "Save 2 records" }).click();
    await page.getByText("Visit done. 1 to follow up later.").waitFor();
    assert.equal(new Set(sent.map((task) => task.clientReferenceId)).size, 3);
    const byTask = Object.fromEntries(sent.map((t) => [t.additionalFields.fields[0].value, [t.status, t.resources.map((r) => r.productVariantId).join()]]));
    assert.deepEqual(byTask, { MALARIA: ["ADMINISTRATION_SUCCESS", "PVAR-SPAQ-1"], POLIO: ["BENEFICIARY_ABSENT", ""], VITAMIN_A: ["ADMINISTRATION_SUCCESS", "PVAR-VITA-100"] });
    await shot(page, "delivery-saved");

    // Everything must come back from the server after a reload
    await page.reload();
    await page.getByLabel("Find a household").fill("lindiwe");
    assert.equal(await page.locator(".household-list li").count(), 1);
    await page.getByText("1 to follow up").waitFor();
    await page.getByRole("button", { name: "Finish the day" }).click();
    const cells = await page.locator(".summary tbody tr").evaluateAll((rows) => rows.map((r) => [...r.children].slice(0, 3).map((c) => c.textContent).join(" ")));
    assert.deepEqual(cells, ["Malaria 1 0", "Polio 0 1", "Vitamin A 1 0"]);
    await shot(page, "summary");
    await page.getByRole("button", { name: "Finish and sign out" }).click();
    await page.getByRole("heading", { name: "Sign in to your campaign" }).waitFor();
    await shot(page, "signin");
  },

  "a wrong password is explained": async () => {
    const page = await (await browser.newContext()).newPage();
    await page.goto(url);
    await page.getByLabel("User name").fill("worker-a"); await page.getByLabel("Password").fill("nope");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.getByText("Invalid login credentials").waitFor();
  },
};

const results = await Promise.all(Object.entries(checks).map(async ([name, run]) => {
  try { await run(); return [true, name]; } catch (error) { return [false, `${name}\n    ${error.message.split("\n").slice(0, 12).join("\n    ")}`]; }
}));
await browser.close();
results.forEach(([ok, name]) => console.log(ok ? "ok  " : "FAIL", name));
problems.forEach((problem) => console.log("FAIL browser error:", problem));
process.exit(results.every(([ok]) => ok) && !problems.length ? 0 : 1);
