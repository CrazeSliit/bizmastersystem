import type {Member} from "@/lib/access";
import {getDb} from "@/lib/db";
import {scope,type Values} from "@/lib/records";
import {balance} from "@/lib/commerce";
import type {WorkRecord} from "@/lib/generated/prisma/client";
import {Card,Table,Field,date} from "./shared";
import {Form,Print} from "./controls";
import {ItemGrid} from "./items";
import {recordPath} from "@/lib/modules";
import Link from "next/link";
import {Brand} from "../brand";

export async function ExtraFields({member,kind,row}:{member:Member;kind:string;row?:WorkRecord}){
 const db=getDb();
 if(["quotes","packages","price-lists"].includes(kind)){
 const products=await db.workRecord.findMany({where:{...scope(member,"products"),status:"published"},take:250,orderBy:{title:"asc"}});
 const lines=row?await db.documentLine.findMany({where:{organizationId:member.organizationId,documentId:row.id},orderBy:{position:"asc"}}):[];
 if(!products.length)return <p className="error">Publish a product before adding items.</p>;
 return <ItemGrid products={products.map(p=>({id:p.id,label:p.title,price:String(p.amount),tax:(p.fields as Values).taxRate}))}
 initial={lines.map(l=>({id:l.id,product:l.productId,quantity:String(l.quantity),price:String(l.price),discount:String(l.discount),mode:"fixed"}))} customPrice={kind==="price-lists"}/>;
 }
 if(kind==="payouts"){
 const entries=await db.workRecord.findMany({where:{...scope(member,"commissions","update"),status:"approved"},include:{owner:true},take:200});
 return <><h2>Approved commissions</h2>{!entries.length&&<p>No approved entries available.</p>}{entries.map(e=><label key={e.id} className="check"><input type="checkbox" name="commission" value={e.id}/>{e.number} · {e.owner.displayName} · LKR {String(e.amount)}</label>)}</>
 }
 if(kind==="targets"){
 const staff=await db.user.findMany({where:{organizationId:member.organizationId,status:"active"}});
 return <Field name="ownerId" label="Employee" required options={staff.map(u=>[u.id,u.displayName])} value={row?.ownerId??member.id}/>
 }
 return null;
}
export async function Document({member,row,preview=false}:{member:Member;row:WorkRecord;preview?:boolean}){
 const db=getDb();
 const fields=row.fields as Values;
 const lines=await db.documentLine.findMany({where:{organizationId:member.organizationId,documentId:row.id},orderBy:{position:"asc"}});
 const values=row.kind==="invoices"&&row.status==="issued"?await balance(db,row):null;
 return <>{preview&&<div className="no-print between"><Link href={recordPath(row.kind,row.id)}>Back to record</Link><Print/></div>}
 {lines.length>0&&<Card><div className="between"><Brand/><strong>{row.number} · {row.status.toUpperCase()}</strong></div>
 <h2>{row.title}</h2><p>{member.organization.legalName} · {date(row.effectiveAt||row.createdAt,member.organization.timezone)}</p><strong>{fields.customer}</strong><p>{fields.address}</p>
 <Table columns={["Description","Units","Price","Discount","Net","Tax","Total"]} rows={lines.map(l=>[l.description,l.quantity+" "+l.unit,l.price.toFixed(2),l.discount.add(l.allocated).toFixed(2),l.net.toFixed(2),l.tax.toFixed(2),l.total.toFixed(2)])}/>
 <div className="between"><span>Tax · LKR {fields.tax}</span><strong>Total · LKR {row.amount?.toFixed(2)}</strong></div>
 {fields.advanceDue&&<p>Required advance · LKR {fields.advanceDue}</p>}{fields.due&&<p>{row.kind==="quotes"?"Valid through":"Due"} · {fields.due}</p>}
 <p>{fields.terms}</p>{!preview&&<Link href={recordPath(row.kind,row.id)+"/preview"}>Print preview</Link>}</Card>}
 {values&&<Card title="Settlement"><div className="stats">{Object.entries(values).map(([key,value])=><div key={key}>{key}<strong>LKR {value.toFixed(2)}</strong></div>)}</div></Card>}
 </>
}
export function ProjectTasks({row}:{row:WorkRecord}){
 const f=row.fields as Values;
 return <Card title="Required tasks"><Form action="transition" id={row.id} version={row.version} label="Save progress">
 <input type="hidden" name="kind" value="projects"/><input type="hidden" name="next" value="tasks"/>
 {f.tasks.split("\n").map((task,index)=><label className="check" key={index}><input name="task" value={index} type="checkbox" defaultChecked={f.completed?.split(",").includes(String(index))}/>{task}</label>)}</Form></Card>
}
