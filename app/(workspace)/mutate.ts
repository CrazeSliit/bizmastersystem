"use server";
import {redirect} from "next/navigation";
import {z} from "zod";
import {requireMember} from "@/lib/access";
import {getDb} from "@/lib/db";
import {adminWrite,InputError} from "@/lib/admin";
import {crmWrite} from "@/lib/records";
import {commercialWrite} from "@/lib/commerce";
import {importCustomers} from "@/lib/import";
import {modules} from "@/lib/modules";
import {createHash} from "node:crypto";
import {serial} from "@/lib/transaction";

export async function mutate(_previous:{error:string},form:FormData){
 const member=await requireMember();
 const db=getDb();
 let path:string;
 try{
 const key=z.uuid().parse(form.get("request"));
 const hash=createHash("sha256").update(JSON.stringify(Array.from(form).filter(([name])=>!name.startsWith("$ACTION")))).digest("hex");
 const request={organizationId:member.organizationId,actorId:member.id,key};
 path=await serial(db,async tx=>{
 const previous=await tx.requestLog.findUnique({where:{organizationId_actorId_key:request}});
 if(previous){
 if(previous.hash!==hash)throw new InputError("This form was submitted with different values. Reload to continue.");
 return previous.path;
 }
 const kind=form.get("kind");
 if(kind&&!Object.hasOwn(modules,String(kind)))throw new InputError("Unknown record type.");
 const write=kind==="customers"&&form.get("action")==="import"?importCustomers:["customers","leads","prospects","activities","followups"].includes(String(kind))?crmWrite:commercialWrite;
 const result=kind?await write({tx,member,request:key},form):await adminWrite(tx,member,form);
 await tx.requestLog.create({data:{...request,hash,path:result}});
 return result;
 });
 }catch(error){
 if(error instanceof z.ZodError)return {error:"Check the required values, formats and selected options."};
 if(error instanceof RangeError)return {error:"Check dates, quantities, prices, discounts, and rates."};
 if(error instanceof InputError){
 await db.auditEvent.create({data:{organizationId:member.organizationId,actorId:member.id,action:"request.denied",outcome:"denied",requestId:crypto.randomUUID(),reason:error.message}});
 return {error:error.message};
 }
 const code=error instanceof Error&&"code" in error?error.code:"";
 if(code==="P2002")return {error:"This record already exists."};
 if(code==="P2025"||code==="P2034")return {error:"This record changed. Reload it before saving."};
 return {error:"Unable to save. Check the details and retry."};
 }
 redirect(path+(path.includes("?")?"&":"?")+"saved=1");
}
