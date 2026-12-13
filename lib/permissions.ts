import type {Member} from "./access.ts";
export type {Member};
export function grants(member:Member,key:string){
 key=key.replace(/^(policies|templates)\./,"settings.");
 return member.assignments.flatMap(a=>a.role.permissions.filter(p=>p.permissionKey===key).map(p=>({
 scope:a.scopeType==="org"?p.scopeType:a.scopeType,
 branchId:a.branchId,teamId:a.teamId,maximum:p.scopeType
 }))).filter(g=>g.maximum==="org"||g.maximum===g.scope);
}
export const can=(member:Member,key:string)=>grants(member,key).length>0;
export const orgAccess=(member:Member,key:string)=>grants(member,key).some(g=>g.scope==="org");
