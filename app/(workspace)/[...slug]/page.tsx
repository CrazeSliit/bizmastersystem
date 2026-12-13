import Link from "next/link";
import {Suspense} from "react";
import {LayoutDashboard,Users,Building,Shield,Settings,Bell,ScrollText,Network,Activity,Mail} from "lucide-react";
import {notFound} from "next/navigation";
import {requireMember,orgAccess} from "@/lib/access";
import {getDb} from "@/lib/db";
import {Brand} from "../../brand";
import {SignOut,Sidebar} from "../controls";
import {Admin} from "../admin";
import {Records,RecordLink} from "../records";
import {can} from "@/lib/access";
import {modules,recordPath} from "@/lib/modules";
import {scope,visible} from "@/lib/records";
import {Folder,Search} from "lucide-react";
import {Heading,Card,type Params} from "../shared";

const adminLinks=[
 ["users","Staff",Users,"users"],["roles","Roles",Shield,"roles"],["branches","Branches",Building,"settings"],["teams","Teams",Network,"settings"],["settings","Settings",Settings,"settings"],["audit","Audit history",ScrollText,"audit"],["jobs","Mail queue",Mail,"jobs"],["system","System health",Activity,"settings"]
] as const;
async function Workspace(props:PageProps<"/[...slug]">){
 const {slug}=await props.params;
 const raw=await props.searchParams;
 const params:Params={};
 for(const [key,value] of Object.entries(raw))if(typeof value==="string")params[key]=value;
 const member=await requireMember();
 const {organizationId}=member;
 const db=getDb();
 const unread=await db.notification.count({where:{organizationId,recipientId:member.id,readAt:null}});
 const [base,section,item]=slug;
 const nav=adminLinks.filter(([, , ,domain])=>orgAccess(member,domain+".view"));
 const domains=Object.keys(modules).filter(k=>can(member,k+".view"));
 let content;
 if(base==="403")content=<Card title="Access denied"><p>Your role does not include access to this page.</p><Link href="/dashboard">Back to dashboard</Link></Card>;
 else if(base==="dashboard"){
 const users=orgAccess(member,"users.view")?await db.user.count({where:{organizationId,status:"active"}}):null;
 content=<><Heading title={"Welcome, "+member.displayName.split(" ")[0]}/><div className="grid2"><Card title="Your workspace"><p>{member.organization.name} · {member.organization.timezone}</p><div className="row">{member.assignments.map(a=><span key={a.id} className="badge">{a.role.name}</span>)}</div><Link href="/profile">Manage profile</Link></Card>
 {users!==null&&<Card title="Staff"><h1>{users} active</h1><Link href="/admin/users">Manage staff</Link></Card>}</div></>
 const totals=await Promise.all(domains.slice(0,8).map(async kind=>({kind,count:await db.workRecord.count({where:scope(member,kind)})})));
 content=<>{content}<div className="stats">{totals.map(({kind,count})=><Link className="panel" href={recordPath(kind)} key={kind}>{modules[kind].label}<strong>{count}</strong></Link>)}</div></>;
 }else if(base==="search"){
 const q=params.q?.trim().slice(0,100)||"";
 const results=q.length<2?[]:await db.workRecord.findMany({where:{AND:[visible(member),{OR:[{title:{contains:q,mode:"insensitive"}},{number:{contains:q,mode:"insensitive"}}]}]},take:50,orderBy:{updatedAt:"desc"}});
 content=<><Heading title="Search"/><Card title={q.length<2?"Enter two or more characters":results.length+" matching records"}>{results.map(r=><RecordLink row={r} key={r.id}/>)}</Card></>;
 }else if(["admin","profile","notifications"].includes(base)){
 if(item&&item!=="new"&&!/^[0-9a-f-]{36}$/.test(item))notFound();
 content=<Admin member={member} slug={slug} params={params}/>
 }else content=<Records member={member} slug={slug} params={params}/>;
 return <div className={"workspace "+(member.preferences?.theme||"system")}>
 <Sidebar><Brand/><nav><Link className={base==="dashboard"?"selected":""} href="/dashboard" title="Dashboard"><LayoutDashboard/><span>Dashboard</span></Link>
 {domains.length>0&&<h3>Workspace</h3>}{domains.map(k=><Link key={k} href={recordPath(k)} title={modules[k].label} className={slug.join("/").startsWith(modules[k].path)?"selected":""}><Folder/><span>{modules[k].label}</span></Link>)}
 {nav.length>0&&<h3>Administration</h3>}{nav.map(([key,label,Icon])=><Link key={key} href={"/admin/"+key} title={label} className={section===key?"selected":""}><Icon/><span>{label}</span></Link>)}</nav></Sidebar>
 <div className="work"><header><span className="crumb">{slug.filter(s=>s.length<32).join(" / ").replaceAll("-"," ")}</span>
 <form className="global-search" action="/search"><Search size={16}/><input type="search" name="q" minLength={2} placeholder="Search records" aria-label="Search workspace" defaultValue={base==="search"?params.q:""}/></form>
 <div className="row"><Link className="icon" href="/notifications" aria-label={unread+" unread notifications"}><Bell/>{unread||null}</Link>
 <Link className="avatar" title={member.displayName} href="/profile">{member.displayName.slice(0,1)}</Link><SignOut/></div></header>
 <main className="stack">{params.saved&&<div role="status" className="notice">Changes saved.</div>}{content}</main></div>
 </div>
}
export default function Page(props:PageProps<"/[...slug]">){return <Suspense fallback={<main className="empty" aria-busy="true">Opening workspace…</main>}><Workspace {...props}/></Suspense>}
