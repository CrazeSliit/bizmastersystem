import "server-only";
import {headers} from "next/headers";
import {redirect} from "next/navigation";
import {auth} from "./auth";
import {getDb} from "./db";

export async function currentMember(){
 const session=await auth().api.getSession({headers:await headers()});
 if(!session)return null;
 const now=new Date();
 const member=await getDb().user.findUnique({where:{authSubject:session.user.id,status:"active",organization:{status:"active",archivedAt:null}},include:{organization:true,preferences:true,assignments:{where:{effectiveFrom:{lte:now},OR:[{effectiveTo:null},{effectiveTo:{gt:now}}],role:{status:"active",archivedAt:null}},include:{role:{include:{permissions:true}}}}}});
 if(!member)return null;
 return {member,session,needsMfa:!session.user.twoFactorEnabled&&(member.mfaRequired||member.assignments.some(a=>a.role.name==="System administrator"))};
}
export async function requireMember(){
 const context=await currentMember();
 if(!context)redirect("/login");
 if(context.needsMfa)redirect("/mfa?enroll=1");
 return context.member;
}
export type Member=Awaited<ReturnType<typeof requireMember>>;
export {grants,can,orgAccess} from "./permissions.ts";
