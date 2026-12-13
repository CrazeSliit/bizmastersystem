"use client";
import {useState} from "react";
import {Plus,Trash2} from "lucide-react";
import {calculate,Amount} from "@/lib/pricing";
type Item={id:string;product:string;quantity:string;discount:string;mode:string;price:string};
export function ItemGrid({products,initial,customPrice}:{products:{id:string;label:string;price:string;tax:string}[];initial:Item[];customPrice:boolean}){
 function blank(id:string){return {id,product:"",quantity:"1",discount:"0",mode:"fixed",price:""}}
 const [items,set]=useState(initial.length?initial:[blank("initial")]);
 function change(id:string,patch:Partial<Item>){set(rows=>rows.map(r=>r.id===id?{...r,...patch}:r))}
 const lines=items.map(row=>{
 const product=products.find(p=>p.id===row.product);
 try{return calculate([{price:customPrice?row.price:product?.price??"",quantity:row.quantity,discount:row.discount,percentage:row.mode==="percent",taxRate:product?.tax??""}]).total}catch{return null}
 });
 return <section className="stack"><h2>Items</h2>
 {items.map((r,i)=><div className="line" key={r.id}>
 <label>Product<select required name="product" value={r.product} onChange={e=>change(r.id,{product:e.target.value})}><option value="">Choose product</option>{products.map(p=><option key={p.id} value={p.id}>{p.label} · {p.price}</option>)}</select></label>
 {customPrice&&<label>Price<input required type="number" name="unitPrice" min="0" step=".0001" value={r.price} onChange={e=>change(r.id,{price:e.target.value})}/></label>}
 <label>Quantity<input required type="number" min=".0001" step=".0001" name="quantity" value={r.quantity} onChange={e=>change(r.id,{quantity:e.target.value})}/></label>
 <label>Discount<input type="number" min="0" step=".0001" name="lineDiscount" value={r.discount} onChange={e=>change(r.id,{discount:e.target.value})}/></label>
 <label>Unit<select name="mode" value={r.mode} onChange={e=>change(r.id,{mode:e.target.value})}><option value="fixed">LKR</option><option value="percent">%</option></select></label>
 <strong>{lines[i]??"—"}</strong><button className="icon" type="button" disabled={items.length===1} aria-label="Remove item" onClick={()=>set(items.filter(x=>x.id!==r.id))}><Trash2/></button></div>)}
 <div className="between"><button type="button" className="secondary" onClick={()=>set([...items,blank(crypto.randomUUID())])}><Plus/>Add item</button><strong>Before order discount · LKR {lines.every(n=>n!==null)?Amount.sum(...lines).toFixed(2):"—"}</strong></div></section>
}
