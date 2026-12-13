import nextEnv from "@next/env";
import { createInterface } from "node:readline/promises";
import { stdin,stdout } from "node:process";
import { getDb } from "../lib/db.ts";
import { staff,appOrigin } from "../lib/identity.ts";
import {bootstrap} from "./bootstrap.mjs";
nextEnv.loadEnvConfig(process.cwd(),true);
const db=getDb();
const prompt=createInterface({input:stdin,output:stdout});
try{
 const name=await prompt.question("First administrator name: ");
 const email=await prompt.question("Administrator email: ");
 const details=staff.safeParse({name,email});
 if(!details.success)throw new Error("Enter a name and valid email.");
 const executive=(await prompt.question("Also grant executive access to business and financial records? [y/N] ")).trim().toLowerCase()==="y";
 const token=await bootstrap(db,details.data,executive);
 console.log(token?"Open this private, single-use link within 24 hours:\n"+appOrigin()+"/activate-account#"+token:"The workspace already has an administrator. Use staff invitations for additional accounts.");
} catch(error){
 console.error(error.code??"Setup was unsuccessful. Check the name, email and server configuration.");
 process.exitCode=1;
}finally{prompt.close();await db.$disconnect()}
