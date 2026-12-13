"use server";
import {redirect} from "next/navigation";
import {z} from "zod";
import {requireMember} from "@/lib/access";
import {getDb} from "@/lib/db";
import {adminWrite,InputError} from "@/lib/admin";

export async function mutate(_previous:{error:string},form:FormData){
 const member=await requireMember();
 const db=getDb();
 let path:string;
 try{
 path=await db.$transaction(tx=>adminWrite(tx,member,form),{timeout:15000,isolationLevel:"Serializable"});
 }catch(error){
 if(error instanceof z.ZodError)return {error:"Check the required values, formats and selected options."};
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
