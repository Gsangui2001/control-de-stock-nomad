const assert=require('node:assert/strict');
const test=require('node:test');
const {readFileSync}=require('node:fs');
const vm=require('node:vm');
const ts=require('typescript');
const {receiptBoat,toCents,receiptCategoryHint,intakeData,validateReceipt,validateIntakeApply}=loadLib();
function loadLib(){
 const js=ts.transpileModule(readFileSync('lib/boat-intake.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const exports={};vm.runInNewContext(js,{exports,require});return exports;
}
const doc=(extra={})=>intakeData.parse({supplier:'Ticket de prueba',reference:'QA-1',date:'2026-01-01',currency:'USD',total:30.01,receipt:{destination:'nomade',tax:2,discount:1,fee:0},items:[
 {name:'Pollo',quantity:2,unit:'kg',area:'gastronomia',location:'Heladera',lineTotal:15.01,receiptCategory:'carne_pescado'},
 {name:'Agua',quantity:3,unit:'botella',area:'gastronomia',location:'Depósito',lineTotal:14,receiptCategory:'bebida'}
],...extra});
test('mixed purchase reconciles printed total exactly and keeps stock metadata',()=>{
 const d=doc();assert.equal(validateReceipt('purchase',d).destination,'nomade');
 assert.equal(validateIntakeApply('purchase',d),d);assert.equal(d.items[0].lineTotal,15.01);
 assert.equal(receiptCategoryHint('Pollo fresco'),'carne_pescado');
 assert.equal(receiptCategoryHint('Jabón'),'limpieza');
 assert.equal(receiptCategoryHint('Gasoil dinghy'),'combustible');
 assert.equal(receiptCategoryHint('??470'),'');
});
test('reject when amount differs by a cent, or a line is unreadable',()=>{
 assert.throws(()=>validateReceipt('purchase',doc({total:30})),/no coincide/);
 let d=doc();d.items[0].lineTotal=null;assert.throws(()=>validateReceipt('purchase',d),/renglón/);
 d=doc();d.receipt.tax=null;assert.throws(()=>validateReceipt('purchase',d),/descuentos/);
 assert.equal(toCents(0.29),29);assert.equal(toCents(1.001),null);
});
test('logistics is an expense-only destination and no location is invented',()=>{
 const d=doc({total:50,receipt:{destination:'logistica',tax:0,discount:0,fee:0},
  items:[{name:'Flete en lancha',quantity:null,unit:'',area:'',location:'',lineTotal:50,receiptCategory:'transporte'}]});
 assert.equal(validateReceipt('expense',d).destination,'logistica');assert.equal(validateIntakeApply('expense',d),d);
 assert.throws(()=>validateReceipt('purchase',d),/no entradas/);
 assert.equal(receiptBoat('Nómadé'),'nomade');assert.equal(receiptBoat('Pink Flamingo'),'pink_flamingo');
 assert.equal(receiptBoat('Nomad old'),null);
});
test('frontend preview matches the same total and reports a cent missing',()=>{
 const root={document:{addEventListener(){}},setInterval(){},esc:v=>String(v??'')};
 vm.createContext(root);vm.runInContext(readFileSync('public/a-bordo/intake.js','utf8'),root);
 assert.match(root.receiptTotals(doc()),/Carne\/pescado: 15.01 USD/);
 assert.match(root.receiptTotals(doc()),/Cuadra con el total impreso: 30.01 USD/);
 assert.match(root.receiptTotals(doc({total:30})),/Diferencia: 0.01 USD/);
 assert.match(root.receiptTotals(doc({items:[]})),/Faltan importes/);
});
function loadRoute({rpc,scan}){
 const js=ts.transpileModule(readFileSync('app/api/boat-intake/[operation]/route.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
 const exports={};
 const modules={
  'next/server':{NextResponse:{json:(body,options)=>({body,status:options.status})}},
  '@supabase/supabase-js':{createClient:()=>({rpc:(_name,{operation,payload})=>({abortSignal:async()=>({data:await rpc(operation,payload)})})})},
  '@anthropic-ai/sdk':class {constructor(){this.messages={create:scan};}},
  '@/lib/boat-intake':loadLib(),'@/lib/boat-push':{flushBoatPush:async()=>{}},
  '@/lib/boat-photo-review':require('../lib/boat-photo-review.ts'),
 };
 vm.runInNewContext(js,{exports,require:id=>modules[id]??require(id),AbortSignal,Buffer,process:{env:{BOAT_CONTROL_SERVER_SECRET:'fixture',ANTHROPIC_API_KEY:scan?'fixture':undefined}}});
 return (op,payload)=>exports.POST({method:'POST',cookies:{get:()=>({value:'fixture'})},headers:{get:k=>k==='content-type'?'application/json':null},text:async()=>JSON.stringify(payload)},{params:{operation:op}});
}
const boat='6bf8e2dceb8157d62159ae7bd29967fd',key='00000000-0000-4000-8000-000000000007';
test('route detects an unreadable line before any RPC can write; verified purchase reaches the atomic routine',async()=>{
 const calls=[];const call=loadRoute({rpc:async(op,p)=>{calls.push(op);return op==='fleet_stock'?[{id:boat,name:'Nomade'}]:{status:'applied'};}});
 const base={boat,key,kind:'purchase',revision:3,confirmed:true,source:{text:'fixture',photos:[]}};
 assert.equal((await call('ticket_confirm',{...base,data:doc({total:30})})).status,400);assert.deepEqual(calls,[]);
 assert.equal((await call('ticket_confirm',{...base,data:doc()})).body.status,'applied');assert.deepEqual(calls,['fleet_stock','ticket_confirm']);
 const pink=doc();pink.receipt.destination='pink_flamingo';
 assert.equal((await call('ticket_confirm',{...base,data:pink})).status,400);assert.deepEqual(calls,['fleet_stock','ticket_confirm','fleet_stock']);
});
test('expense confirmation preserves destination and reuses deterministic identifiers without adding stock',async()=>{
 const calls=[];let completed=false;
 const call=loadRoute({rpc:async(op,p)=>{calls.push({op,p});if(op==='fleet_stock')return [{id:boat,name:'Nomade'}];
 if(op==='submit')return {id:key,status:completed?'applied':'pending'};
 completed=true;return {id:key,status:'applied'};}});
 const data=doc();data.receipt.destination='pink_flamingo';
 const input={boat,key,kind:'expense',revision:3,confirmed:true,source:{text:'fixture',photos:[]},data};
 assert.equal((await call('expense_confirm',input)).body.status,'applied');assert.equal((await call('expense_confirm',input)).body.alreadyApplied,true);
 assert.equal(calls[1].p.key,calls[4].p.key);assert.equal(calls[2].p.data.receipt.destination,'pink_flamingo');
 assert.deepEqual(calls.map(x=>x.op),['fleet_stock','submit','apply','fleet_stock','submit']);
});
test('AI reads the printed renglones but cannot override the operator destination',async()=>{
 const data=doc();data.receipt.destination='pink_flamingo';
 const call=loadRoute({rpc:async()=>({ok:true}),scan:async()=>({stop_reason:'end_turn',content:[{type:'text',text:JSON.stringify(data)}]})});
 const r=await call('scan',{boat,destination:'nomade',images:['data:image/png;base64,YQ=='],text:''});
 assert.equal(r.status,200);assert.equal(r.body.mode,'ai');assert.equal(r.body.data.receipt.destination,'nomade');assert.equal(r.body.data.items[0].lineTotal,15.01);
});
