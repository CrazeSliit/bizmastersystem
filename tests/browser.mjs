import { randomBytes } from "node:crypto";
import {mkdtempSync,readFileSync,readdirSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawn} from "node:child_process";
import {setTimeout as delay} from "node:timers/promises";
import assert from "node:assert/strict";
import EmbeddedPostgres from "embedded-postgres";
import {chromium} from "@playwright/test";
import {createOTP} from "@better-auth/utils/otp";
import {base32} from "@better-auth/utils/base32";
import {getDb} from "../lib/db.ts";
import {bootstrap} from "../scripts/bootstrap.mjs";
import {lifecycle} from "./lifecycle.mjs";
const password=randomBytes(22).toString("hex");
const port=55869;
const origin="http://127.0.0.1:3459";
const postgres=new EmbeddedPostgres({databaseDir:mkdtempSync(join(tmpdir(),"bizmaster-")),port,user:"postgres",password,persistent:false,autoRehydrateSymlinks:true,onLog:()=>{}});
process.env.APP_BASE_URL=origin;
process.env.AUTH_SECRET=randomBytes(32).toString("hex");
process.env.DATABASE_URL="postgresql://postgres:"+password+"@127.0.0.1:"+port+"/postgres";
process.env.DIRECT_URL=process.env.DATABASE_URL;
let browser,server;
const db=getDb();
try{
 await postgres.initialise();
 await postgres.start();
 const sql=postgres.getPgClient("postgres","127.0.0.1");
 await sql.connect();
 try{
 for(const file of readdirSync("prisma/migrations").filter(f=>/^\d/.test(f)).sort()){
 await sql.query(readFileSync("prisma/migrations/"+file+"/migration.sql","utf8"));
 }
 }finally{await sql.end()}
 console.log("Fresh migrations passed");
 const email="test@example.invalid";
 const token=await bootstrap(db,{name:"Test Admin",email},true);
 assert(token);
 server=spawn(process.execPath,["node_modules/next/dist/bin/next","start","-H","127.0.0.1","-p","3459"],{windowsHide:true,stdio:["ignore","ignore","inherit"]});
 for(let n=0;n<40;n++){
 if(server.exitCode!==null)throw new Error("Test server stopped");
 if(await fetch(origin+"/login").then(r=>r.ok).catch(()=>false))break;
 await delay(250);
 }
 browser=await chromium.launch({channel:process.platform==="win32"?"chrome":undefined});
 const page=await browser.newPage();
 page.setDefaultTimeout(8000);
 page.on("pageerror",e=>console.error(e.message.slice(0,160)));
 page.on("response",r=>{if(r.status()>=400)console.log(r.status(),new URL(r.url()).pathname)});
 await page.goto(origin+"/dashboard");
 await page.waitForURL("**/login");
 await page.setViewportSize({width:360,height:780});
 assert(await page.evaluate(()=>document.body.scrollWidth<=innerWidth));
 await page.goto(origin+"/activate-account#"+token);
 await page.locator("[name=password]").fill(password);
 await page.locator("[name=confirm]").fill(password);
 await page.getByRole("button",{name:"Activate account"}).click();
 await page.getByText("Return to sign in").click();
 await page.locator("[name=email]").fill(email);
 await page.locator("[name=password]").fill(password);
 await page.getByRole("button",{name:"Sign in",exact:true}).click();
 await page.waitForURL("**/mfa*");
 await page.locator("[name=password]").fill(password);
 await page.getByText("Set up authenticator").click();
 const key=await page.locator("code").first().innerText();
 const otp=await createOTP(base32.decode(key)).totp();
 await page.getByRole("checkbox").check();
 await page.locator("[name=code]").fill(otp);
 await page.getByText("Verify code").click();
 await page.waitForURL("**/dashboard");
 await page.getByText("Welcome, Test").waitFor();
 assert(await page.evaluate(()=>document.body.scrollWidth<=innerWidth));
 console.log("Invitation, sign-in, MFA enrollment and mobile dashboard passed");
 await page.setViewportSize({width:1400,height:920});
 await page.goto(origin+"/sales/prospects/new");
 await page.locator("[name=title]").fill("Test customer");
 await page.locator("[name=sourceDetails]").fill("Test event");
 await page.getByRole("button",{name:"Save",exact:true}).click();
 await page.getByText("Changes saved.").waitFor();
 const clickTransition=async label=>{
 await page.locator("summary").getByText(label,{exact:true}).or(page.locator("summary").filter({hasText:label})).first().click();
 await page.getByRole("button",{name:label,exact:true}).click();
 };
 await clickTransition("Contacted");
 await page.locator("summary").filter({hasText:"Convert to lead"}).click();
 await page.getByRole("spinbutton",{name:"Estimated value (LKR)"}).fill("2400");
 await page.getByRole("button",{name:"Convert to lead"}).click();
 await page.waitForURL("**/sales/leads/*");
 assert.equal(await db.workRecord.count({where:{kind:"customers"}}),1);
 assert.equal(await db.workRecord.count({where:{kind:"leads"}}),1);
 console.log("Prospect creation and conversion passed");
 await lifecycle(db);
 for(const route of ["reports/invoice-summary","reports/payment-collections","collections","approvals","performance","sales/pipeline","renewals/calendar","projects/board","admin/policies","admin/templates","quotes/new","catalog/price-lists/new"]){
 await page.goto(origin+"/"+route);
 await page.locator("main h1").first().waitFor();
 assert.equal(await page.getByText("Unable to load this page").count(),0,route);
 assert.equal(await page.getByText("Page unavailable").count(),0,route);
 }
 for(const format of ["xlsx","csv"]){
 const download=await page.request.get(origin+"/api/v1/reports/invoice-summary?format="+format);
 assert.equal(download.status(),200);
 assert((await download.body()).length>50);
 }
 await page.goto(origin+"/customers/import");
 await page.locator("input[type=file]").setInputFiles({name:"test.csv",mimeType:"text/csv",buffer:Buffer.from("name,email\nTest customer,test@example.invalid\nNew customer,new@example.invalid")});
 await page.getByText("Review import").click();
 page.once("dialog",d=>d.accept());
 await page.getByRole("button",{name:"Import 2 valid rows"}).click();
 await page.getByText("Imported 1 customers. Skipped 1 duplicates.").waitFor();
 assert.equal(await db.workRecord.count({where:{kind:"customers"}}),2);
 console.log("Reporting, export, board, calendar and duplicate import checks passed");
 for(const route of ["admin/users","admin/roles","admin/audit","profile/security"]){
 await page.goto(origin+"/"+route);
 await page.locator("main h1").first().waitFor();
 assert.equal(await page.getByText("Unable to load this page").count(),0);
 }
 await page.getByRole("button",{name:"Sign out"}).click();
 await page.waitForURL("**/login");
 console.log("Protected navigation and sign-out passed");
}finally{
 await browser?.close();
 server?.kill();
 await db.$disconnect();
 await postgres.stop();
}
