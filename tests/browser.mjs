import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { verifyApi } from "./api.mjs";
import { verifyPages } from "./routes.mjs";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import EmbeddedPostgres from "embedded-postgres";
import { chromium } from "@playwright/test";
import { Temporal } from "@js-temporal/polyfill";
import { createOTP } from "@better-auth/utils/otp";
import { base32 } from "@better-auth/utils/base32";
import sharp from "sharp";
import { symmetricDecrypt } from "better-auth/crypto";
import { getDb } from "../lib/db.ts";
import { bootstrap, seedTempAdmin } from "../scripts/bootstrap.mjs";
import { activeMember, temporaryAdminEmail } from "../lib/member.ts";
import { prospectTitles } from "../lib/modules.ts";
import { lifecycle } from "./lifecycle.mjs";
const password = randomBytes(22).toString("hex");
const port = 55869;
const origin = "http://127.0.0.1:3459";
const postgres = new EmbeddedPostgres({
  databaseDir: mkdtempSync(join(tmpdir(), "bizmaster-")),
  port,
  user: "postgres",
  password,
  // Prisma sends UTC timestamps without an offset. Keep the test server's
  // clock and query bounds in UTC regardless of the host's local time zone.
  postgresFlags: ["-c", "timezone=UTC"],
  persistent: false,
  autoRehydrateSymlinks: true,
  onLog: () => {},
});
process.env.APP_BASE_URL = origin;
process.env.AUTH_SECRET = randomBytes(32).toString("hex");
process.env.DATABASE_URL = "postgresql://postgres:" + password + "@127.0.0.1:" + port + "/postgres";
process.env.DIRECT_URL = process.env.DATABASE_URL;
let browser, server;
const db = getDb();
try {
  await postgres.initialise();
  await postgres.start();
  const sql = postgres.getPgClient("postgres", "127.0.0.1");
  await sql.connect();
  try {
    for (const file of readdirSync("prisma/migrations")
      .filter((f) => /^\d/.test(f))
      .sort()) {
      await sql.query(readFileSync("prisma/migrations/" + file + "/migration.sql", "utf8"));
    }
  } finally {
    await sql.end();
  }
  console.log("Fresh migrations passed");
  execFileSync(
    process.execPath,
    ["--conditions=react-server", "--test", "tests/identity-foundation.test.mjs"],
    { stdio: "inherit", windowsHide: true },
  );
  const email = "test@example.invalid";
  const rollback = new Error("Rollback setup variation");
  await assert.rejects(
    db.$transaction(async (tx) => {
      const testDb = { $transaction: (work) => work(tx) };
      const expiry = await seedTempAdmin(testDb);
      assert(expiry > new Date() && expiry.getTime() <= Date.now() + 86400000);
      assert.equal(await seedTempAdmin(testDb), null);
      const user = await tx.user.findFirstOrThrow({
        where: { normalizedEmail: temporaryAdminEmail },
        include: { invitations: true },
      });
      assert.equal(user.status, "invited");
      assert(user.mfaRequired);
      assert.equal(user.invitations.length, 1);
      assert.deepEqual(user.invitations[0].expiresAt, expiry);
      const authSubject = crypto.randomUUID();
      await tx.user.update({ where: { id: user.id }, data: { status: "active", authSubject } });
      const member = await activeMember(tx, authSubject);
      assert.deepEqual(
        member.assignments.map((a) => a.role.name),
        ["System administrator"],
      );
      assert.deepEqual(member.assignments[0].effectiveTo, expiry);
      assert(await bootstrap(testDb, { name: "Permanent owner", email }, true));
      assert.equal(await tx.user.count(), 2);
      await tx.userRoleAssignment.update({
        where: { id: member.assignments[0].id },
        data: { effectiveFrom: new Date(Date.now() - 60000), effectiveTo: new Date(Date.now() - 1000) },
      });
      assert.equal(await activeMember(tx, authSubject), null);
      throw rollback;
    }),
    rollback,
  );
  console.log("Temporary admin seed, expiry and permanent setup passed");
  await assert.rejects(
    db.$transaction(async (tx) => {
      await bootstrap(
        { $transaction: (work) => work(tx) },
        { name: "Test administrator", email },
        false,
        { name: "Test operator", email: "operator@example.invalid" },
      );
      assert.equal(
        await tx.userRoleAssignment.count({ where: { user: { normalizedEmail: email } } }),
        1,
      );
      assert.equal(
        await tx.userRoleAssignment.count({
          where: { user: { normalizedEmail: "operator@example.invalid" } },
        }),
        2,
      );
      throw rollback;
    }),
    rollback,
  );
  const token = await bootstrap(db, { name: "Test Admin", email }, true);
  assert(token);
  server = spawn(
    process.execPath,
    ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "3459"],
    { windowsHide: true, stdio: ["ignore", "ignore", "inherit"] },
  );
  for (let n = 0; n < 40; n++) {
    if (server.exitCode !== null) throw new Error("Test server stopped");
    if (
      await fetch(origin + "/login")
        .then((r) => r.ok)
        .catch(() => false)
    )
      break;
    await delay(250);
  }
  browser = await chromium.launch({ channel: process.platform === "win32" ? "chrome" : undefined });
  const page = await browser.newPage();
  const home = await page.request.get(origin + "/", { maxRedirects: 0 });
  assert.equal(home.status(), 307);
  assert.equal(new URL(home.headers().location, origin).pathname, "/dashboard");
  page.setDefaultTimeout(8000);
  async function checkBrand(selector, file) {
    const image = page.locator(selector + ":visible").first();
    await image.waitFor();
    await image.evaluate((img) => img.decode());
    assert.equal(await image.getAttribute("src"), "/" + file);
  }
  async function checkStationery() {
    await checkBrand(".letterhead", "Picture2.png");
    await checkBrand('article img[src="/Picture1.png"]', "Picture1.png");
    const footer = page.locator("article footer");
    await footer.getByText("Biz Academy & Forum", {exact:true}).waitFor();
    assert.equal(await footer.locator("span").count(), 6);
  }
  await page.emulateMedia({ colorScheme: "light" });
  const pageErrors = [];
  const trackErrors = (tab) => tab.on("pageerror", (error) => {
    pageErrors.push(error.message.slice(0, 160));
  });
  trackErrors(page);
  page.on("response", (r) => {
    if (r.status() >= 400) console.log(r.status(), new URL(r.url()).pathname);
  });
  await page.goto(origin + "/dashboard");
  await page.waitForURL("**/login");
  await checkBrand(".brand img", "logo-purple.png");
  if (process.env.VISUAL_CHECK) await page.screenshot({ path: ".next/sign-in.png" });
  await page.emulateMedia({ colorScheme: "dark" });
  await checkBrand(".brand img", "logo-white.png");
  if (process.env.VISUAL_CHECK)
    await page.screenshot({ path: ".next/sign-in-dark.png", animations: "disabled" });
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 360, height: 780 });
  assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  if (process.env.VISUAL_CHECK)
    await page.screenshot({ path: ".next/sign-in-mobile.png", animations: "disabled" });
  const passwordField = page.getByLabel("Password", { exact: true });
  await page.getByRole("button", { name: "Show password" }).click();
  assert.equal(await passwordField.getAttribute("type"), "text");
  await page.getByRole("button", { name: "Hide password" }).click();
  assert.equal(await passwordField.getAttribute("type"), "password");
  await page.getByRole("link", { name: "Forgot password?" }).click();
  await page.getByRole("button", { name: "Send reset link" }).waitFor();
  await page.getByRole("link", { name: "Back to sign in" }).click();
  await page.waitForURL("**/login");
  await page.goto(origin + "/activate-account#" + token);
  await page.locator("[name=password]").fill(password);
  await page.locator("[name=confirm]").fill(password);
  await page.getByRole("button", { name: "Activate account" }).click();
  await page.getByText("Return to sign in").click();
  const options = { headers: { origin } };
  const wrongSite = await page.request.post(origin + "/api/auth/sign-in/email", {
    headers: { origin: "https://other.example.invalid" }, data: {},
  });
  assert.equal(wrongSite.status(), 403);
  assert.equal((await wrongSite.json()).code, "SITE_URL_MISMATCH");
  const reuse = await page.request.post(origin + "/api/activate", {
    ...options,
    data: { token, password },
  });
  assert.equal(reuse.status(), 400);
  const signIn = (pass) =>
    page.request.post(origin + "/api/auth/sign-in/email", {
      ...options,
      data: { email, password: pass },
    });
  assert.equal((await signIn(randomBytes(25).toString("hex"))).ok(), false);
  await page.locator("[name=email]").fill(email);
  await page.locator("[name=password]").fill(password);
  await page.locator("[name=password]").press("Enter");
  await page.waitForURL("**/mfa*");
  await page.locator("[name=password]").fill(password);
  await page.getByText("Set up authenticator").click();
  const key = await page.locator("code").first().innerText();
  const recovery = (await page.locator("details code").textContent()).split(" ")[0];
  const otp = await createOTP(base32.decode(key)).totp();
  await page.getByRole("checkbox").check();
  await page.locator("[name=code]").fill(otp);
  await page.getByText("Verify code").click();
  await page.waitForURL("**/dashboard");
  await page.getByText("Welcome, Test").waitFor();
  await page.getByRole("button", { name: "Open navigation" }).click();
  await checkBrand("aside .brand img", "logo-purple.png");
  await page.getByRole("button", { name: "Close navigation" }).click();
  const workspaceSearch = page.getByRole("searchbox", { name: "Search workspace" });
  await workspaceSearch.click();
  assert(await workspaceSearch.evaluate((field) => field.getBoundingClientRect().width > innerWidth / 2));
  await page.getByRole("search").getByRole("button", { name: "Cancel" }).click();
  assert(await workspaceSearch.evaluate((field) => field.getBoundingClientRect().width < innerWidth / 2));
  const filterToggle = page.locator(".dashboard-controls summary");
  await filterToggle.click();
  assert(await page.locator(".dashboard-controls .monitor-filter").isHidden());
  await filterToggle.click();
  await page.locator(".dashboard-controls .monitor-filter").waitFor();
  if (process.env.VISUAL_CHECK) await page.screenshot({ path: ".next/mobile.png" });
  assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  console.log("Invitation, sign-in, MFA enrollment and mobile dashboard passed");
  await page.setViewportSize({ width: 1400, height: 920 });
  await page.keyboard.press("Control+k");
  assert(await workspaceSearch.evaluate((field) => document.activeElement === field));
  await page.keyboard.press("Escape");
  assert(await workspaceSearch.evaluate((field) => document.activeElement !== field));
  const toggle = page.getByRole("button", { name: "Toggle navigation" });
  await toggle.click();
  await checkBrand("aside .brand img", "logo-mark-white.png");
  await toggle.click();
  await page.emulateMedia({ colorScheme: "dark" });
  await checkBrand("aside .brand img", "logo-white.png");
  await page.goto(origin + "/profile");
  await page.getByRole("heading", { name: "My profile" }).waitFor();
  const previousPreferences = await db.userPreference.findMany();
  await page.getByRole("button", {name: "Switch to light mode"}).click();
  await page.locator(".workspace.light").waitFor();
  await page.reload();
  await page.getByRole("button", {name:"Light", exact:true, pressed:true}).waitFor();
  await page.getByRole("button", {name:"Dark", exact:true}).click();
  await page.locator(".workspace.dark").waitFor();
  assert.deepEqual(await db.userPreference.findMany(), previousPreferences);
  const updates = page.getByRole("switch", { name: "Email updates" });
  const originalUpdates = await updates.isChecked();
  await updates.click();
  await page.getByRole("button", {name:"Save changes"}).click();
  await page.getByText("Changes saved.").waitFor();
  await page.goto(origin + "/profile");
  assert.equal(await updates.isChecked(), !originalUpdates);
  await page.locator(".workspace.dark").waitFor();
  assert.equal((await db.userPreference.findFirstOrThrow({
    where: {user: {normalizedEmail:email}},
  })).theme, "system");
  await page.getByRole("button", {name:"System", exact:true}).click();
  await page.locator(".workspace.system").waitFor();
  console.log("Browser-only theme switching, reload and profile save passed");
  const photoInput = page.getByLabel("Profile photo", {exact:true});
  const headerPhoto = page.locator("header .avatar img");
  await photoInput.setInputFiles("public/logo-square.jpg");
  await headerPhoto.waitFor();
  const photoSrc = await headerPhoto.getAttribute("src");
  assert(photoSrc.startsWith("data:image/webp;base64,"));
  assert.equal(await page.locator("main img.staff-photo").getAttribute("src"), photoSrc);
  await page.reload();
  await headerPhoto.waitFor();
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", {name:"Remove",exact:true}).click();
  await headerPhoto.waitFor({state:"hidden"});
  await photoInput.setInputFiles("public/logo-square.jpg");
  await headerPhoto.waitFor();
  console.log("Photo upload, reload, removal and header avatar passed");
  const challengePage = await browser.newPage();
  challengePage.setDefaultTimeout(6000);
  await challengePage.goto(origin + "/mfa");
  await challengePage.locator("[name=code]").waitFor();
  assert.equal(await challengePage.locator(".mfa-photo").count(), 0);
  await challengePage.goto(origin + "/login");
  await challengePage.locator("[name=email]").fill(email);
  await challengePage.locator("[name=password]").fill(password);
  await challengePage.getByRole("button", {name:"Sign in"}).click();
  await challengePage.waitForURL("**/mfa");
  await challengePage.locator(".mfa-photo").waitFor();
  assert.equal(await challengePage.locator(".mfa-photo").getAttribute("src"), photoSrc);
  assert.equal((await challengePage.request.get(origin + "/api/v1/me")).status(), 401);
  if (process.env.VISUAL_CHECK) await challengePage.screenshot({path:".next/mfa-photo.png"});
  await challengePage.close();
  console.log("MFA photo after password sign-in passed");
  for (const [width, colorScheme] of [[1400,"dark"], [1400,"light"], [360,"light"]]) {
    await page.setViewportSize({width, height:920});
    await page.emulateMedia({colorScheme});
    assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
    if (process.env.VISUAL_CHECK)
      await page.screenshot({path:`.next/profile-${width}-${colorScheme}.png`,fullPage:true,animations:"disabled"});
  }
  await page.getByRole("link", {name:"Account security"}).click();
  await page.waitForURL("**/profile/security");
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto(origin + "/sales/prospects/new");
  await page.setViewportSize({ width: 360, height: 780 });
  await page.getByLabel("Person or company").waitFor();
  assert.deepEqual(
    await page
      .locator("main form :is(input, select, textarea):visible")
      .evaluateAll((fields) => fields.map((field) => field.name)),
    ["salutation", "title", "businessName", "source", "phone", "email", "street", "notes"],
  );
  const prospectTitle = page.getByRole("combobox", { name: "Title", exact: true });
  assert.equal(await prospectTitle.inputValue(), "");
  const titleOptions = await prospectTitle.locator("option").allTextContents();
  assert.deepEqual(titleOptions, ["None", ...prospectTitles]);
  await prospectTitle.selectOption("Dr.");
  const prospectAddress = page.getByRole("textbox", { name: "Address", exact: true });
  const prospectCompany = page.getByRole("textbox", { name: "Company name", exact: true });
  const prospectEmail = page.getByRole("textbox", { name: "Email", exact: true });
  const prospectNotes = page.getByRole("textbox", { name: "Notes", exact: true });
  await prospectCompany.fill("Lake Office Services");
  await prospectEmail.fill("invalid-email");
  assert.equal(await prospectEmail.evaluate(el => el.validity.typeMismatch), true);
  await prospectEmail.fill("Info@Lake.Example");
  await prospectAddress.fill("42 Lake Road, Colombo");
  await prospectNotes.fill("Interested in monthly support.");
  await page.locator("[name=title]").fill("Test customer");
  await page.locator("[name=phone]").fill("+1 (202) 555-0148");
  await page.getByRole("combobox", { name: "Source" }).selectOption("observation");
  assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  if (process.env.VISUAL_CHECK) {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: ".next/prospect-mobile.png", fullPage:true });
  }
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByText("Changes saved.").waitFor();
  const prospect = await db.workRecord.findFirstOrThrow({
    where: { kind: "prospects", title: "Dr. Test customer" },
  });
  assert.deepEqual(prospect.fields, {
    salutation: "Dr.", source: "observation", priority: "normal", phone: "+1 (202) 555-0148",
    street: "42 Lake Road, Colombo", businessName: "Lake Office Services",
    email: "info@lake.example", notes: "Interested in monthly support.",
  });
  await page.getByRole("heading", { name: "Dr. Test customer" }).waitFor();
  await page.getByText("42 Lake Road, Colombo", { exact:true }).waitFor();
  await page.getByText("Lake Office Services", { exact:true }).waitFor();
  await page.goto(origin + "/followups");
  await page.getByText("Make first contact").waitFor();
  await workspaceSearch.click();
  await workspaceSearch.fill(prospect.number);
  const suggestion = page.locator(`.search-matches a[href="/sales/prospects/${prospect.id}"]`);
  await suggestion.waitFor();
  assert((await suggestion.innerText()).includes(prospect.title));
  assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  if (process.env.VISUAL_CHECK) await page.screenshot({path:".next/search-mobile.png"});
  await workspaceSearch.press("ArrowDown");
  assert(await page.locator(".search-matches a:focus").count());
  await page.keyboard.press("Escape");
  await suggestion.waitFor({state:"hidden"});
  assert.equal(await page.locator(".stage-item .followup-call").getAttribute("href"), "tel:+12025550148");
  const prospectStep = page.locator(".stage-item:visible").filter({ hasText: prospect.number });
  await prospectStep.getByText("Dr. Test customer", { exact: true }).waitFor();
  async function saveInlineNote(container, body) {
    const before = page.url();
    await container.getByText("Add note", { exact: true }).click();
    await container.getByLabel("What happened?").fill(body);
    await container.getByRole("button", { name: "Save note" }).click();
    await container.getByText(body, { exact: true }).waitFor();
    assert.equal(page.url(), before);
  }
  await saveInlineNote(prospectStep, "Call after lunch");
  if (process.env.VISUAL_CHECK) await prospectStep.screenshot({ path: ".next/prospect-step.png" });
  const categories = page.getByRole("navigation", { name: "Follow-up categories" });
  for (const name of ["Prospecting", "Leads", "Quotations", "Payments"])
    assert.equal(await categories.getByRole("link", { name: new RegExp(name) }).count(), 1);
  assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  await categories.getByRole("link", { name: /Payments/ }).click();
  await page.waitForURL("**/followups?section=payments");
  assert.equal(await page.getByText("Make first contact").count(), 0);
  await categories.getByRole("link", { name: /Prospecting/ }).click();
  await page.waitForURL("**/followups?section=prospecting");
  await page.getByRole("link", { name: "Schedule follow-up for " + prospect.number }).click();
  assert.equal(await page.getByLabel("Related record").inputValue(), prospect.id);
  assert.match(await page.locator('input[name="title"]').inputValue(), /Make first contact/);
  await page.setViewportSize({ width: 1400, height: 920 });
  await page.goto(origin + "/sales/prospects/new");
  await prospectTitle.selectOption("Miss");
  if (process.env.VISUAL_CHECK) await page.screenshot({ path: ".next/prospect-title.png" });
  await page.locator("[name=title]").fill("Test customer");
  await page.getByRole("combobox", { name: "Source" }).selectOption("contact");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByLabel("Reason to keep both prospects").waitFor();
  assert.equal(await db.workRecord.count({ where: { kind: "prospects" } }), 1);
  await page.getByRole("link", { name: "Open existing prospect" }).click();
  await page.waitForURL(origin + "/sales/prospects/" + prospect.id);
  await page.getByRole("link", { name: "Edit", exact: true }).click();
  assert.equal(await prospectTitle.inputValue(), "Dr.");
  assert.equal(await page.getByRole("textbox", { name: "Person or company" }).inputValue(), "Test customer");
  assert.equal(await prospectAddress.inputValue(), "42 Lake Road, Colombo");
  assert.equal(await prospectCompany.inputValue(), "Lake Office Services");
  assert.equal(await prospectEmail.inputValue(), "info@lake.example");
  assert.equal(await prospectNotes.inputValue(), "Interested in monthly support.");
  await prospectNotes.fill("Requested a service proposal.");
  await prospectAddress.fill("44 Lake Road, Colombo");
  await prospectTitle.selectOption("");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("heading", { name: "Test customer", exact: true }).waitFor();
  console.log("Optional prospect titles, duplicate detection and editing passed");
  const clickTransition = async (label) => {
    await page
      .locator("summary")
      .getByText(label, { exact: true })
      .or(page.locator("summary").filter({ hasText: label }))
      .first()
      .click();
    await page.getByRole("button", { name: label, exact: true }).click();
  };
  await clickTransition("Contacted");
  await page.locator("summary").filter({ hasText: "Convert to lead" }).click();
  await page.getByRole("spinbutton", { name: "Estimated value (LKR)" }).fill("2400");
  await page.getByRole("button", { name: "Convert to lead" }).click();
  await page.waitForURL("**/sales/leads/*");
  assert.equal(await db.workRecord.count({ where: { kind: "customers" } }), 1);
  const convertedCustomer = await db.workRecord.findFirstOrThrow({where:{kind:"customers"}});
  assert.equal(convertedCustomer.fields.street, "44 Lake Road, Colombo");
  assert.equal(convertedCustomer.fields.businessName, "Lake Office Services");
  assert.equal(convertedCustomer.fields.email, "info@lake.example");
  assert.equal(convertedCustomer.fields.notes, "Requested a service proposal.");
  assert.equal(await db.address.count({where:{customerId:convertedCustomer.id}}), 0);
  assert.equal(await db.workRecord.count({ where: { kind: "leads" } }), 1);
  console.log("Prospect creation and conversion passed");
  const picture = await sharp({ create: { width: 24, height: 24, channels: 3, background: "blue" } })
    .png()
    .toBuffer();
  await page
    .locator("input[name=attachment]:visible")
    .setInputFiles({ name: "evidence.png", mimeType: "image/png", buffer: picture });
  await page.getByRole("button", { name: "Upload image" }).click();
  const link = await page.getByRole("link", { name: /evidence.png/ }).getAttribute("href");
  const file = await page.request.get(origin + link);
  assert.equal(file.headers()["content-type"], "image/webp");
  await page.goto(origin + "/customers/" + convertedCustomer.id + "/edit");
  assert.equal(await prospectAddress.inputValue(), "44 Lake Road, Colombo");
  await page.getByRole("button", { name:"Save", exact:true }).click();
  await page.waitForURL(url => url.pathname === "/customers/" + convertedCustomer.id);
  await page.getByText("44 Lake Road, Colombo", { exact:true }).waitFor();
  console.log("Prospect address creation, editing and customer conversion passed");
  await page.goto(origin + "/sales/prospects?period=all");
  const afterConversion = page.getByRole("navigation", { name: "Prospect sources" });
  await afterConversion.waitFor();
  assert.deepEqual(await afterConversion.locator("strong").allTextContents(), ["0","0","0","0","0"]);
  assert.equal(await page.locator('tbody a[href="/sales/prospects/'+prospect.id+'"]').count(), 0);
  await page.goto(origin + "/sales/leads");
  await page.locator('tbody a[href^="/sales/leads/"]').first().waitFor();
  await lifecycle(db);
  const advance = await db.workRecord.findFirstOrThrow({
    where: { kind: "payments", amount: 400, status: "posted" },
    include: { source: true },
  });
  await page.goto(origin + "/payments?period=today&method=cash&q=" + encodeURIComponent(advance.number));
  const receipts = page.getByRole("region", {name:"Matching payments"});
  await receipts.waitFor();
  assert.equal(await receipts.locator("strong").first().textContent(), "LKR 400.00");
  await page.getByLabel("Payment method", {exact:true}).selectOption("card");
  await page.locator("form.filters button").click();
  await page.waitForURL(/method=card/);
  await receipts.getByText("LKR 0.00", {exact:true}).first().waitFor();
  assert.equal(await receipts.locator("strong").first().textContent(), "LKR 0.00");
  await page.goto(origin + "/invoices?q=" + encodeURIComponent(advance.source.number));
  const invoices = page.getByRole("region", {name:/Issued invoices/});
  await invoices.waitFor();
  assert.deepEqual(await invoices.locator("strong").allTextContents(), ["LKR 1,200.00","LKR 0.00"]);
  await page.goto(origin + "/credit-notes?status=approved");
  await page.getByRole("region", {name:"Matching credit notes"}).getByText("LKR 20.00").waitFor();
  await page.goto(origin + "/collections");
  await page.getByRole("region", {name:"Outstanding by days past due"}).waitFor();
  assert.equal(await invoices.locator("strong").last().textContent(), "LKR 0.00");
  console.log("Finance filters, receipts, invoice balances, credit notes and aging passed");
  for (const path of ["commissions", "commissions/payouts", "performance", "performance/targets", "performance/evaluations"]) {
    await page.goto(origin + "/" + path);
    const summary = page.locator("section").filter({
      has: page.getByRole("heading", { name: "Payments received by salesperson" }),
    });
    await summary.getByText("sales-one", { exact: true }).waitFor();
    assert(await summary.getByText("LKR 400.00", { exact: true }).count() > 0);
  }
  console.log("Advance appears across all five performance pages");
  await page.goto(origin + "/orders");
  const orderStaff = page.getByRole("navigation",{name:"Orders by salesperson"});
  const salesOrders = orderStaff.getByRole("link",{name:/sales-one/});
  await salesOrders.waitFor();
  await salesOrders.getByText("LKR 400.00",{exact:true}).waitFor();
  await salesOrders.getByText("To collect (0)",{exact:true}).waitFor();
  assert.equal(await page.locator("main tbody").count(),0);
  await salesOrders.click();
  await page.getByRole("heading",{name:/Orders .*sales-one/}).waitFor();
  await page.getByRole("columnheader", { name: "Advance", exact: true }).waitFor();
  const fullOrder = page.locator("tbody tr").filter({has:page.getByText("LKR 400.00", {exact:true})});
  await fullOrder.locator('[data-state="paid_in_full"]').first().waitFor();
  assert.equal(await fullOrder.first().locator('td[data-label="Balance due"]').textContent(), "LKR 0.00");
  await page.getByRole("columnheader", { name: "Customer name" }).waitFor();
  await page.getByRole("columnheader", { name: "Latest note" }).waitFor();
  assert((await page.locator("main tbody tr").allTextContents()).every(row=>row.includes("sales-one")));
  const orderSummary = page.locator('article dl[aria-label="Payment summary"]:visible');
  const previewAmount = (label) =>
    orderSummary.locator("div").filter({ has: page.getByText(label, { exact: true }) }).locator("dd").innerText();
  const settledOrder = await db.workRecord.findFirstOrThrow({
    where: { kind: "orders", status: "completed", fields: { path: ["advanceReceived"], equals: "400.00" } },
  });
  await page.goto(origin + "/orders/" + settledOrder.id + "/preview");
  await checkStationery();
  await page.getByRole("article", {name:"Bill"}).waitFor();
  // A development overlay can insert an empty element before the body.
  const overlay = await page.evaluateHandle(() => {
    const node = document.createElement("div");
    document.documentElement.prepend(node);
    return node;
  });
  const billPdf = await page.pdf({
    format: "Letter",
    preferCSSPageSize: true,
    displayHeaderFooter: true,
    margin: { top: "12mm", bottom: "12mm" },
    path: process.env.VISUAL_CHECK ? ".next/bill.pdf" : undefined,
  });
  await overlay.evaluate(node => node.remove());
  assert.equal(billPdf.toString("latin1").match(/\/Type \/Page\b/g)?.length, 1);
  assert.equal(await previewAmount("Order total"), "LKR 1,200.00");
  assert.equal(await previewAmount("Advance paid"), "LKR 400.00");
  assert.equal(await previewAmount("Other payments"), "LKR 800.00");
  assert.equal(await previewAmount("Balance due"), "LKR 0.00");
  await page.goto(origin + "/orders/staff/" + settledOrder.ownerId);
  await page.getByRole("link",{name:"Back to salespeople"}).click();
  await orderStaff.waitFor();
  await page.getByRole("link",{name:"All orders",exact:true}).click();
  await page.getByRole("columnheader",{name:"Advance",exact:true}).waitFor();
  // An old order invoiced today must not inflate today's outstanding sales.
  const priorSale = await db.workRecord.findFirstOrThrow({
    where: { kind: "orders", owner: { displayName: "sales-one" } },
    select: { organizationId: true, ownerId: true, branchId: true, createdBy: true, updatedBy: true },
  });
  const oldOrder = await db.workRecord.create({
    data: { ...priorSale, kind: "orders", status: "confirmed", title: "Prior sale",
      number: "SO-PRIOR", amount: "125000", effectiveAt: new Date("2024-02-28T10:00:00Z") },
  });
  const priorInvoice = await db.workRecord.create({
    data: { ...priorSale, kind: "invoices", status: "issued", title: "Older sale invoiced today",
      sourceId: oldOrder.id, number: "INV-PRIOR", amount: "125000", effectiveAt: new Date() },
  });
  await page.goto(origin + "/orders?staff=sales-one");
  await salesOrders.getByText("To collect (1)",{exact:true}).waitFor();
  await page.getByRole("region",{name:"Order payment totals"}).getByText("LKR 125,000.00",{exact:true}).waitFor();
  await page.goto(origin + "/dashboard?period=custom&from=2024-02-28&to=2024-02-28&seller=" + priorSale.ownerId);
  const outstanding = page.locator(".stats .metric").last().locator("strong");
  assert.equal(await outstanding.textContent(), "LKR 125,000.00");
  const totalSalesCard = page.locator(".dashboard-stats:visible .metric").filter({hasText:"Total sales"});
  assert.equal(await totalSalesCard.locator("strong").innerText(), "LKR 125,000.00");
  await page.goto(origin + "/dashboard");
  await page.getByRole("heading", { name: "Accounts receivable" }).waitFor();
  const adminSalesLinks = 'a[href^="/sales/pipeline"], a[href^="/sales/activities"]';
  const creditNoteLinks = 'a[href="/credit-notes"], a[href^="/credit-notes?"], a[href^="/credit-notes/new"]';
  assert.equal(await page.locator(creditNoteLinks).count(), 0);
  assert.equal(await page.locator(adminSalesLinks).count(), 0);
  const businessButton = page.getByRole("link", { name: "Business Performance", exact: true });
  assert.equal(await businessButton.getAttribute("href"), "/dashboard/business-performance");
  const sellerSearch = page.getByRole("combobox", { name: "Salesperson", exact: true });
  await sellerSearch.fill("unknown-salesperson");
  await page.getByText("No matching salesperson").waitFor();
  await sellerSearch.fill("LES-ON");
  await page.getByRole("option", { name: /sales-one/ }).click();
  assert.equal(await sellerSearch.inputValue(), "sales-one");
  await page.locator('select[name="period"]').selectOption("year");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await page.waitForURL(/seller=.+period=year/);
  const history = page.locator("section").filter({ has: page.getByRole("heading", { name: "Activity history" }) });
  await history.locator("tbody tr").first().waitFor();
  const actors = await history.locator("tbody td:nth-child(2)").allTextContents();
  assert(actors.length > 0 && actors.every(name => name === "sales-one"));
  const recentQuotes = page.locator("section").filter({
    has: page.getByRole("heading", { name: "Recent quotations" }),
  });
  await recentQuotes.getByRole("link", { name: "Preview" }).first().waitFor();
  const quotesPage = await browser.newPage({ storageState: await page.context().storageState() });
  trackErrors(quotesPage);
  try {
    const list = await recentQuotes.getByRole("link", { name: /View all matching/ }).getAttribute("href");
    await quotesPage.goto(origin + list);
    const authors = await quotesPage.locator('main tbody td[data-label="Created by"]').allTextContents();
    assert(authors.length > 0 && authors.every(name => name === "sales-one"));
    await quotesPage.getByRole("link", { name: "Preview" }).first().click();
    await quotesPage.getByRole("article", { name: "Quotation" }).waitFor();
    await quotesPage.getByRole("link", { name: "Back to quote" }).click();
    await quotesPage.getByRole("link", { name: "Print preview" }).waitFor();
  } finally {
    await quotesPage.close();
  }
  assert.equal(await page.locator(".monitor-bars").count(), 4);
  assert.equal(await page.locator(".status-ring").count(), 2);
  const bins = page.locator(".trend-bin");
  await bins.first().focus();
  assert(await bins.first().locator(".trend-tip").isVisible());
  const chartTotals = await bins.evaluateAll((els) => {
    const sums = [0, 0];
    for (const el of els) {
      el.querySelectorAll(".trend-tip span").forEach((span, i) => {
        sums[i] += Math.round(Number(span.textContent.split("LKR ")[1].replaceAll(",", "")) * 100);
      });
    }
    return sums;
  });
  const dashboardCards = page.locator(".dashboard-stats:visible .metric");
  assert.equal(await dashboardCards.filter({hasText:/Booked sales/i}).count(), 0);
  const collections = await dashboardCards.filter({hasText:"Net collections"}).locator("strong").innerText();
  assert(chartTotals[0] > 0);
  assert.equal(chartTotals[1], Math.round(Number(collections.replace("LKR ", "").replaceAll(",", "")) * 100));
  await page.locator('select[name="period"]').selectOption("custom");
  await page.locator('input[name="from"]').fill("2024-02-29");
  await page.locator('input[name="to"]').fill("2024-02-29");
  await page.locator('select[name="stage"]').selectOption("closed");
  await page.locator('select[name="due"]').selectOption("overdue");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await page.waitForURL(/period=custom.*due=overdue/);
  await page.getByText(/Showing 2024-02-29/).waitFor();
  assert.equal(await totalSalesCard.locator("strong").innerText(), "LKR 0.00");
  assert.equal(await outstanding.textContent(), "LKR 0.00");
  assert.equal(await page.locator(".monitor-bars").last().locator("strong").count(), 2);
  await page.locator('select[name="activity"]').selectOption("quotes");
  await page.locator('#history input[name="search"]').fill("QT-");
  await page.getByRole("button", { name: "Filter history" }).click();
  await page.waitForURL(/activity=quotes.*search=QT-/);
  assert.equal(await page.locator('input[type="date"][name="from"]').inputValue(), "2024-02-29");
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await page.waitForURL(url => url.pathname === "/dashboard" && !url.search);
  assert.equal(await page.locator('select[name="period"]').inputValue(), "month");
  await page.goto(origin + "/dashboard?period=today");
  assert.equal(await outstanding.textContent(), "LKR 0.00");
  const balances = page.locator("section").filter({has: page.getByRole("heading", { name: "Accounts receivable" })});
  assert.equal(await balances.locator(".monitor-bars strong").last().textContent(), "LKR 0.00");
  assert.equal(await balances.locator(".monitor-bars strong").count(), 3);
  await page.locator(".trend-bin").first().waitFor();
  assert.equal(await page.locator(".trend-bin").count(), 12);
  await page.setViewportSize({ width: 360, height: 780 });
  await page.locator(".trend-bin").last().focus();
  assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  await page.setViewportSize({ width: 1400, height: 920 });
  console.log("Admin charts and salesperson activity filtering passed");
  await verifyApi(page.request, origin, db);
  await verifyPages(page.request, origin, db);
  await page.goto(origin + "/sales/activities/new");
  await page.waitForURL(origin + "/sales/activities");
  await page.getByRole("heading", { name: "Activities", exact: true }).waitFor();
  assert.equal(await page.locator('a[href*="/sales/activities/new"]').count(), 0);
  await page.goto(origin + "/sales/activities?activity=orders&period=today");
  const staffActivity = page.getByRole("navigation", {name:"Staff activity"});
  const sellerCard = staffActivity.getByRole("link",{name:/sales-one/});
  const sellerCount = await db.recordEvent.count({
    where:{actorId:priorSale.ownerId, record:{kind:"orders"}},
  });
  assert.equal(await sellerCard.locator("b").textContent(),String(sellerCount));
  assert.equal(await page.getByRole("list",{name:"Activity events"}).count(),0);
  await sellerCard.click();
  await page.waitForURL(url=>url.pathname==="/sales/activities/staff/"+priorSale.ownerId);
  await page.getByRole("heading",{name:"sales-one",exact:true}).waitFor();
  assert.equal(await staffActivity.count(),0);
  assert.equal(new URL(page.url()).searchParams.get("activity"),"orders");
  assert.equal(new URL(page.url()).searchParams.get("period"),"today");
  const feed = page.getByRole("list", {name:"Activity events"});
  await feed.getByText(/Received advance of LKR 400.00/).waitFor();
  assert.equal(await feed.getByText("Recorded balance payment", {exact:true}).count(), 3);
  assert((await feed.locator("li").allTextContents()).every(text=>text.includes("sales-one")));
  await page.getByRole("link",{name:"Back to staff"}).click();
  await page.waitForURL(url=>url.pathname==="/sales/activities" && url.searchParams.get("activity")==="orders");
  await sellerCard.waitFor();
  await page.goto(origin + "/sales/activities?activity=prospects&q=" + prospect.number);
  await staffActivity.getByRole("link",{name:/Test Admin/}).click();
  await feed.getByText("Converted prospect to lead").waitFor();
  await feed.getByText("Created prospect").waitFor();
  console.log("Automatic history, staff filtering, order payments and conversion passed");
  const quote = await db.workRecord.findFirstOrThrow({ where: { kind: "quotes", status: "draft" } });
  await page.goto(origin + "/quotes/" + quote.id);
  await page.locator("summary").filter({ hasText: "Record customer acceptance" }).waitFor();
  assert.equal(await page.locator("summary").filter({ hasText: "Pending approval" }).count(), 0);
  await page.goto(origin + "/quotes/" + quote.id + "/preview");
  const sheet = page.getByRole("article", { name: "Quotation" });
  await sheet.getByText(quote.number, { exact: true }).waitFor();
  await checkStationery();
  const companyHeading = sheet.getByRole("heading", {name:"About BIZmaster Solutions"});
  await companyHeading.waitFor();
  assert.equal(await sheet.getByRole("link", {name:"bizmastersolutions.lk"}).getAttribute("href"),
    "https://bizmastersolutions.lk/");
  await sheet.getByText(/business development company based in Sri Lanka/).waitFor();
  assert.deepEqual(await sheet.locator("th").allTextContents(), ["Description","Amount (LKR)"]);
  assert.equal(await sheet.getByRole("columnheader", { name: "Discount" }).count(), 0);
  for (const width of [1400, 360]) {
    await page.setViewportSize({ width, height: 920 });
    assert(await sheet.evaluate((el) => el.scrollWidth <= el.clientWidth));
    assert(
      await sheet.evaluate((el) => {
        const page = el.getBoundingClientRect();
        const footer = el.querySelector("footer").getBoundingClientRect();
        return (
          page.height >= (page.width * 297) / 210 - 1 &&
          page.bottom - footer.bottom < 25 &&
          footer.top >= el.querySelector("section:last-child").getBoundingClientRect().bottom
        );
      }),
    );
    if (process.env.VISUAL_CHECK) await sheet.screenshot({ path: ".next/quote-" + width + ".png" });
  }
  await page.setViewportSize({ width: 1400, height: 920 });
  await page.emulateMedia({ media: "print" });
  assert(await companyHeading.isVisible());
  assert.equal(await page.getByText("Print or save PDF").isVisible(), false);
  assert.equal(await sheet.locator("th").first().evaluate(el => getComputedStyle(el).backgroundColor), "rgb(80, 36, 124)");
  const pdf = await page.pdf({
    format: "A4",
    printBackground: true,
    path: process.env.VISUAL_CHECK ? ".next/quotation.pdf" : undefined,
  });
  assert.equal(pdf.toString("latin1").match(/\/Type \/Page\b/g)?.length, 1);
  await sheet.locator("tbody").evaluate((body) => {
    for (let i = 0; i < 45; i++) body.append(body.rows[0].cloneNode(true));
  });
  const longPdf = await page.pdf({
    format: "A4",
    printBackground: true,
    path: process.env.VISUAL_CHECK ? ".next/quotation-long.pdf" : undefined,
  });
  assert(longPdf.toString("latin1").match(/\/Type \/Page\b/g).length > 1);
  await page.emulateMedia({ media: "screen" });
  const issued = await db.workRecord.findFirstOrThrow({
    where: { kind: "invoices", status: "issued", lines: { some: {} } },
  });
  await page.goto(origin + "/invoices/" + issued.id);
  await page.locator("main h1").first().waitFor();
  assert.equal(await page.locator(creditNoteLinks).count(), 0);
  await page.goto(origin + "/invoices/" + issued.id + "/preview");
  await checkBrand(".letterhead", "Picture2.png");
  assert.equal(await page.locator("article:visible").getByText("About BIZmaster Solutions").count(), 0);
  const letterhead = page.locator(".letterhead");
  assert(await letterhead.evaluate((image) => image.clientWidth === image.parentElement.clientWidth));
  await page.emulateMedia({ media: "print", colorScheme: "dark" });
  await checkStationery();
  await page.getByText("Balance due", {exact:true}).waitFor();
  if (process.env.VISUAL_CHECK) await page.screenshot({ path: ".next/letterhead.png" });
  for (const [kind, path] of [
    ["payments", "payments"], ["contracts", "contracts"], ["renewals", "renewals"],
    ["packages", "catalog/packages"], ["price-lists", "catalog/price-lists"],
  ]) {
    const row = await db.workRecord.findFirstOrThrow({
      where: {kind, status:kind === "payments" ? "posted" : undefined},
    });
    await page.goto(origin + "/" + path + "/" + row.id + "/preview");
    await checkStationery();
    await page.locator("article").getByText(row.number,{exact:true}).waitFor();
    const output = await page.pdf({
      format:"A4", path:process.env.VISUAL_CHECK ? ".next/" + kind + ".pdf" : undefined,
    });
    assert.equal(output.toString("latin1").match(/\/Type \/Page\b/g)?.length, 1, kind);
  }
  for (const report of ["reports/sales-summary","collections"]) {
    await page.goto(origin + "/" + report);
    await checkStationery();
    assert.equal(await page.getByRole("button",{name:"Run report"}).count(),0);
    if (process.env.VISUAL_CHECK) await page.pdf({format:"A4",path:".next/"+report.split("/").at(-1)+".pdf"});
  }
  await page.emulateMedia({ media: "screen", colorScheme: "light" });
  assert.equal(await page.locator(".letterhead").isVisible(),false);
  await page.getByRole("button",{name:"Run report"}).waitFor();
  console.log("Light, dark, mobile, collapsed and print branding passed");
  if (process.env.VISUAL_CHECK) {
    await page.goto(origin + "/dashboard");
    await page.getByText("Welcome, Test").waitFor();
    await page.screenshot({ path: ".next/dashboard.png" });
  }
  for (const route of [
    "reports/invoice-summary",
    "reports/payment-collections",
    "collections",
    "approvals",
    "performance",
    "sales/pipeline",
    "renewals/calendar",
    "projects/board",
    "admin/policies",
    "admin/templates",
    "quotes/new",
    "catalog/price-lists/new",
  ]) {
    await page.goto(origin + "/" + route);
    await page.locator("main h1").first().waitFor();
    assert.equal(await page.getByText("Unable to load this page").count(), 0, route);
    assert.equal(await page.getByText("Page unavailable").count(), 0, route);
  }
  for (const calendar of ["followups", "renewals"]) {
    await page.goto(origin + "/" + calendar + "/calendar?month=2026-13");
    await page.getByText("Invalid month. Showing this month instead.").waitFor();
    const month = page.getByLabel("Month", { exact: true });
    assert.match(await month.inputValue(), /^\d{4}-(0[1-9]|1[0-2])$/);
    await page.goto(origin + "/" + calendar + "/calendar?month=2024-02");
    assert.equal(await month.inputValue(), "2024-02");
  }
  const malformedId = "-".repeat(36);
  for (const path of ["/orders/", "/admin/users/"]) {
    await page.goto(origin + path + malformedId);
    await page.getByRole("heading", { name: "Page unavailable" }).waitFor();
  }
  for (const path of ["/invoices/new", "/followups/new"]) {
    await page.goto(origin + path + "?source=" + malformedId);
    assert.equal(await page.getByRole("combobox", { name: "Related record" }).inputValue(), "");
  }
  await page.goto(origin + "/sales/prospects?period=unknown&status=converted&page=999");
  const periodControl = page.getByRole("form", { name: "Prospect filters" }).locator('select[name="period"]');
  assert.equal(await periodControl.inputValue(), "month");
  await page.getByText("No records on this page.").waitFor();
  await page.getByRole("link", { name: "First page" }).click();
  await page.waitForURL(url => url.searchParams.get("page") === "1");
  assert.equal(new URL(page.url()).searchParams.get("status"), "converted");
  await page.getByRole("link", { name: new RegExp(prospect.number) }).waitFor();
  console.log("Calendar defaults, invalid links and pagination recovery passed");
  await page.goto(origin + "/catalog/products/new");
  await page.getByLabel("Product or service name").fill("Brand Strategy");
  assert.equal(await page.getByLabel("Operations team").inputValue(), "Creative Forge");
  assert.equal(await page.locator('[name="unit"]').count(), 0);
  assert.equal(await page.locator('[name="months"], [name="project"]').count(), 0);
  await page.getByLabel("Price (LKR)", { exact: true }).waitFor();
  assert.equal(await page.getByLabel("Approved tax rate (%)").getAttribute("required"), null);
  assert.equal(await page.locator('input[name="code"]').count(), 0);
  await page.getByLabel("Product or service name").fill("AI WhatsApp Chatbot");
  assert.equal(await page.locator('input[name="category"]').inputValue(), "BIZ Tech Hub");
  assert.equal(await page.getByLabel("Operations team").inputValue(), "Tech Hub");
  for (const [name, category] of [
    ["BIZny Sales Agent (Voice)", "BIZny Call Agents"],
    ["BIZny AI HR Agent", "BIZny Agentic Solutions"],
    ["BIZny ERP System", "BIZny Business Systems"],
    ["BIZny White-Label Solution", "BIZny Enterprise"],
  ]) {
    assert.equal(await page.locator(`#bizmaster-services option[value="${name}"]`).count(), 1);
    await page.getByLabel("Product or service name").fill(name);
    assert.equal(await page.locator('input[name="category"]').inputValue(), category);
  }
  for (const format of ["xlsx", "csv"]) {
    const download = await page.request.get(origin + "/api/v1/reports/invoice-summary?format=" + format);
    assert.equal(download.status(), 200);
    assert((await download.body()).length > 50);
  }
  await page.goto(origin + "/customers/import");
  await page.locator("input[type=file]:enabled").setInputFiles({
    name: "test.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      "name,email\nTest customer,test@example.invalid\nNew customer,new@example.invalid",
    ),
  });
  await page.getByText("Review import").or(page.locator("main .error")).first().waitFor();
  assert.deepEqual(await page.locator("main .error").allTextContents(), []);
  await page.getByText("Review import").click();
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Import 2 valid rows" }).click();
  await page.getByText("Imported 1 customers. Skipped 1 duplicates.").waitFor();
  assert.equal(await db.workRecord.count({ where: { kind: "customers" } }), 4);
  console.log("Reporting, export, board, calendar and duplicate import checks passed");
  await page.goto(origin + "/admin/users");
  await page.getByRole("link", { name: "Add staff" }).click();
  const colleague = "new-admin@example.invalid";
  await page.locator('input[name="name"]').fill("Second Admin");
  await page.locator('input[name="email"]').fill(colleague);
  const roleSelect = page.locator('select[name="initialRole"]');
  assert.deepEqual(await roleSelect.locator("option").allTextContents(), ["Choose role", "Tech Hub", "Creative Forge", "Salesperson", "Admin"]);
  await roleSelect.selectOption({label:"Admin"});
  await page.getByRole("button", { name: "Generate", exact: true }).click();
  const temporary = await page.locator('input[name="temporaryPassword"]').inputValue();
  assert(temporary.length >= 12);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByText("Waiting for the first password change.").waitFor();
  const created = await db.user.findFirstOrThrow({ where: { normalizedEmail: colleague } });
  const newAdmin = await activeMember(db, created.authSubject);
  assert.equal(newAdmin.assignments[0].role.name, "System administrator");
  assert.equal(newAdmin.assignments[0].scopeType, "org");
  await page.goto(origin + "/admin/users/new?mode=invite");
  await page.locator('input[name="name"]').fill("Team officer");
  await page.locator('input[name="email"]').fill("officer@example.invalid");
  await page.locator('select[name="initialRole"]').selectOption({ label: "Tech Hub" });
  await page.getByRole("button", { name: "Create invitation" }).click();
  await page.getByRole("heading", { name: "Team officer" }).waitFor();
  const officer = await db.user.findFirstOrThrow({
    where: { normalizedEmail: "officer@example.invalid" },
    include: { assignments: { include: { role: true } }, memberships: { include: { team: true } } },
  });
  assert.equal(officer.assignments[0].role.name, "Project officer");
  assert.equal(officer.assignments[0].scopeType, "team");
  assert.equal(officer.assignments[0].teamId, officer.memberships[0].teamId);
  assert.equal(officer.memberships[0].team.name, "Tech Hub");
  const staffPage = await browser.newPage();
  trackErrors(staffPage);
  staffPage.setDefaultTimeout(8000);
  try {
    const staffPost = (path, data) => staffPage.request.post(origin + "/api/auth/" + path, { ...options, data });
    await staffPage.goto(origin + "/login");
    await staffPage.locator("[name=email]").fill(colleague);
    await staffPage.locator("[name=password]").fill(temporary);
    await staffPage.locator("[name=password]").press("Enter");
    await staffPage.waitForURL("**/first-login");
    const blocked = await staffPage.request.get(origin + "/api/v1/me");
    assert.equal(blocked.status(), 403);
    assert((await blocked.text()).includes("PASSWORD_CHANGE_REQUIRED"));
    assert.equal((await staffPost("two-factor/enable", { password: temporary })).status(), 403);
    const replacePassword = async value => {
      await staffPage.locator("[name=password]").fill(value);
      await staffPage.locator("[name=confirm]").fill(value);
      await staffPage.locator("[name=confirm]").press("Enter");
    };
    await replacePassword(temporary);
    await staffPage.getByText(/Choose a password different/).waitFor();
    const permanent = randomBytes(22).toString("hex");
    await replacePassword(permanent);
    await staffPage.waitForURL("**/mfa*");
    assert.equal((await staffPost("first-password", { password: temporary })).status(), 403);
    await staffPost("sign-out", {});
    assert.equal((await staffPost("sign-in/email", {email: colleague,password: temporary})).status(), 401);
    assert((await staffPost("sign-in/email", {email: colleague,password: permanent})).ok());
    assert((await (await staffPage.request.get(origin + "/api/v1/me")).text()).includes("MFA_REQUIRED"));
    await staffPost("sign-out", {});
  } finally {
    await staffPage.close();
  }
  console.log("Additional admin, mandatory first password change and MFA gate passed");
  for (const route of ["admin/users", "admin/roles", "admin/audit", "profile/security"]) {
    await page.goto(origin + "/" + route);
    await page.locator("main h1").first().waitFor();
    assert.equal(await page.getByText("Unable to load this page").count(), 0);
  }
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.waitForURL("**/login");
  assert.equal((await page.request.get(origin + link)).status(), 404);
  assert.equal((await page.request.get(origin + "/api/v1/prospects")).status(), 401);
  const recover = async () => {
    assert.equal((await signIn(password)).ok(), true);
    assert.equal((await page.request.get(origin + "/api/v1/me")).status(), 401);
    return page.request.post(origin + "/api/auth/two-factor/verify-backup-code", {
      ...options,
      data: { code: recovery },
    });
  };
  assert.equal((await recover()).ok(), true);
  assert.equal((await page.request.get(origin + "/api/v1/me")).status(), 200);
  const testUser = await db.user.findFirstOrThrow({where:{normalizedEmail:email}});
  const salesRole = await db.role.findFirstOrThrow({
    where: {organizationId:testUser.organizationId, name:"Salesperson", isSystem:true},
  });
  const secondSeller = await db.user.findFirstOrThrow({
    where: {organizationId:testUser.organizationId, normalizedEmail:"sales@example.invalid"},
  });
  await db.userRoleAssignment.create({
    data:{organizationId:testUser.organizationId,userId:secondSeller.id,roleId:salesRole.id,scopeType:"org"},
  });
  const saleDate = oldOrder.effectiveAt;
  const otherAdmin = await db.user.findFirstOrThrow({
    where: {organizationId:testUser.organizationId, displayName:"catalog-admin"},
  });
  const product = await db.workRecord.findFirstOrThrow({
    where: {organizationId:testUser.organizationId, kind:"products"},
  });
  const serviceLine = {
    organizationId:testUser.organizationId, productId:product.id, unit:"each", position:1,
    sku:"SUB", description:"Service", discount:0, allocated:0, taxRate:0, tax:0,
  };
  await db.documentLine.createMany({
    data: [
      { ...serviceLine, documentId:oldOrder.id, intervalMonths:1, quantity:2, price:5000, net:10000, total:10000 },
      { ...serviceLine, documentId:oldOrder.id, position:2, sku:"SETUP", description:"Setup",
        quantity:1, price:115000, net:115000, total:115000 },
    ],
  });
  for (const [ownerId, name, amount] of [[secondSeller.id, "SECOND", "75000"], [otherAdmin.id, "ADMIN", "90000"]]) {
    const proposal = await db.workRecord.create({
      data: { ...priorSale, ownerId, createdBy:ownerId, kind:"quotes", status:"accepted", amount,
        title:"Direct "+name, number:"QT-"+name, createdAt:saleDate,
        fields:{salesChannel:"direct",customer:"Customer "+name} },
    });
    const sale = await db.workRecord.create({
      data: { ...priorSale, ownerId, kind:"orders", status:"confirmed", amount, title:name,
        number:"SO-"+name, sourceId:proposal.id, createdAt:saleDate, effectiveAt:saleDate },
    });
    await db.documentLine.create({
      data: { organizationId:sale.organizationId, documentId:sale.id, productId:product.id,
        position:1, sku:name, description:name, unit:"each", quantity:1, price:amount, discount:0,
        allocated:0, taxRate:0, net:amount, tax:0, total:amount, intervalMonths:12 },
    });
    const delivered = await db.workRecord.create({
      data:{...priorSale, kind:"projects", status:"closed", title:"Delivered",
        number:"PJ-"+name, sourceId:sale.id},
    });
    await db.recordEvent.create({
      data:{organizationId:delivered.organizationId,recordId:delivered.id,actorId:testUser.id,
        action:"closed",fromStatus:"active",toStatus:"closed",snapshot:{},version:1,occurredAt:saleDate},
    });
    const finance = {...priorSale, ownerId:testUser.id, title:name, effectiveAt:saleDate};
    const bill = await db.workRecord.create({
      data: {...finance, kind:"invoices", status:"issued", sourceId:sale.id, amount, number:"INV-"+name},
    });
    const paid = await db.workRecord.create({
      data: {...finance, kind:"payments", status:"posted", sourceId:bill.id, amount:"10000", number:"PAY-"+name},
    });
    await db.allocationEvent.create({
      data:{organizationId:testUser.organizationId, actorId:testUser.id, action:"posted",
        invoiceId:bill.id, paymentId:paid.id, effectiveAt:saleDate, amount:"10000"},
    });
    await db.workRecord.create({
      data: {...priorSale, ownerId, kind:"followups", status:"open", number:"FOL-"+name,
        title:name, sourceId:sale.id, fields:{type:"call"}, dueAt:saleDate, createdAt:saleDate},
    });
  }
  await page.goto(origin + "/dashboard?period=custom&from=2024-02-28&to=2024-02-28");
  const teamDashboard = page.locator("section").filter({has:page.getByRole("heading",{name:"Salesperson performance",exact:true})});
  await teamDashboard.getByRole("columnheader",{name:"Direct Business"}).waitFor();
  assert.deepEqual((await teamDashboard.getByRole("row").filter({hasText:secondSeller.displayName})
    .locator("td").allTextContents()).slice(1,3), ["1","1"]);
  const directTeam = page.locator("section").filter({has:page.getByRole("heading",{name:"Direct Business by salesperson"})});
  await teamDashboard.getByRole("row").filter({hasText:secondSeller.displayName}).locator('a[href^="/sales/direct-business"]').click();
  await directTeam.getByRole("link",{name:secondSeller.displayName}).waitFor();
  assert.equal(await sellerSearch.inputValue(),secondSeller.displayName);
  assert.equal(await directTeam.locator("tbody tr").count(),1);
  assert.deepEqual(await directTeam.locator("tbody td").allTextContents(),
    [secondSeller.displayName,"1","1","LKR 75,000.00","LKR 10,000.00","LKR 65,000.00"]);
  await page.getByRole("link",{name:"View all salespeople"}).click();
  await directTeam.getByRole("link",{name:"sales-one"}).waitFor();
  assert.equal(await directTeam.locator("tbody tr").count(),2);
  assert.deepEqual(await directTeam.locator("tr").filter({hasText:"sales-one"}).locator("td").allTextContents(),
    ["sales-one","0","0","LKR 0.00","LKR 0.00","LKR 0.00"]);
  await page.getByRole("heading",{name:"Direct proposals (1)"}).waitFor();
  const teamProposals = page.locator("section:visible").filter({
    has:page.getByRole("heading",{name:"Direct proposals (1)",exact:true}),
  });
  assert.deepEqual(await teamProposals.locator("tbody td:nth-child(2)").allTextContents(), ["Customer SECOND"]);
  assert.equal(new URL(page.url()).searchParams.get("from"),"2024-02-28");
  if (process.env.VISUAL_CHECK) await page.screenshot({path:".next/admin-direct.png",fullPage:true});
  await sellerSearch.fill("sales-one");
  await page.getByRole("option",{name:/sales-one/}).click();
  await page.getByRole("button",{name:"Apply",exact:true}).click();
  await page.getByRole("heading",{name:"Direct proposals (0)"}).waitFor();
  await page.goto(origin + "/sales/direct-business");
  await directTeam.getByRole("link",{name:"sales-one"}).waitFor();
  assert.equal(await directTeam.locator("tbody tr").count(),2);
  await page.goto(origin + "/dashboard?period=custom&from=2024-02-28&to=2024-02-28");
  const teamNav = page.getByRole("navigation", {name:"Salesperson dashboards"});
  const everyone = teamNav.getByRole("link", {name:"All salespeople (2)"});
  await everyone.waitFor();
  assert.equal(await teamNav.getByRole("link").count(), 3);
  await teamNav.getByRole("link",{name:secondSeller.displayName}).click();
  await page.waitForURL(url => url.pathname === "/dashboard/business-performance"
    && url.searchParams.get("seller") === secondSeller.id);
  await page.getByRole("heading", {name:"Sales Performance", exact:true}).waitFor();
  assert.equal(await sellerSearch.inputValue(), secondSeller.displayName);
  await everyone.click();
  await page.waitForURL(url => !url.searchParams.has("seller") && url.searchParams.get("from") === "2024-02-28");
  const business = page.getByRole("region", { name: "Business Performance" });
  const activities = business.getByRole("region", { name: "Sales Activities", exact:true });
  const performance = business.getByRole("region", { name: "Sales Performance", exact:true });
  await activities.waitFor();
  assert.equal(await page.locator(creditNoteLinks).count(), 0);
  assert.equal(await page.locator(adminSalesLinks).count(), 0);
  await performance.waitFor();
  assert.equal(await page.getByRole("combobox", { name: "Period", exact: true }).count(), 1);
  const activityTeam = page.locator("section").filter({has:page.getByRole("heading",{name:"Activity by salesperson"})});
  await activityTeam.getByRole("link", {name:"sales-one"}).waitFor();
  assert.equal(await sellerSearch.inputValue(), "All salespeople");
  assert.equal(await activityTeam.locator("tbody tr").count(), 2);
  const followupCharts = page.getByRole("region", { name: "Follow-up charts" });
  const directSales = page.getByRole("region", { name: "Direct Sales", exact:true });
  const directFigures = async () => {
    await directSales.waitFor();
    return directSales.locator(".metric strong").allTextContents();
  };
  assert.equal(await followupCharts.locator(".status-ring strong").first().innerText(), "1");
  assert.deepEqual(await directFigures(), ["1","LKR 75,000.00","LKR 10,000.00","LKR 65,000.00"]);
  assert.deepEqual(await directSales.locator(".monitor-bars strong").allTextContents(), ["0","1","0"]);
  assert.equal(await directSales.getByRole("link").getAttribute("href"),
    "/sales/direct-business?period=custom&from=2024-02-28&to=2024-02-28&seller=all");
  assert.deepEqual(await activityTeam.locator("tr").filter({hasText:secondSeller.displayName}).locator("td").allTextContents(),
    [secondSeller.displayName,"1","1","1","1","1","0","1"]);
  if (process.env.VISUAL_CHECK) await page.screenshot({path:".next/team-activity.png",fullPage:true});
  await db.workRecord.createMany({
    data: [
      { ...priorSale, kind:"renewals", number:"RN-ONE", title:"Hosting", status:"due",
        dueAt:oldOrder.effectiveAt, amount:"12000" },
      { ...priorSale, ownerId:secondSeller.id, kind:"renewals", number:"RN-TWO", title:"Support",
        status:"renewed", dueAt:oldOrder.effectiveAt, amount:"8000" },
      { ...priorSale, kind:"renewals", number:"RN-LATER", title:"Later", status:"upcoming",
        dueAt:new Date("2024-03-01T10:00:00Z"), amount:"5000" },
    ],
  });
  // Refresh both panels after inserting the renewal fixtures.
  await page.reload();
  const salesTeam = page.locator("section").filter({has:page.getByRole("heading",{name:"Sales by salesperson"})});
  await salesTeam.getByRole("link", {name:"sales-one"}).waitFor();
  assert.equal(await directSales.count(), 1);
  assert.equal(await salesTeam.locator("tr").filter({hasText:secondSeller.displayName}).locator("td").nth(1).innerText(),"1");
  const adminFigures = performance.locator(".dashboard-stats:visible strong");
  const paymentCards = page.getByRole("region", { name: "Order payment totals" });
  const paymentAmounts = async () => {
    await paymentCards.waitFor();
    return paymentCards.locator("strong").allTextContents();
  };
  assert.deepEqual(await paymentCards.locator(".metric > span").allTextContents(), [
    "Advances received", "Outstanding", "Full payments received",
  ]);
  assert.deepEqual(await paymentAmounts(), ["LKR 0.00", "LKR 190,000.00", "LKR 0.00"]);
  const subscriptionSection = page.locator("section:visible").filter({
    has:page.getByRole("heading",{name:"Subscriptions",exact:true}),
  });
  const subscriptionCells = async () => {
    await subscriptionSection.waitFor();
    return subscriptionSection.locator("tbody td").allTextContents();
  };
  assert.deepEqual(await subscriptionCells(), [
    "Monthly","2","LKR 10,000.00","LKR 10,000.00",
    "Yearly","1","LKR 75,000.00","LKR 6,250.00",
    "Total","3","LKR 85,000.00","LKR 16,250.00",
  ]);
  assert.equal(await subscriptionSection.getByRole("link").getAttribute("href"), "/contracts?owner=all");
  const renewalSection = page.locator("section:visible").filter({
    has:page.getByRole("heading",{name:"Renewals",exact:true}),
  });
  const renewalCells = () => renewalSection.locator("tbody td").allTextContents();
  assert.deepEqual(await renewalCells(), [
    "due","1","LKR 12,000.00","renewed","1","LKR 8,000.00","Total","2","LKR 20,000.00",
  ]);
  // Booked sales include the one-time setup charge as well as the subscription items.
  assert.deepEqual((await adminFigures.allTextContents()).slice(0,3), ["LKR 200,000.00","LKR 10,000.00","LKR 190,000.00"]);
  const projectRows = page.locator("section:visible").filter({
    has:page.getByRole("heading",{name:"Accepted and completed projects"}),
  }).locator("tbody tr");
  const teamProject = projectRows.filter({hasText:"PJ-SECOND"});
  assert.equal(await teamProject.locator("td").nth(1).innerText(), secondSeller.displayName);
  assert.equal(await projectRows.count(), 1, JSON.stringify(await projectRows.allTextContents()));
  assert.equal(await salesTeam.locator("tbody tr").count(), 2);
  // Stress the rendered tables without changing the sales fixtures or totals.
  const rosters = [activityTeam, salesTeam].map(section => section.locator(".table-wrap"));
  for (const roster of rosters) {
    await roster.evaluate(el => {
      const body = el.querySelector("tbody");
      for (let i = 0; i < 24; i++) {
        const row = body.rows[0].cloneNode(true);
        row.cells[0].querySelector("a").textContent = "Salesperson" + "LongName".repeat(5) + i;
        row.dataset.testRow = "true";
        body.append(row);
      }
    });
  }
  for (const width of [1920, 1400, 1024, 768, 360]) {
    await page.setViewportSize({width, height: 920});
    for (const roster of rosters) {
      assert(await roster.evaluate(el => {
        el.scrollTop = el.scrollHeight;
        const last = el.querySelector("tbody tr:last-child").getBoundingClientRect();
        return el.clientHeight <= 330 && el.scrollTop > 0 && el.scrollWidth <= el.clientWidth
          && last.bottom <= el.getBoundingClientRect().bottom + 1;
      }), "Salesperson list overflow at " + width);
    }
  }
  for (const roster of rosters) {
    await roster.evaluate(el => {
      el.querySelectorAll("[data-test-row]").forEach(row => row.remove());
      el.scrollTop = 0;
    });
  }
  await page.setViewportSize({width:1400, height:920});
  console.log("Large activity and sales rosters passed at five widths");
  if (process.env.VISUAL_CHECK) await page.screenshot({path:".next/team-sales.png",fullPage:true});
  const teamShortcuts = activities.getByRole("navigation",{name:"Sales Activities"});
  assert.deepEqual(await teamShortcuts.getByRole("link").evaluateAll(links => links.map(a=>a.getAttribute("href"))),
    ["/sales/prospects?owner=all","/sales/leads?owner=all","/quotes?owner=all","/orders/all?owner=all","/followups?seller=all"]);
  await salesTeam.getByRole("link",{name:secondSeller.displayName}).click();
  await page.waitForURL(url => url.searchParams.get("seller") === secondSeller.id);
  assert.equal(await sellerSearch.inputValue(),secondSeller.displayName);
  assert.equal(await salesTeam.locator("tbody tr").count(), 1);
  assert.equal(await activityTeam.locator("tbody tr").count(), 1);
  assert.equal(await teamNav.getByRole("link",{name:secondSeller.displayName}).getAttribute("aria-current"), "page");
  const sellerDetails = await browser.newPage({storageState:await page.context().storageState()});
  trackErrors(sellerDetails);
  try {
    const activityLinks = activities.locator(".monitor-bars").first();
    for (const name of ["Prospects","Leads","Quotes","Orders"]) {
      const url = await activityLinks.getByRole("link",{name,exact:true}).getAttribute("href");
      await sellerDetails.goto(origin + url);
      assert.equal(new URL(sellerDetails.url()).searchParams.get("from"), "2024-02-28");
      if (name === "Orders") {
        await sellerDetails.getByText(/SO-SECOND/).first().waitFor();
        assert.equal(await sellerDetails.getByText(/SO-ADMIN|SO-PRIOR/).count(), 0);
      } else {
        await sellerDetails.getByText("Salesperson · " + secondSeller.displayName).waitFor();
        if (name === "Quotes") {
          await sellerDetails.getByText(/QT-SECOND/).first().waitFor();
          assert.equal(await sellerDetails.getByText(/QT-ADMIN/).count(), 0);
        } else if (name === "Prospects") {
          assert.equal(await sellerDetails.locator(".prospect-sources strong").first().innerText(), "1");
          await sellerDetails.getByRole("link", {name:/Observation/}).click();
          await sellerDetails.waitForURL(url => url.searchParams.get("source") === "observation");
          assert.equal(new URL(sellerDetails.url()).searchParams.get("owner"), secondSeller.id);
        } else await sellerDetails.getByText("Total leads 1",{exact:true}).waitFor();
      }
    }
    const ownerLabel = "Salesperson · " + secondSeller.displayName;
    for (const path of ["/sales/prospects", "/sales/leads", "/sales/direct-business", "/quotes", "/orders/all"]) {
      await sellerDetails.goto(origin + path);
      const picker = sellerDetails.getByRole("combobox", { name: "Salesperson", exact: true });
      await picker.fill(secondSeller.displayName);
      await sellerDetails.getByRole("option").filter({hasText:secondSeller.normalizedEmail}).click();
      await picker.locator("xpath=ancestor::form").getByRole("button", {name:/^(Search|Apply)$/}).click();
      const key = path === "/sales/direct-business" ? "seller" : "owner";
      await sellerDetails.waitForURL(url => url.searchParams.get(key) === secondSeller.id);
      await picker.waitFor();
      if (path === "/sales/leads") assert.equal(await sellerDetails.locator(adminSalesLinks).count(), 0);
      assert.equal(await picker.inputValue(), secondSeller.displayName);
      if (key === "owner") await sellerDetails.getByText(ownerLabel,{exact:true}).waitFor();
      if (path === "/quotes" || path === "/orders/all") {
        await sellerDetails.getByText(path === "/quotes" ? /QT-SECOND/ : /SO-SECOND/).first().waitFor();
        assert.equal(await sellerDetails.getByText(/QT-ADMIN|SO-ADMIN/).count(), 0);
      }
    }
    console.log("Admin salesperson selection passed across all five sales lists");
    for (const [name, record] of [["Invoices","INV-SECOND"], ["Payments","PAY-SECOND"]]) {
      const url = await performance.getByRole("link",{name,exact:true}).getAttribute("href");
      await sellerDetails.goto(origin + url);
      await sellerDetails.getByText(ownerLabel,{exact:true}).waitFor();
      await sellerDetails.getByRole("link",{name:new RegExp(record)}).first().waitFor();
      assert.equal(await sellerDetails.getByText(/INV-ADMIN|PAY-ADMIN|INV-PRIOR/).count(), 0);
    }
    const paymentsReport = await performance.getByRole("link",{name:/^Net collections/}).getAttribute("href");
    await sellerDetails.goto(origin + paymentsReport);
    await sellerDetails.getByText(ownerLabel,{exact:true}).waitFor();
    assert.deepEqual(await sellerDetails.locator("tbody td:first-child").allTextContents(), ["PAY-SECOND"]);
    await sellerDetails.getByRole("button",{name:"Run report"}).click();
    await sellerDetails.waitForURL(url=>url.searchParams.get("owner")===secondSeller.id);
    assert.equal(await sellerDetails.locator("tbody tr").count(), 1);
    await sellerDetails.goto(origin + "/dashboard/business-performance?seller="+otherAdmin.id);
    await sellerDetails.getByRole("heading",{name:"Page unavailable"}).waitFor();
  } finally {
    await sellerDetails.close();
  }
  assert.deepEqual((await adminFigures.allTextContents()).slice(1,3), ["LKR 10,000.00","LKR 65,000.00"]);
  assert.deepEqual(await paymentAmounts(), ["LKR 0.00", "LKR 65,000.00", "LKR 0.00"]);
  assert.deepEqual(await subscriptionCells(), [
    "Yearly","1","LKR 75,000.00","LKR 6,250.00","Total","1","LKR 75,000.00","LKR 6,250.00",
  ]);
  assert.deepEqual(await renewalCells(), ["renewed","1","LKR 8,000.00","Total","1","LKR 8,000.00"]);
  await sellerSearch.fill("sales-one");
  await page.getByRole("option",{name:/sales-one/}).click();
  await page.getByRole("button",{name:"Apply",exact:true}).click();
  await page.waitForURL(url => url.searchParams.get("seller") === priorSale.ownerId);
  await salesTeam.getByRole("link", {name:"sales-one"}).waitFor();
  await salesTeam.getByRole("link", {name:secondSeller.displayName}).waitFor({state:"hidden"});
  assert.deepEqual((await adminFigures.allTextContents()).slice(0,3), ["LKR 125,000.00","LKR 0.00","LKR 125,000.00"]);
  assert.deepEqual(await paymentAmounts(), ["LKR 0.00", "LKR 125,000.00", "LKR 0.00"]);
  assert.equal(await teamProject.count(), 0);
  await page.setViewportSize({width:360,height:800});
  assert(await subscriptionSection.locator(".table-wrap").evaluate(el => el.scrollWidth <= el.clientWidth));
  if (process.env.VISUAL_CHECK) {
    await subscriptionSection.evaluate(el => el.scrollIntoView({block:"center"}));
    await subscriptionSection.screenshot({path:".next/subscriptions-mobile.png"});
  }
  assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  await business.getByRole("link",{name:"Sales Activities",exact:true}).click();
  await page.waitForURL(url => url.hash === "#sales-activities");
  await activityTeam.getByRole("link", {name:"sales-one"}).waitFor();
  assert.equal(await sellerSearch.inputValue(), "sales-one");
  assert.equal(await activityTeam.locator("tbody tr").count(), 1);
  assert.equal(await followupCharts.locator(".status-ring strong").first().innerText(), "0");
  assert.deepEqual(await directFigures(), ["0","LKR 0.00","LKR 0.00","LKR 0.00"]);
  await directSales.getByText("No direct orders for these proposals.").waitFor();
  assert.equal(await directSales.getByRole("link").getAttribute("href"),
    "/sales/direct-business?period=custom&from=2024-02-28&to=2024-02-28&seller="+priorSale.ownerId);
  assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  const categoryCounts = () => categories.locator("strong").evaluateAll(
    items => items.slice(0,4).map(item => item.textContent),
  );
  const adminOpen = await categoryCounts();
  await categories.getByRole("link", {name:/Payments/}).click();
  await page.waitForURL(url => url.pathname === "/followups" && url.searchParams.get("section") === "payments"
    && url.searchParams.get("seller") === priorSale.ownerId);
  await page.getByRole("link",{name:"Clear salesperson filter"}).waitFor();
  assert.deepEqual(await categoryCounts(), adminOpen);
  assert.equal(await page.locator("tbody:visible tr").filter({hasText:"FOL-SECOND"}).count(), 0);
  await page.setViewportSize({width:1400,height:920});
  console.log("Admin Business Performance totals, salesperson filters and mobile layout passed");
  const issuedCredit = await db.workRecord.create({
    data: { ...priorSale, kind:"credit-notes", status:"issued", number:"CR-PRINT", title:"Adjustment",
      amount:"20", sourceId:priorInvoice.id, effectiveAt:new Date(),
      fields:{invoiceNumber:priorInvoice.number, justification:"Service adjustment"} },
  });
  await page.goto(origin + "/credit-notes/" + issuedCredit.id + "/preview");
  await checkStationery();
  await page.getByText("Service adjustment",{exact:true}).waitFor();
  assert.equal(await previewAmount("Total"), "LKR 20.00");
  // Use the existing authenticated test user with only the Salesperson grant.
  await db.userRoleAssignment.updateMany({
    where:{userId:testUser.id, effectiveTo:null}, data:{effectiveTo:new Date()},
  });
  await db.userRoleAssignment.create({
    data:{organizationId:testUser.organizationId,userId:testUser.id,roleId:salesRole.id,scopeType:"org"},
  });
  await page.goto(origin + "/performance/evaluations");
  const ranking = page.getByRole("region", { name: "Sales ranking" });
  const ranked = ranking.getByRole("listitem");
  await ranked.first().waitFor();
  assert.equal(await ranked.count(), 3);
  await ranked.first().getByText("sales-one").waitFor();
  await ranked.nth(1).getByText(secondSeller.displayName).waitFor();
  await ranked.nth(1).getByText("LKR 75,000.00").waitFor();
  await ranked.last().getByText("(You)").waitFor();
  assert.equal(await ranked.last().locator("img.staff-photo").getAttribute("src"), photoSrc);
  assert.equal(await ranking.getByRole("link").count(), 4);
  await page.setViewportSize({width:360,height:780});
  assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  if (process.env.VISUAL_CHECK) await page.screenshot({path:".next/ranking.png"});
  await ranking.getByRole("link", { name: "This month" }).click();
  await ranking.locator('a[aria-current]').filter({hasText:"This month"}).waitFor();
  await ranked.filter({hasText:secondSeller.displayName}).getByText("LKR 0.00").waitFor();
  await page.setViewportSize({width:1400,height:920});
  console.log("Shared sales ranking, period selection and mobile layout passed");
  await page.goto(origin+"/dashboard");
  await page.locator("main h1").first().waitFor();
  await businessButton.click();
  await business.waitFor();
  await activities.getByRole("heading", { name: "Prospects by source" }).waitFor();
  await performance.getByRole("heading", { name: "Introduced sales" }).waitFor();
  if (process.env.VISUAL_CHECK) await page.screenshot({ path: ".next/business-desktop.png" });
  const shortcuts = page.getByRole("navigation", { name: "Sales Activities" });
  await shortcuts.waitFor();
  assert.equal(await teamNav.count(), 0);
  const openFollowupsHeading = page.getByRole("heading", { name: "Open follow-ups", exact: true });
  for (const width of [360, 768, 1024, 1400]) {
    await page.setViewportSize({ width, height: 920 });
    if (process.env.VISUAL_CHECK) await business.screenshot({path: ".next/columns-" + width + ".png"});
    const left = await activities.boundingBox();
    const right = await performance.boundingBox();
    if (width === 360) assert(left.y + left.height < right.y);
    else assert(left.y === right.y && left.x + left.width < right.x);
    assert(await business.evaluate(el => el.scrollWidth <= el.clientWidth), "Overflow at " + width);
    assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
    const heading = await openFollowupsHeading.evaluate(element => ({
      size: parseFloat(getComputedStyle(element).fontSize),
      right: element.getBoundingClientRect().right,
    }));
    assert(heading.size >= (width === 1400 ? 24 : 22));
    assert(heading.right <= width);
    const charts = await page.getByRole("region", { name: "Follow-up charts" }).boundingBox();
    const buttons = await shortcuts.boundingBox();
    const followups = await openFollowupsHeading.boundingBox();
    assert(charts.y + charts.height <= buttons.y);
    assert(buttons.y + buttons.height <= followups.y);
    const shortcutRows = await shortcuts.getByRole("link").evaluateAll(links => links.map(link => {
      const { top, height, right } = link.getBoundingClientRect();
      return { top, height, right, fits: link.scrollWidth <= link.clientWidth };
    }));
    assert(shortcutRows.every(link => link.height >= 60 && link.right <= width && link.fits));
    assert.equal(new Set(shortcutRows.map(link => link.top)).size, width === 1400 ? 1 : 3);
    if (process.env.VISUAL_CHECK) {
      await shortcuts.screenshot({ path: ".next/activity-shortcuts-" + width + ".png" });
      await openFollowupsHeading.locator("..").screenshot({ path: ".next/open-followups-" + width + ".png" });
    }
  }
  assert.deepEqual(await categories.getByRole("link").evaluateAll(links =>
    links.map(link => [link.querySelector("span").textContent, link.getAttribute("href")])), [
    ["Prospecting", "/followups?section=prospecting"],
    ["Leads", "/followups?section=leads"],
    ["Quotations", "/followups?section=quotations"],
    ["Payments", "/followups?section=payments"],
  ]);
  assert.equal(await sellerSearch.count(), 0);
  assert.equal(await activityTeam.count(), 0);
  assert.deepEqual(
    await shortcuts.getByRole("link").evaluateAll(links =>
      links.map(link => [link.textContent, link.getAttribute("href")]),
    ),
    [
      ["Prospects", "/sales/prospects"],
      ["Leads", "/sales/leads"],
      ["Quotes", "/quotes"],
      ["Invoices", "/orders"],
      ["Follow-ups", "/followups"],
    ],
  );
  const activityBars = activities.locator(".monitor-bars:visible").first();
  assert.deepEqual(await activityBars.getByRole("link").allTextContents(),
    ["Prospects", "Leads", "Quotes", "Invoices", "Follow-ups", "Activities"]);
  await page.getByRole("heading", { name: "Leads by stage" }).waitFor();
  assert.equal(await activities.getByRole("heading", { name: "Introduced sales" }).count(), 0);
  await performance.getByRole("link", { name: /^Booked sales/ }).waitFor();
  assert.equal(await performance.locator(".status-ring:visible").count(), 2);
  assert.equal(await performance.locator(".monitor-bars:visible").count(), 1);
  assert.equal(await performance.locator(".monitor-bars:visible strong").count(), 3);
  assert.equal(await performance.getByRole("region", {name:"Prospects by source"}).count(), 0);
  await page.getByRole("heading", { name: "Accepted and completed projects" }).waitFor();
  await page.setViewportSize({ width: 360, height: 800 });
  assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  await business.getByRole("link", {name:"Sales Performance",exact:true}).click();
  await page.waitForURL(url => url.hash === "#sales-performance");
  if (process.env.VISUAL_CHECK) await page.screenshot({ path: ".next/business-mobile.png" });
  await page.locator("main").getByRole("link", { name: "Dashboard", exact: true }).click();
  await page.waitForURL(origin + "/dashboard");
  await page.setViewportSize({ width: 1400, height: 920 });
  console.log("Salesperson Business Performance dashboard passed");
  await page.goto(origin + "/dashboard");
  await page.locator("main h1").first().waitFor();
  const dashboardSelect = name => page.getByRole("combobox",{name,exact:true});
  const myProgress = page.getByRole("region", {name:"My progress"});
  await myProgress.getByText("No target assigned for this period.").waitFor();
  assert.equal(await myProgress.getByText("Not set").count(), 2);
  assert.equal(await dashboardSelect("Prospect status").count(), 1, await page.locator("main").innerText());
  await dashboardSelect("Prospect status").selectOption("converted");
  await dashboardSelect("Quotation status").selectOption("sent");
  await dashboardSelect("Order status").selectOption("completed");
  await page.getByLabel("Follow-up category").selectOption("payments");
  await page.getByLabel("Recent record type").selectOption("prospects");
  await page.getByLabel("Search recent records").fill(prospect.number);
  await page.getByRole("button",{name:"Apply",exact:true}).click();
  await page.waitForURL(/prospects=converted/);
  await page.getByRole("link",{name:"View payments follow-ups"}).waitFor();
  const deadlines = page.getByRole("navigation",{name:"Follow-up deadlines"});
  await deadlines.getByRole("link",{name:/Due today/}).click();
  await page.waitForURL(/due=today#open-tasks/);
  assert.equal(await page.locator('select[name="category"]').inputValue(),"payments");
  assert.equal(await page.locator('select[name="due"]').inputValue(),"today");
  await page.setViewportSize({width:360,height:800});
  assert(await page.evaluate(()=>document.body.scrollWidth<=innerWidth));
  if(process.env.VISUAL_CHECK) await page.screenshot({path:".next/tasks-mobile.png"});
  await page.setViewportSize({width:1400,height:920});
  await page.locator('a[href="/sales/prospects/'+prospect.id+'"]').waitFor();
  await page.getByText("No matching orders in this period.").waitFor();
  await page.locator(".dashboard-stats a").filter({hasText:"Prospects"}).click();
  await page.waitForURL(/sales\/prospects\?from=.*to=.*status=converted/);
  await page.locator('tbody a[href="/sales/prospects/'+prospect.id+'"]').waitFor();
  await page.getByRole("columnheader", { name: "Days in system" }).waitFor();
  const prospectRow = page.locator("tbody tr").filter({ hasText: prospect.number });
  const timer = prospectRow.getByRole("timer");
  assert.equal(await timer.locator("strong").innerText(), "0 days");
  const clock = timer.locator("span");
  const initialTime = await clock.innerText();
  assert.match(initialTime, /^\d{2}:\d{2}:\d{2}$/);
  await page.waitForFunction(
    ([element, first]) => element.textContent !== first,
    [await clock.elementHandle(), initialTime],
  );
  await page.goto(origin+"/dashboard?record=orders&search=SO-PRIOR&seller="+priorSale.ownerId);
  await page.getByText("No recent records.").waitFor();
  await page.getByRole("button",{name:"Reset",exact:true}).click();
  await page.waitForURL(url=>url.pathname==="/dashboard" && !url.search);
  assert.equal(await dashboardSelect("Order status").inputValue(),"");
  console.log("Salesperson dashboard filters, search, record isolation and reset passed");
  await page.goto(origin+"/orders");
  await page.getByRole("heading",{name:"Invoices",exact:true}).waitFor();
  await page.locator('aside a[href="/orders"][title="Invoices"]').waitFor({state:"attached"});
  assert.equal(await orderStaff.count(),0);
  await page.goto(origin+"/orders/staff/"+priorSale.ownerId);
  assert.equal(await page.getByRole("heading",{name:/Orders .*sales-one/}).count(),0);
  assert.equal(await page.locator("main tbody tr").count(),0);
  await page.goto(origin + "/sales/leads");
  await page.getByRole("heading", { name: "Leads", exact: true }).waitFor();
  assert.equal(await page.locator('a[href="/sales/pipeline"], a[href="/sales/activities"]').count(), 0);
  for (const path of ["/sales/pipeline", "/sales/activities/staff/" + priorSale.ownerId]) {
    await page.goto(origin + path);
    await page.getByRole("heading", { name: "Page unavailable" }).waitFor();
  }
  const sold = await db.workRecord.create({
    data: { ...priorSale, ownerId:testUser.id, kind:"orders", status:"completed",
      title:"My sale", number:"SO-PERSONAL", effectiveAt:oldOrder.effectiveAt, amount:"175000",
      fields:{ advanceReceipt:"PAY-ADVANCE" } },
  });
  const fullyPaid = await db.workRecord.create({
    data: { ...priorSale, ownerId:testUser.id, kind:"orders", status:"completed",
      title:"Fully paid sale", number:"SO-FULL", effectiveAt:oldOrder.effectiveAt, amount:"25000" },
  });
  for (const [order, number, amount] of [[sold, "PAY-ADVANCE", "50000"], [fullyPaid, "PAY-FULL", "25000"]]) {
    const invoice = await db.workRecord.create({
      data: { ...priorSale, kind:"invoices", status:"issued", title:"Finance invoice",
        sourceId:order.id, number:"INV-"+number, amount:order.amount, effectiveAt:new Date() },
    });
    const payment = await db.workRecord.create({
      data: { ...priorSale, kind:"payments", status:"posted", title:"Payment",
        sourceId:invoice.id, number, amount, effectiveAt:new Date() },
    });
    await db.allocationEvent.create({
      data: { organizationId:order.organizationId, actorId:priorSale.ownerId,
        invoiceId:invoice.id, paymentId:payment.id, action:"posted", amount },
    });
  }
  const targetMonth = Temporal.Now.plainDateISO("Asia/Colombo").with({day:1});
  const nextMonth = targetMonth.add({months:1}).toString();
  const paymentTarget = {
    ...priorSale, ownerId:testUser.id, kind:"targets", amount:"60000",
    title:"Monthly collections", number:"TG-PERSONAL", status:"published",
    dueAt:new Date(nextMonth+"T00:00:00+05:30"),
    fields:{metric:"payments", start:targetMonth.toString(), due:nextMonth, amount:"60000", goal:"90000"},
  };
  const publishedTarget = await db.workRecord.create({data:paymentTarget});
  await db.workRecord.create({
    data:{...paymentTarget, number:"TG-DRAFT", status:"draft", title:"Unpublished"},
  });
  const privateTarget = await db.workRecord.create({
    data:{...paymentTarget, number:"TG-PRIVATE", ownerId:priorSale.ownerId, title:"Other seller"},
  });
  await page.goto(origin+"/dashboard?period=month&target="+privateTarget.id);
  await myProgress.getByText(/Monthly collections/).waitFor();
  assert.deepEqual(await myProgress.locator("strong").allTextContents(),
    ["LKR 60,000.00", "LKR 75,000.00", "LKR 90,000.00"]);
  await myProgress.getByText("LKR 15,000.00 to go").waitFor();
  await myProgress.getByText("125.00% of target").waitFor();
  assert.equal(await myProgress.getByRole("progressbar").getAttribute("aria-valuenow"), "100");
  assert.equal(await myProgress.getByRole("combobox").count(), 0);
  const savedTarget = await db.workRecord.create({
    data:{...paymentTarget, number:"TG-FINAL", title:"Past target", status:"locked",
      dueAt:new Date("2024-01-01T00:00:00+05:30"), amount:"100000",
      fields:{metric:"orders", start:"2023-12-01", due:"2024-01-01", amount:"100000",
        actual:"85000", attainment:"85.00%"}},
  });
  const targetPeriod = "period=custom&from=2023-12-01&to="+targetMonth.toString();
  await page.goto(origin+"/dashboard?"+targetPeriod+"&target="+publishedTarget.id);
  await myProgress.waitFor();
  assert.equal(await myProgress.locator("option").count(), 2, await myProgress.innerText());
  for (const width of [1400, 360]) {
    await page.setViewportSize({width,height:920});
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    if (process.env.VISUAL_CHECK) await myProgress.screenshot({path:".next/target-"+width+".png"});
  }
  await myProgress.getByRole("combobox").selectOption(savedTarget.id);
  await myProgress.getByRole("button",{name:"View",exact:true}).click();
  await page.waitForURL(url=>url.searchParams.get("target")===savedTarget.id);
  assert.equal(new URL(page.url()).searchParams.get("from"), "2023-12-01");
  await myProgress.getByText(/Final/).waitFor();
  assert.deepEqual(await myProgress.locator("strong").allTextContents(),
    ["LKR 100,000.00", "LKR 85,000.00", "Not set"]);
  await page.setViewportSize({width:1400,height:920});
  console.log("Salesperson progress, payment attribution, target selection, privacy and locked totals passed");
  for (const order of [sold, oldOrder]) {
    const project = await db.workRecord.create({
      data:{...priorSale, kind:"projects", status:"closed", title:"Delivered",
        number:"PJ-"+order.number, sourceId:order.id},
    });
    await db.recordEvent.create({
      data:{organizationId:project.organizationId,recordId:project.id,actorId:priorSale.ownerId,
        action:"closed",fromStatus:"active",toStatus:"closed",snapshot:{},version:1,
        occurredAt:oldOrder.effectiveAt},
    });
  }
  const cancelledSale = await db.workRecord.create({
    data:{...priorSale, ownerId:testUser.id, kind:"orders", status:"cancelled", amount:"30000",
      number:"SO-CANCELLED-TEST", title:"Cancelled sale", effectiveAt:oldOrder.effectiveAt},
  });
  await db.documentLine.create({
    data:{...serviceLine, documentId:cancelledSale.id, intervalMonths:3, quantity:1,
      price:30000, net:30000, total:30000},
  });
  await page.goto(origin+"/dashboard?period=custom&from=2024-02-28&to=2024-02-28&seller="+priorSale.ownerId);
  assert.equal(await totalSalesCard.locator("strong").innerText(), "LKR 200,000.00");
  assert.equal(await page.getByText(/win rate|booked sales/i).count(), 0);
  console.log("Dashboard total sales, date range, cancelled orders and seller isolation passed");
  await page.goto(origin+"/dashboard/business-performance?view=performance&seller="+priorSale.ownerId);
  await page.locator('select[name="period"]').selectOption("custom");
  for (const field of ["from","to"]) await page.locator('input[name="'+field+'"]').fill("2024-02-28");
  await page.getByLabel("Project milestone").selectOption("completed");
  await page.getByRole("button",{name:"Apply",exact:true}).click();
  await page.getByText(/PJ-SO-PERSONAL/).waitFor();
  assert.deepEqual(await paymentAmounts(), ["LKR 50,000.00", "LKR 125,000.00", "LKR 25,000.00"]);
  await renewalSection.getByText("No renewals due in this period.").waitFor();
  await subscriptionSection.getByText("No subscriptions sold in this period.").waitFor();
  assert.equal(await subscriptionSection.getByRole("link").count(), 0);
  assert.deepEqual(await paymentCards.locator("small").allTextContents(), [
    "1 order with an advance", "1 order with a balance due", "1 order paid in full, including advances",
  ]);
  for (const width of [360, 1400]) {
    await page.setViewportSize({ width, height: 920 });
    assert(await paymentCards.evaluate(el => el.scrollWidth <= el.clientWidth));
    if (process.env.VISUAL_CHECK) await paymentCards.screenshot({ path: ".next/payment-cards-" + width + ".png" });
  }
  console.log("Order payment cards, salesperson filters and totals passed");
  assert.equal(await salesTeam.count(), 0);
  assert.equal(await teamProject.count(), 0);
  assert.equal(await page.getByText(/PJ-SO-PRIOR/).count(),0);
  assert.equal(await page.locator(".monitor-bars:visible").last().locator("strong").last().textContent(),"LKR 125,000.00");
  assert.equal(await page.getByRole("heading", { name: "Order payments", exact: true }).count(), 0);
  await activities.getByRole("heading", {name:"Sales Activities", exact:true}).waitFor();
  assert.equal(await paymentCards.count(), 1);
  assert.equal(await subscriptionSection.count(), 1);
  assert.equal(new URL(page.url()).searchParams.get("from"), "2024-02-28");
  const sourceChart = page.getByRole("region", { name: "Prospects by source" });
  const lifetimeProspects = await db.workRecord.count({
    where: { organizationId: testUser.organizationId, kind: "prospects", ownerId: testUser.id },
  });
  assert(lifetimeProspects > 0);
  assert.equal(await sourceChart.locator(".prospect-total").textContent(),
    "All-time total " + lifetimeProspects.toLocaleString("en"));
  assert.equal(await sourceChart.locator(".prospect-center b").textContent(),
    lifetimeProspects.toLocaleString("en"));
  const slices = await sourceChart.locator(".prospect-legend strong").allTextContents();
  assert.equal(slices.length, 4);
  assert.equal(slices.reduce((sum, value) => sum + Number(value), 0), lifetimeProspects);
  assert.deepEqual(await directFigures(), ["0","LKR 0.00","LKR 0.00","LKR 0.00"]);
  await followupCharts.getByText("No follow-ups created in this period.").waitFor();
  await activityBars.getByRole("link",{name:"Activities"}).click();
  await page.getByRole("heading",{name:"My activity history"}).waitFor();
  console.log("Personal sales, project milestones and seller isolation passed");
  const olderProspect = await db.workRecord.create({
    data: { ...priorSale, ownerId: testUser.id, kind: "prospects", status: "new",
      title: "Father Older prospect", number: "PS-OLDER", createdAt: new Date(Date.now() - 5 * 86400000),
      fields: { salutation: "Father", priority: "normal", source: "other" } },
  });
  await page.goto(origin + "/sales/prospects/" + olderProspect.id + "/edit");
  assert.equal(await prospectTitle.inputValue(), "");
  assert.equal(await page.getByRole("textbox", { name: "Person or company" }).inputValue(), olderProspect.title);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("heading", { name: olderProspect.title, exact: true }).waitFor();
  await page.goto(origin + "/sales/prospects?q=PS-OLDER&period=all");
  await page.getByRole("timer").getByText("5 days", { exact: true }).waitFor();
  const sourceNames = ["Observation", "Referral", "Contact"];
  await db.workRecord.createMany({
    data: [...sourceNames, "Other"].map(name => ({
      ...priorSale, ownerId:testUser.id, kind:"prospects", status:"new",
      title:"Source test "+name, number:"PS-SRC-"+name,
      fields:{source:name.toLowerCase(),priority:name==="Referral"?"high":"normal"},
    })),
  });
  await page.goto(origin + "/sales/prospects?q=PS-SRC");
  const sourceNav = page.getByRole("navigation", {name:"Prospect sources"});
  await sourceNav.waitFor();
  assert.deepEqual(await sourceNav.locator("strong").allTextContents(), ["4", "1", "1", "1", "0"]);
  assert.equal(await sourceChart.locator(".prospect-total").textContent(), "Total 3");
  assert.deepEqual(await sourceChart.locator("strong").allTextContents(), ["1", "1", "1"]);
  assert.equal(await sourceChart.getByText("33.3%", { exact:true }).count(), 3);
  for (const name of sourceNames) {
    await sourceNav.getByRole("link", {name:new RegExp(name)}).click();
    await page.getByRole("heading", {name:name+" prospects"}).waitFor();
    assert.deepEqual(await sourceChart.locator("strong").allTextContents(), ["1", "1", "1"]);
    assert.equal(await page.locator("tbody:visible tr").count(), 1);
    await page.getByRole("link", {name:new RegExp("PS-SRC-"+name)}).waitFor();
  }
  await page.setViewportSize({ width: 360, height: 800 });
  assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  if (process.env.VISUAL_CHECK) await page.screenshot({path:".next/prospect-cards.png"});
  await sourceNav.getByRole("link", {name:/Total Prospects 4/}).click();
  await page.waitForURL(origin + "/sales/prospects?q=PS-SRC");
  await page.locator("tbody:visible tr").nth(3).waitFor();
  const prospectFilters = page.getByRole("form", {name:"Prospect filters"});
  assert.equal(await prospectFilters.locator("[name=period]").inputValue(), "month");
  await prospectFilters.locator("[name=period]").selectOption("today");
  await prospectFilters.locator("[name=priority]").selectOption("high");
  await prospectFilters.locator("[name=status]").selectOption("new");
  await prospectFilters.getByRole("button", { name:"Apply" }).click();
  await sourceNav.getByRole("link", { name:/Total Prospects 1/ }).waitFor();
  assert.deepEqual(await sourceChart.locator("strong").allTextContents(), ["0","1","0"]);
  await sourceNav.getByRole("link", { name:/Referral/ }).click();
  await page.getByRole("heading", {name:"Referral prospects"}).waitFor();
  assert.equal(await prospectFilters.locator("[name=priority]").inputValue(), "high");
  assert.equal(await page.locator("tbody:visible tr").count(), 1);
  await prospectFilters.getByRole("link", {name:"Reset"}).click();
  await page.waitForURL(origin+"/sales/prospects");
  assert.equal(await prospectFilters.locator("[name=period]").inputValue(), "month");
  console.log("Prospect source cards and filtered lists passed");
  await db.workRecord.createMany({
    data: [["Upcoming", 2, "open"], ["Late", -2, "in_progress"], ["Done", -1, "completed"]]
      .map(([title, days, status]) => ({
        ...priorSale, ownerId: testUser.id, kind: "followups", status, sourceId: prospect.id,
        number: "FOL-TEST-" + title, title, fields: { type: "call" }, createdAt: oldOrder.effectiveAt,
        dueAt: new Date(Date.now() + days * 86400000),
      })),
  });
  await page.goto(origin + "/followups?section=prospecting");
  const dueForm = page.getByRole("form", {name:"Follow-up dates"});
  const taskRow = name => page.locator("tbody:visible tr").filter({hasText:"FOL-TEST-" + name});
  await categories.waitFor();
  assert.equal(await taskRow("Upcoming").count(), 0);
  await categories.getByRole("link", {name:/Leads/}).click();
  const liveTimer = taskRow("Upcoming").getByRole("timer");
  await liveTimer.waitFor();
  const initialCountdown = await liveTimer.innerText();
  await page.waitForFunction(([el, text]) => el.innerText !== text, [await liveTimer.elementHandle(), initialCountdown]);
  assert.match(await taskRow("Late").getByRole("timer").innerText(), /Overdue/);
  assert.equal(await taskRow("Done").getByRole("timer").count(), 0);
  const upcoming = taskRow("Upcoming");
  assert.equal(await upcoming.locator('td[data-label="Customer name"]').innerText(), "Test customer");
  assert.equal(await upcoming.getByRole("link",{name:/^Call /}).getAttribute("href"), "tel:+12025550148");
  for (const note of ["Customer asked for a callback", "Confirmed a meeting for Friday"]) {
    await saveInlineNote(upcoming, note);
    assert.equal(await taskRow("Late").getByText(note).count(), 0);
  }
  await page.reload();
  await upcoming.getByText("Confirmed a meeting for Friday").waitFor();
  assert.equal(await db.comment.count({where:{record:{number:"FOL-TEST-Upcoming"}}}), 2);
  console.log("Follow-up notes saved without changing the selected list");
  assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  assert(await liveTimer.evaluate(el => el.getBoundingClientRect().right <= innerWidth));
  if (process.env.VISUAL_CHECK) await page.locator(".followup-records").screenshot({path:".next/followup-dates.png"});
  for (const [period, included, excluded] of [["next7","Upcoming","Late"],["overdue","Late","Upcoming"]]) {
    await dueForm.locator("select").selectOption(period);
    await dueForm.getByRole("button", {name:"Apply"}).click();
    await page.waitForURL(url => url.searchParams.get("period") === period);
    await taskRow(included).waitFor();
    assert.equal(await taskRow(excluded).count(), 0);
    assert.equal(await taskRow("Done").count(), 0);
  }
  await categories.getByRole("link", {name:/Prospecting/}).click();
  await page.waitForURL(url => url.searchParams.get("section") === "prospecting" && url.searchParams.get("period") === "overdue");
  assert.equal(await taskRow("Late").count(), 0);
  console.log("Follow-up countdown, overdue and due filters passed");
  await db.workRecord.create({
    data: { ...priorSale, kind: "followups", status: "open", sourceId: oldOrder.id,
      number: "FOL-OTHER", title: "Another seller", fields: {type:"payment reminder"},
      createdAt: oldOrder.effectiveAt, dueAt: new Date() },
  });
  await page.goto(origin + "/dashboard/business-performance?view=activity&period=custom&from=2024-02-28&to=2024-02-28");
  await followupCharts.getByRole("heading", { name: "Follow-up status" }).waitFor();
  assert.deepEqual(await followupCharts.locator(".status-ring strong").allTextContents(), ["3","1","1","1"]);
  assert.deepEqual(await followupCharts.locator(".monitor-bars strong").allTextContents(), ["0","3","0","0","0"]);
  assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  if (process.env.VISUAL_CHECK) await followupCharts.screenshot({path:".next/followup-charts.png"});
  const openCounts = await categoryCounts();
  assert(parseInt(openCounts[1], 10) >= 2);
  if (process.env.VISUAL_CHECK) await categories.screenshot({path:".next/open-categories.png"});
  await categories.getByRole("link", {name:/Leads/}).click();
  await page.waitForURL("**/followups?section=leads");
  await taskRow("Upcoming").waitFor();
  assert.deepEqual(await categoryCounts(), openCounts);
  console.log("Follow-up charts, converted prospects, date range and seller isolation passed");
  await page.setViewportSize({width:1400,height:920});
  const pipelineCount = () => db.workRecord.count({
    where:{organizationId:testUser.organizationId,kind:{in:["prospects","leads"]}},
  });
  const initialPipeline = await pipelineCount();
  const pipelineCards = async () => Promise.all(["Prospects","Leads"].map(async label =>
    Number(await dashboardCards.filter({has:page.getByText(label,{exact:true})}).locator("strong").innerText())
  ));
  await page.goto(origin+"/dashboard");
  const baseline = await pipelineCards();
  const withTwoSales = baseline.map(value => value + 2);
  const directMenu = page.getByRole("navigation",{name:"Workspace"}).getByRole("link",{name:"Direct Business",exact:true});
  await directMenu.click();
  await page.getByRole("heading",{name:"Direct proposals (0)"}).waitFor();
  assert.equal(await directTeam.count(),0);
  assert.equal(await sellerSearch.count(),0);
  const service = await db.workRecord.findFirstOrThrow({
    where:{organizationId:testUser.organizationId,kind:"products",status:"published",title:"Monthly service"},
  });
  const directCustomerName = "Walk-in Sales Test";
  const directBusinessName = "Harbour Office Supplies";
  const customerNotes = ["Call after 2 pm.\nAsk for the office manager.", "Prefers email for renewals."];
  const { timezone: quoteZone } = await db.organization.findUniqueOrThrow({
    where: { id: testUser.organizationId }, select: { timezone: true },
  });
  const quoteToday = Temporal.Now.plainDateISO(quoteZone);
  const defaultValidity = quoteToday.add({ days: 30 }).toString();
  const customValidity = quoteToday.add({ days: 10 }).toString();
  let buyerId;
  for (const repeat of [false, true]) {
    await page.getByRole("link",{name:"New proposal",exact:true}).click();
    const proposal = page.locator("form").filter({has:page.getByRole("button",{name:"Save proposal"})});
    await proposal.waitFor();
    assert.equal(await proposal.locator('[name="sourceId"]').count(), 0);
    assert.equal(await proposal.getByLabel("Valid until").inputValue(), defaultValidity);
    assert.match(await proposal.getByLabel("Terms and scope").inputValue(), /additional work/);
    const customerNote = proposal.getByLabel("Customer note", {exact:true});
    if (repeat) {
      await customerNote.fill("Unrelated draft");
      await proposal.locator('[name="customerId"]').selectOption(buyerId);
      assert.equal(await customerNote.inputValue(), "");
      assert.equal(await proposal.locator('[name="customerName"]').count(), 0);
      assert.equal(await proposal.locator('[name="businessName"]').count(), 0);
    } else {
      assert.equal(await proposal.getByLabel("Customer type").count(), 0);
      const business = proposal.getByLabel("Business name", { exact:true });
      assert.equal(await business.evaluate(el => el.tagName), "TEXTAREA");
      await business.fill(directBusinessName);
      await proposal.getByLabel("Customer name").fill(directCustomerName);
      await proposal.getByLabel("Phone").fill("+1 202 555 0175");
      await proposal.getByLabel("Email").fill("walkin@example.invalid");
    }
    const title = repeat ? "Repeat order" : "Direct service";
    await customerNote.fill(customerNotes[repeat ? 1 : 0]);
    await proposal.getByLabel("Notes", {exact:true}).fill("Proposal only");
    await proposal.getByLabel("Proposal title").fill(title);
    if (!repeat) await proposal.locator('[name="advance"]').fill("25");
    await proposal.locator('[name="due"]').fill(customValidity);
    await proposal.locator('[name="terms"]').fill("Service and setup");
    await proposal.locator('[name="product"]').selectOption(service.id);
    if (process.env.VISUAL_CHECK && !repeat) await page.screenshot({path:".next/direct-proposal.png",fullPage:true});
    await proposal.getByRole("button",{name:"Save proposal"}).click();
    await page.waitForURL(url => /^\/quotes\/[a-f0-9-]+$/.test(url.pathname));
    const saved = await db.workRecord.findUniqueOrThrow({where:{id:new URL(page.url()).pathname.split("/").pop()}});
    assert.equal(saved.sourceId, null);
    assert.equal(saved.fields.due, customValidity);
    assert.equal(saved.fields.terms, "Service and setup");
    assert.equal(saved.fields.salesChannel, "direct");
    assert.equal(saved.fields.customer, directCustomerName);
    assert.equal(saved.fields.customerBusinessName, directBusinessName);
    assert.equal(saved.fields.notes, "Proposal only");
    assert.equal(saved.fields.customerNote, undefined);
    const savedBuyer = await db.workRecord.findUniqueOrThrow({where:{id:saved.customerId}});
    assert.equal(savedBuyer.fields.notes, repeat ? customerNotes.join("\n\n") : customerNotes[0]);
    await page.locator("dd").filter({hasText:directBusinessName}).waitFor();
    if (repeat) assert.equal(saved.customerId, buyerId);
    buyerId = saved.customerId;
    await page.locator("summary").filter({hasText:"Record customer acceptance"}).click();
    await page.getByLabel("Customer name, confirmation date and reference").fill("Walk-in confirmation");
    await page.getByRole("button",{name:"Record customer acceptance"}).click();
    await page.waitForURL(url => /^\/orders\/[a-f0-9-]+$/.test(url.pathname));
    const order = await db.workRecord.findUniqueOrThrow({where:{id:new URL(page.url()).pathname.split("/").pop()}});
    assert.equal(order.ownerId,testUser.id);
    assert.equal(order.customerId,buyerId);
    assert.equal(order.sourceId,saved.id);
    assert.equal(order.fields.customerNote, undefined);
    const recurringLine = await db.documentLine.findFirstOrThrow({where:{documentId:order.id, productId:service.id}});
    assert.equal(recurringLine.intervalMonths, 1);
    assert(order.effectiveAt);
    if (!repeat) {
      await page.getByRole("link", { name: "Print preview" }).click();
      assert.equal(await previewAmount("Required advance"), "LKR 300.00");
      assert.equal(await previewAmount("Advance paid"), "LKR 0.00");
      assert.equal(await previewAmount("Balance due"), "LKR 1,200.00");
      await page.getByRole("link", { name: "Back to record" }).click();
    }
    if (repeat) await page.getByRole("button",{name:"Use full balance"}).click();
    else await page.getByLabel("Advance received (LKR)").fill("400");
    await page.getByLabel("Payment method").selectOption("cash");
    await page.getByLabel("Receipt or transaction reference").fill("DIRECT-"+order.number);
    page.once("dialog", dialog => dialog.accept());
    await page.getByRole("button",{name:"Record advance and send to Operations"}).click();
    await page.getByRole("heading",{name:"Payment summary"}).waitFor();
    await page.getByRole("link", { name: "Print preview" }).click();
    await page.waitForURL(origin + "/orders/" + order.id + "/preview");
    assert.equal(await previewAmount("Advance paid"), repeat ? "LKR 1,200.00" : "LKR 400.00");
    assert.equal(await previewAmount("Balance due"), repeat ? "LKR 0.00" : "LKR 800.00");
    assert.equal(await orderSummary.getByText("Other payments").count(), 0);
    if (!repeat) {
      await page.emulateMedia({ media: "print" });
      assert(await orderSummary.getByText("LKR 800.00").isVisible());
      if (process.env.VISUAL_CHECK) await page.getByRole("article").screenshot({ path: ".next/order-preview.png" });
      await page.emulateMedia({ media: "screen" });
      await page.goto(origin + "/orders?q=" + order.number);
      const orderRow = page.locator(".order-records:visible tbody tr").filter({ hasText: order.number });
      assert.equal(await orderRow.locator('td[data-label="Customer name"]').innerText(), directCustomerName);
      const orderNote = "Customer will pay on delivery";
      await saveInlineNote(orderRow, orderNote);
      if (process.env.VISUAL_CHECK) await page.screenshot({ path: ".next/order-list.png" });
      await page.setViewportSize({ width: 360, height: 800 });
      assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
      if (process.env.VISUAL_CHECK) await orderRow.screenshot({ path: ".next/order-row-mobile.png" });
      await page.setViewportSize({ width: 1400, height: 920 });
      await page.goto(origin + "/followups?section=payments");
      const paymentStep = page.locator(".stage-item:visible").filter({ hasText: order.number });
      await paymentStep.getByText(directCustomerName, { exact: true }).waitFor();
      await paymentStep.getByText(orderNote, { exact: true }).waitFor();
      if (process.env.VISUAL_CHECK) await paymentStep.screenshot({ path: ".next/payment-step.png" });
      await page.goto(origin + "/orders/" + order.id + "/preview");
      await orderSummary.waitFor();
      assert.equal(await page.getByText(orderNote).count(), 0);
      console.log("Customer names, inline order notes and payment follow-ups passed");
    }
    await directMenu.click();
    const directRow = page.locator("tbody:visible tr").filter({hasText:title});
    await directRow.getByText(repeat ? "paid in full" : "partially paid",{exact:true}).waitFor();
    assert.equal(await directRow.locator("td").nth(6).innerText(),repeat ? "LKR 0.00" : "LKR 800.00");
  }
  assert.equal(await pipelineCount(),initialPipeline);
  assert.equal(await db.workRecord.count({where:{kind:"customers",title:directCustomerName}}),1);
  if (process.env.VISUAL_CHECK) await page.screenshot({path:".next/direct-list.png",fullPage:true});
  await page.goto(origin + "/quotes?q=Direct+service");
  const quoteActions = page.locator(".quote-record").filter({hasText:"Direct service"});
  const quoteRow = page.locator(".quote-records tbody tr").filter({has:quoteActions});
  assert.equal(await quoteRow.locator('td[data-label="Customer name"]').innerText(),directCustomerName);
  assert.equal(await quoteRow.locator('td[data-label="Company name"]').innerText(),directBusinessName);
  assert(await quoteActions.getByRole("button",{name:"Payment"}).isDisabled());
  const whatsapp = new URL(await quoteActions.getByRole("link",{name:"WhatsApp"}).getAttribute("href"));
  const quoteEmail = new URL(await quoteActions.getByRole("link",{name:"Email"}).getAttribute("href"));
  assert.equal(whatsapp.origin + whatsapp.pathname,"https://wa.me/12025550175");
  assert.equal(quoteEmail.protocol,"mailto:");
  assert.equal(quoteEmail.pathname,"walkin@example.invalid");
  assert.equal(quoteEmail.searchParams.get("body"),whatsapp.searchParams.get("text"));
  assert.match(quoteEmail.searchParams.get("body"),/Direct service[\s\S]+LKR 1,200.00/);
  assert.doesNotMatch(quoteEmail.searchParams.get("body"),/Proposal only|Call after/);
  for (const path of ["/sales/prospects","/dashboard","/dashboard/business-performance?view=activity","/dashboard/business-performance?view=performance"]) {
    await page.goto(origin+path);
    if (path.includes("business-performance")) {
      await activities.waitFor();
      await performance.waitFor();
    }
    const directCard = page.locator("main a.panel").filter({hasText:"Direct Business"});
    assert.equal(await directCard.locator("strong").innerText(),"2");
    if (path === "/sales/prospects")
      assert.equal(await sourceNav.locator("strong").first().innerText(), String(withTwoSales[0]));
    if (path === "/dashboard") assert.deepEqual(await pipelineCards(), withTwoSales);
    if (path.endsWith("view=activity")) {
      assert.deepEqual(await directFigures(), ["2","LKR 2,400.00","LKR 1,600.00","LKR 800.00"]);
      assert.deepEqual((await activityBars.locator("strong").allTextContents()).slice(0,2).map(Number), withTwoSales);
      assert.deepEqual(await directSales.locator(".monitor-bars strong").allTextContents(), ["1","1","0"]);
      assert.deepEqual(await directSales.locator(".status-ring strong").allTextContents(), ["2","2"]);
    }
    if (path.endsWith("view=performance")) {
      if (process.env.VISUAL_CHECK) await page.screenshot({path:".next/subscription-direct.png",fullPage:true});
      assert.deepEqual(await subscriptionCells(), [
        "Monthly","2","LKR 2,400.00","LKR 2,400.00","Total","2","LKR 2,400.00","LKR 2,400.00",
      ]);
    }
    await directCard.click();
    await page.getByRole("heading",{name:"Direct proposals (2)"}).waitFor();
  }
  console.log("Direct Business proposals, repeat customers, partial and full payment and dashboard totals passed");
  const quoteBuyer = {...priorSale, ownerId:testUser.id, customerId:buyerId};
  await db.workRecord.create({
    data:{...quoteBuyer,kind:"quotes",status:"draft",number:"QT-DIRECT-OPEN",title:"Direct draft",
      fields:{salesChannel:"direct",customer:directCustomerName},amount:"5000"},
  });
  await page.goto(origin+"/dashboard/business-performance?view=activity&period=month");
  assert.deepEqual(await directFigures(), ["3","LKR 2,400.00","LKR 1,600.00","LKR 800.00"]);
  assert.deepEqual((await activityBars.locator("strong").allTextContents()).slice(0,2).map(Number), withTwoSales);
  assert.deepEqual(await directSales.locator(".status-ring strong").allTextContents(), ["3","2","1"]);
  for (const width of [360,1400]) {
    await page.setViewportSize({width,height:width === 360 ? 1600 : 920});
    assert(await directSales.evaluate(el => el.scrollWidth <= el.clientWidth));
    if (process.env.VISUAL_CHECK) {
      await directSales.evaluate(el => el.scrollIntoView({block:"center"}));
      await directSales.screenshot({path:".next/direct-sales-"+width+".png"});
    }
  }
  console.log("Direct Sales cards, proposal and payment charts, filters and mobile layout passed");
  for (const status of ["confirmed", "cancelled"]) {
    const proposal = await db.workRecord.create({
      data:{...quoteBuyer,kind:"quotes",status:"accepted",number:"QT-TEST-"+status,
        title:"Earlier proposal",fields:{salesChannel:"direct"},createdAt:new Date("2024-02-20T10:00:00Z")},
    });
    await db.workRecord.create({
      data:{...quoteBuyer,kind:"orders",sourceId:proposal.id,status,number:"SO-TEST-"+status,
        title:"Booked later",amount:"800",createdAt:saleDate,effectiveAt:saleDate},
    });
  }
  const salePeriod = "period=custom&from=2024-02-28&to=2024-02-28";
  await page.goto(origin+"/dashboard/business-performance?view=activity&"+salePeriod);
  await directSales.waitFor();
  assert.deepEqual((await activityBars.locator("strong").allTextContents()).slice(0,2), ["1","1"]);
  await page.getByText("Won",{exact:true}).waitFor();
  await page.goto(origin+"/dashboard?"+salePeriod+"&prospects=converted&stage=won");
  assert.deepEqual(await pipelineCards(), [1,1]);
  await page.goto(origin+"/dashboard?"+salePeriod+"&prospects=new&stage=open");
  assert.deepEqual(await pipelineCards(), [0,0]);
  const leadsCard = dashboardCards.filter({has:page.getByText("Leads",{exact:true})});
  const leadStatus = page.getByRole("combobox",{name:"Status",exact:true});
  await leadsCard.click();
  await page.waitForURL(url => url.pathname === "/sales/leads" && url.searchParams.get("status") === "open");
  assert.equal(await leadStatus.inputValue(), "open");
  assert.equal(await page.getByText("Total leads 1",{exact:true}).count(), 0);
  await page.goto(origin+"/dashboard?"+salePeriod+"&stage=closed");
  await leadsCard.click();
  await page.getByText("Total leads 1",{exact:true}).waitFor();
  assert.equal(await leadStatus.inputValue(), "closed");
  await page.goto(origin+"/sales/leads?status=won&from=2024-02-28&to=2024-02-28");
  await page.getByText("Total leads 1",{exact:true}).waitFor();
  await page.goto(origin+"/dashboard/business-performance?view=performance&"+salePeriod);
  await page.getByText("1 won · 1 closed",{exact:true}).waitFor();
  assert.equal(await pipelineCount(),initialPipeline);
  console.log("Direct sales counted at booking as converted prospects and won leads without duplicate records");
  await page.goto(origin+"/customers/"+buyerId);
  await page.locator("dd").filter({hasText:directBusinessName}).waitFor();
  assert.equal(await page.locator("dd").filter({hasText:"Call after 2 pm."}).textContent(), customerNotes.join("\n\n"));
  for (const [type, name] of [["business","Orchid Services"], ["individual","Sam Example"]]) {
    await page.goto(origin+"/sales/direct-business/new");
    const proposal = page.locator("form").filter({has:page.getByRole("button",{name:"Save proposal"})});
    const customer = proposal.getByLabel("Customer name", {exact:true});
    assert(await customer.evaluate(el => el.required));
    if (type === "business") {
      await proposal.getByLabel("Business name").fill("  Orchid\nServices  ");
      assert.equal(await customer.evaluate(el => el.required), false);
    } else await customer.fill(name);
    await proposal.getByLabel("Proposal title").fill("Service for "+name);
    await proposal.locator('[name="product"]').selectOption(service.id);
    const price = proposal.getByLabel("Custom price (LKR)", {exact:true});
    assert.equal(await price.inputValue(), "1200");
    await price.fill("875.25");
    await proposal.getByRole("button",{name:/Restore price/}).click();
    assert.equal(await price.inputValue(), "1200");
    await price.fill("925.25");
    await proposal.locator('[name="quantity"]').fill("2");
    assert.equal(await proposal.locator(".line strong").textContent(), "1850.50");
    await proposal.getByRole("button",{name:"Save proposal"}).click();
    await page.waitForURL(url => /^\/quotes\/[a-f0-9-]+$/.test(url.pathname));
    const savedProposal = await db.workRecord.findUniqueOrThrow({
      where:{id:new URL(page.url()).pathname.split("/").pop()},include:{lines:true},
    });
    assert.equal(savedProposal.lines[0].price.toString(), "925.25");
    assert.equal(savedProposal.amount.toFixed(2), "1850.50");
    const buyer = await db.workRecord.findFirstOrThrow({where:{kind:"customers",title:name,ownerId:testUser.id}});
    assert.equal(buyer.fields.type, type);
    assert.equal(buyer.fields.notes, undefined);
    assert.equal(buyer.fields.businessName, type === "business" ? name : undefined);
  }
  console.log("Direct proposal business names, existing customers and individuals passed");
  const quoteLead = await db.workRecord.create({
    data:{...quoteBuyer,kind:"leads",status:"qualified",number:"LEA-FIND-01",title:"Website redesign"},
  });
  const renewalSource = await db.workRecord.create({
    data:{...quoteBuyer,kind:"renewals",status:"due",number:"REN-FIND-02",title:"Hosting renewal"},
  });
  await db.workRecord.create({
    data:{...priorSale,customerId:buyerId,kind:"leads",status:"qualified",number:"LEA-HIDDEN",title:"Private opportunity"},
  });
  await page.goto(origin+"/quotes/new?source="+quoteLead.id);
  const related = page.getByRole("combobox",{name:"Related record"});
  const quoteForm = page.locator("form").filter({has:related});
  assert.equal(await quoteForm.getByLabel("Valid until").inputValue(), defaultValidity);
  const defaultTerms = await quoteForm.getByLabel("Terms and scope").inputValue();
  assert.match(defaultTerms, /products, services and quantities/);
  const sourceIdField = quoteForm.locator("input[name=sourceId]");
  assert.equal(await sourceIdField.inputValue(),quoteLead.id);
  assert.match(await related.inputValue(), /Website redesign/);
  await related.fill("LEA-HIDDEN");
  await page.getByText("No matching leads or renewals").waitFor();
  assert.equal(await sourceIdField.inputValue(),"");
  assert.equal(await related.evaluate(input => input.checkValidity()),false);
  await related.press("Escape");
  assert.equal(await sourceIdField.inputValue(),quoteLead.id);
  await related.fill("ren-find-02");
  await page.getByRole("option",{name:/Hosting renewal/}).click();
  assert.equal(await sourceIdField.inputValue(),renewalSource.id);
  await related.fill("Walk-in Sales");
  const relatedOptions = page.getByRole("listbox",{name:"Leads and renewals"});
  await relatedOptions.getByRole("option",{name:/Website redesign/}).waitFor();
  assert.equal(await relatedOptions.getByRole("option").count(),2);
  if (process.env.VISUAL_CHECK) await page.screenshot({path:".next/quote-search.png"});
  await related.fill("REDESIGN");
  await relatedOptions.getByRole("option",{name:/Website redesign/}).waitFor();
  await related.press("Enter");
  assert.equal(await sourceIdField.inputValue(),quoteLead.id);
  await quoteForm.locator('[name="title"]').fill("Search test quote");
  await quoteForm.locator('[name="product"]').selectOption(service.id);
  await quoteForm.getByRole("button",{name:"Save",exact:true}).click();
  await page.waitForURL(url => /^\/quotes\/[a-f0-9-]+$/.test(url.pathname));
  const linkedQuote = await db.workRecord.findUniqueOrThrow({where:{id:new URL(page.url()).pathname.split("/").pop()}});
  assert.equal(linkedQuote.sourceId,quoteLead.id);
  assert.equal(linkedQuote.customerId,buyerId);
  assert.equal(linkedQuote.fields.due, defaultValidity);
  assert.equal(linkedQuote.fields.terms, defaultTerms);
  await page.getByRole("link",{name:"Edit quote",exact:true}).click();
  await page.waitForURL(origin+"/quotes/"+linkedQuote.id+"/edit");
  const editForm = page.locator("form:visible").filter({has:page.locator('input[name="unitPrice"]')});
  const unitPrice = editForm.getByLabel("Unit price (LKR)",{exact:true});
  assert.equal(await unitPrice.inputValue(),"1200");
  await unitPrice.fill("855.25");
  await editForm.locator('input[name="quantity"]').fill("2");
  await editForm.locator('input[name="lineDiscount"]').fill("10");
  await page.getByRole("button",{name:"Save",exact:true}).click();
  await page.waitForURL(url => url.pathname === "/quotes/"+linkedQuote.id);
  const revised = await db.workRecord.findUniqueOrThrow({where:{id:linkedQuote.id},include:{lines:true}});
  assert.equal(revised.lines[0].price.toString(),"855.25");
  assert.equal(revised.amount.toFixed(2),"1700.50");
  const originalQuote = await db.workRecord.findFirstOrThrow({
    where:{kind:"quotes",customerId:buyerId,status:"accepted",title:"Direct service"},
  });
  await page.goto(origin+"/quotes/"+originalQuote.id);
  await page.getByRole("link",{name:"Edit as new quote"}).click();
  await page.waitForURL(origin+"/quotes/"+originalQuote.id+"/edit");
  assert.equal(await editForm.locator('select[name="customerId"]').inputValue(),buyerId);
  assert.equal(await unitPrice.inputValue(),"1200");
  await unitPrice.fill("915");
  await page.getByRole("button",{name:"Save new quote"}).click();
  await page.waitForURL(url => /^\/quotes\/[a-f0-9-]+$/.test(url.pathname));
  const copied = await db.workRecord.findUniqueOrThrow({where:{id:new URL(page.url()).pathname.split("/").pop()}});
  assert.notEqual(copied.id,originalQuote.id);
  assert.equal(copied.status,"draft");
  assert.equal(copied.amount.toString(),"915");
  assert.equal(copied.customerId,buyerId);
  assert.deepEqual(await db.workRecord.findUniqueOrThrow({where:{id:originalQuote.id}}),originalQuote);
  console.log("Quote unit prices, edit totals and accepted quote copies passed");
  console.log("Quote related record search, permissions, preselection and saving passed");
  const quoteTemplate = await db.workRecord.create({
    data: { ...priorSale, kind: "templates", status: "published", number: "TPL-QUOTE-01",
      title: "Service terms", fields: { type: "quote terms", body: "Service includes installation." } },
  });
  await page.goto(origin + "/quotes/new?template=" + quoteTemplate.id);
  assert.equal(await quoteForm.getByLabel("Valid until").inputValue(), defaultValidity);
  assert.equal(await quoteForm.getByLabel("Terms and scope").inputValue(), quoteTemplate.fields.body);
  console.log("Quote defaults, custom validity, editable terms and published template passed");
  await page.request.post(origin + "/api/auth/sign-out", { ...options, data: {} });
  assert.equal((await recover()).ok(), false);
  const reset = await page.request.post(origin + "/api/auth/request-password-reset", {
    ...options,
    data: { email },
  });
  assert.equal(reset.status(), 200);
  const mail = await db.mailJob.findFirstOrThrow({ where: { kind: "reset" } });
  const payload = JSON.parse(
    await symmetricDecrypt({ key: process.env.AUTH_SECRET, data: mail.encryptedPayload }),
  );
  const resetRequest = {
    ...options,
    data: { newPassword: randomBytes(25).toString("hex"), token: payload.url.split("#")[1] },
  };
  const endpoint = origin + "/api/auth/reset-password";
  assert.equal((await page.request.post(endpoint, resetRequest)).status(), 200);
  assert.equal((await page.request.post(endpoint, resetRequest)).ok(), false);
  console.log("Protected navigation and sign-out passed");
  assert.deepEqual(pageErrors, [], "Uncaught browser errors");
} finally {
  await browser?.close();
  server?.kill();
  await db.$disconnect();
  await postgres.stop();
}
