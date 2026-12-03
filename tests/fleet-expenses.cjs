const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
function load(file, modules={}, env={}) {
  const exports={};
  const js=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText;
  vm.runInNewContext(js,{exports,require:id=>modules[id]||require(id),process:{env},console});
  return exports;
}
const {expenseDay,expenseMonth}=load('lib/domain/expense-calendar.ts');
test('fleet reports and new receipts share Panama midnight and leap-year month boundaries',()=>{
  const before=new Date('2026-01-01T04:59:59Z'), after=new Date('2026-01-01T05:00:00Z');
  assert.equal(expenseDay(before),'2025-12-31');assert.equal(expenseMonth(before).from,'2025-12-01');
  assert.equal(expenseDay(after),'2026-01-01');assert.equal(expenseMonth(after).to,'2026-01-31');
  assert.equal(expenseMonth(new Date('2024-02-20T12:00:00Z')).to,'2024-02-29');
});
function repository(onRead) {
  let calls=0;
  const database={from(table){
    assert.equal(table,'boat_expenses'); let columns;const filters={};
    const query={select(s){columns=s;return this;},order(){return this;},eq(k,v){filters[k]=v;return this;},gte(){return this;},lte(){return this;},
      async range(from,to){return onRead({from,to,columns,filters,read:++calls});}};
    return query;
  }};
  return new (load('lib/repo/supabaseRepo.ts',{'../supabase/client':{getSupabaseBrowserClient:()=>database}}).SupabaseRepo)();
}
const rows=Array.from({length:612},(_,i)=>({id:'r'+i,boat_id:'n',expense_date:'2026-03-14',amount_usd:i+1,updated_at:'1',category:'mantenimiento'}));
const response=(items,from,to)=>({data:items.slice(from,Math.min(from+80,to+1)),count:items.length,error:null});
test('all 612 expenses are returned even with an 80-row provider limit',async()=>{
  const repo=repository(({from,to,filters})=>{assert.equal(filters.boat_id,'n');return response(rows,from,to);});
  const expenses=await repo.listExpenses({boatId:'n'});
  assert.equal(expenses.length,612);assert.equal(new Set(expenses.map(x=>x.id)).size,612);
  assert.equal(expenses.reduce((sum,row)=>sum+row.amountUsd,0),187578);
});
test('same-count update during paging retries and returns the amended total',async()=>{
  const items=rows.slice();let changed=false;
  const repo=repository(({from,to,columns})=>{if(!changed&&columns==='id,updated_at'){changed=true;items[0]={...items[0],updated_at:'2',amount_usd:501};}return response(items,from,to)});
  const expenses=await repo.listExpenses();assert.equal(expenses[0].amountUsd,501);assert(changed);
});
test('incomplete pages cannot become a partial financial report',async()=>{
  const repo=repository(({from,to})=>from===0?response(rows,from,to):{data:[],count:612,error:null});
  await assert.rejects(repo.listExpenses(),/cambiaron/);
});
function invoice({user,role,readError}){
  let calls=0;
  class Anthropic {messages={create:async()=>{calls++;return {content:[{type:'text',text:'{"vendor":"QA"}'}]};}}}
  const sb={auth:{getUser:async()=>({data:{user},error:null})},from:()=>({select(){return this},eq(){return this},maybeSingle:async()=>({data:{role},error:readError})})};
  const handler=load('app/api/scan-invoice/route.ts',{'@anthropic-ai/sdk':Anthropic,'next/server':{NextResponse:Response},'@supabase/supabase-js':{createClient:()=>sb},'@/lib/permissions':load('lib/permissions.ts')},{ANTHROPIC_API_KEY:'qa',NEXT_PUBLIC_SUPABASE_URL:'https://qa.invalid',NEXT_PUBLIC_SUPABASE_ANON_KEY:'qa'}).POST;
  return {call:(token,input)=>handler(new Request('https://qa.invalid/factura',{method:'POST',headers:token?{authorization:'Bearer '+token}:{},body:JSON.stringify(input)})),called:()=>calls};
}
test('receipt OCR only reaches the provider with a verified expense role',async()=>{
  const payload={imageBase64:'YQ==',mediaType:'image/png'};
  for(const [role,user,token,error,status] of [['admin',{id:'a'},null,null,401],['admin',null,'test',null,401],['lector',{id:'r'},'test',null,403],['gestor',{id:'s'},'test',new Error('offline'),503],['gestor',{id:'g'},'test',null,200],['admin',{id:'a'},'test',null,200]]){
    const qa=invoice({role,user,readError:error});assert.equal((await qa.call(token,payload)).status,status);assert.equal(qa.called(),status===200?1:0);
  }
  const qa=invoice({role:'admin',user:{id:'a'}});assert.equal((await qa.call('test',null)).status,400);assert.equal(qa.called(),0);
});
