export const administration=["users","roles","settings","audit","jobs"];
export const operations=["customers","prospects","leads","activities","followups","products","packages","price-lists","quotes","orders","invoices","payments","credit-notes","projects","contracts","renewals","commissions","payouts","targets","evaluations","approvals","reports"];
export const roleDomains:Record<string,string[]>={
 "System administrator":administration,
 "Executive":operations,
 "Sales manager":["customers","prospects","leads","activities","followups","products","packages","quotes","orders","targets","approvals","reports"],
 "Salesperson":["customers","prospects","leads","activities","followups","products","packages","quotes"],
 "Back office":["customers","orders","projects","contracts","renewals","followups"],
 "Finance":["customers","orders","invoices","payments","credit-notes","commissions","payouts","reports"],
 "Project officer":["projects","followups"],
 "Auditor":[...operations,"audit"],
};
export const actions=["view","create","update","approve","export"];
export function initialActions(role:string,domain:string){
 if(role==="Auditor"||domain==="audit"||domain==="reports") return ["view","export"];
 if(role==="Salesperson" && ["products","packages"].includes(domain))return ["view"];
 return actions.filter(a=>a!=="approve"||["Executive","Sales manager","Finance"].includes(role));
}
