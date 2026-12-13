import {randomUUID} from "node:crypto";
import assert from "node:assert/strict";
import {commercialWrite,balance} from "../lib/commerce.ts";
import {crmWrite} from "../lib/records.ts";
import {serial} from "../lib/transaction.ts";
import {Temporal} from "@js-temporal/polyfill";

export async function lifecycle(db){
 const getMember=id=>db.user.findUniqueOrThrow({where:{id},include:{organization:true,assignments:{include:{role:{include:{permissions:true}}}}}});
 const actor=await getMember((await db.user.findFirstOrThrow()).id);
 const {organizationId,primaryBranchId}=actor;
 const approver=await db.user.create({data:{organizationId,primaryBranchId,displayName:"Test reviewer",normalizedEmail:"reviewer@example.invalid",authSubject:randomUUID(),status:"active"}});
 await db.userRoleAssignment.create({data:{organizationId,userId:approver.id,roleId:actor.assignments.find(a=>a.role.name==="Executive").role.id,scopeType:"org"}});
 const reviewer=await getMember(approver.id);
 const today=Temporal.Now.plainDateISO(actor.organization.timezone);
 const due=today.add({days:10}).toString();
 const lead=await db.workRecord.findFirstOrThrow({where:{kind:"leads"}});
 const fetchRow=id=>db.workRecord.findUniqueOrThrow({where:{id}});
 async function write(values,member=actor){
 const form=new FormData();
 for(const [key,value] of Object.entries(values))form.append(key,value);
 const method=values.kind==="followups"?crmWrite:commercialWrite;
 const path=await serial(db,tx=>method({tx,member,request:randomUUID()},form));
 return fetchRow(path.split("/").at(-1));
 }
 const save=(kind,fields)=>write({kind,action:"save",title:"Test "+kind,...fields});
 const move=(r,next,extra={},who=actor)=>write({kind:r.kind,id:r.id,version:r.version,action:"transition",next,...extra},who);
 async function approve(row){
 const pending=await move(row,"pending_approval");
 await assert.rejects(move(pending,"approved"),/different approver/);
 return move(pending,"approved",{},reviewer);
 }
 const task=await save("followups",{sourceId:lead.id,type:"call",priority:"normal",due:due+"T10:00"});
 await move(task,"completed",{outcome:"interested"});
 await assert.rejects(move(task,"completed",{outcome:"duplicate"}));
 assert.equal(await db.workRecord.count({where:{kind:"activities"}}),1);
 const product=await move(await save("products",{code:"S1",unit:"year",category:"IT",amount:"1000",taxRate:"10",type:"recurring",months:"12",project:"yes"}),"published");
 async function accept(sourceId){
 const quote=await save("quotes",{sourceId,product:product.id,quantity:"2",terms:"Test terms",due});
 assert.equal(quote.amount.toString(),"2200");
 const approved=await approve(quote);
 const sent=await move(approved,"sent",{evidence:"Test delivery"});
 const accepted=await move(sent,"accepted",{evidence:"Test acceptance"});
 await assert.rejects(move(sent,"accepted",{evidence:"Duplicate"}));
 return accepted;
 }
 const order=await accept(lead.id);
 assert.equal(order.kind,"orders");
 assert.equal((await fetchRow(lead.id)).status,"won");
 const invoice=await move(await save("invoices",{sourceId:order.id,terms:"Test",due}),"issued");
 const duplicate=await save("invoices",{sourceId:order.id,terms:"Duplicate",due});
 await assert.rejects(move(duplicate,"issued"),/already billed/);
 const payment=(sourceId,amount)=>save("payments",{sourceId,amount,method:"cash",code:randomUUID(),received:"2025-01-01T00:00"});
 const p=await payment(invoice.id,"100");
 assert.equal((await balance(db,invoice)).due.toString(),"2200");
 const posted=await move(p,"posted");
 assert.equal((await balance(db,invoice)).due.toString(),"2100");
 await assert.rejects(move(invoice,"void",{reason:"Test"}),/Reverse payments/);
 await move(posted,"reversed",{reason:"Test"});
 assert.equal((await balance(db,invoice)).due.toString(),"2200");
 const payments=await Promise.all([payment(invoice.id,"2200"),payment(invoice.id,"2200")]);
 const concurrent=await Promise.allSettled(payments.map(r=>move(r,"posted")));
 assert.equal(concurrent.filter(r=>r.status==="fulfilled").length,1);
 const settled=concurrent.find(r=>r.status==="fulfilled").value;
 assert.equal((await balance(db,invoice)).due.toString(),"0");
 console.log("Follow-ups, approval, quote acceptance, billing and concurrent payment checks passed");
 const project=await save("projects",{sourceId:order.id,start:today.toString(),due,priority:"normal",criteria:"Handover",tasks:"Delivery"});
 const active=await move(project,"active");
 await assert.rejects(move(active,"awaiting_acceptance"),/required task/);
 const ready=await move(await move(active,"tasks",{task:"0"}),"awaiting_acceptance");
 assert.equal((await move(ready,"closed",{evidence:"Test signoff"})).status,"closed");
 const contract=await move(await save("contracts",{sourceId:order.id,start:today.toString(),terms:"Yearly"}),"active");
 const renewal=await move(contract,"generate");
 await assert.rejects(move(contract,"generate"));
 const accepted=await accept(renewal.id);
 const waiting=await move(accepted,"awaiting_activation");
 await assert.rejects(move(waiting,"renewed"),/Invoice/);
 const nextInvoice=await move(await save("invoices",{sourceId:waiting.id,terms:"Test",due}),"issued");
 await move(await payment(nextInvoice.id,"2200"),"posted");
 await move(waiting,"renewed");
 assert.equal(await db.contractPeriod.count(),2);
 await move(await save("policies",{type:"commission",rate:"5",start:today.toString(),due}),"published");
 const commission=await approve(await save("commissions",{sourceId:settled.id}));
 assert.equal(commission.amount.toString(),"100");
 const batch=await approve(await save("payouts",{commission:commission.id,start:today.toString(),due}));
 await move(batch,"paid",{evidence:"Test only"});
 assert.equal((await fetchRow(commission.id)).status,"paid");
 console.log("Project acceptance, contract activation, renewal and payout checks passed");
}
