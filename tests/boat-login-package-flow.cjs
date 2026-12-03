const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const os = require('node:os'), assert = require('node:assert/strict'), {createRequire} = require('node:module');
// From the repository root: node tests/boat-login-package-flow.cjs
// Requires Node 24, project dependencies, @electric-sql/pglite with pgcrypto,
// and Playwright Chromium. Set CHROMIUM_BIN to use an existing installation.
const repo=path.resolve(__dirname,'..');
const deps=createRequire(path.join(repo,'package.json'));
const pdeps=deps;
const {PGlite}=pdeps('@electric-sql/pglite'),{pgcrypto}=pdeps('@electric-sql/pglite/contrib/pgcrypto');
const {NextRequest}=deps('next/server'),ts=deps('typescript');
const {chromium}=deps(process.env.PLAYWRIGHT_MODULE || 'playwright');
const sqlDir=path.join(repo,'supabase/migrations');
const sql=n=>fs.readFileSync(path.join(sqlDir,fs.readdirSync(sqlDir).find(f=>f.startsWith(n))),'utf8');
const env={BOAT_CONTROL_SERVER_SECRET:'local-fixture-for-boat',NEXT_PUBLIC_SUPABASE_URL:'https://postgres.fixture',NEXT_PUBLIC_SUPABASE_ANON_KEY:'local-public-fixture',VERCEL_ENV:'development'};
const salt=()=>crypto.randomBytes(16).toString('hex'),pwd=()=>crypto.randomBytes(20).toString('hex');
const testKey=pwd(),dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'abordo-real-login-')),notes=[];
const hashPassword=(pw,s=salt())=>s+':'+crypto.pbkdf2Sync(pw,s,310000,32,'sha256').toString('hex');
let db,browser,bridgeHits=0,foreign=0;
const log=(label,observed)=>{notes.push({label,observed});console.log(label,observed)};
async function open(){db=new PGlite(dataDir,{extensions:{pgcrypto}});await db.waitReady;}
const service=new Set(['boat_control_rpc','boat_stockroom_package_rpc']);
const rpcFetch=async(input,init)=>{
 const req=new Request(input,init),url=new URL(req.url),name=url.pathname.split('/').at(-1);
 assert.equal(url.origin,'https://postgres.fixture');assert(service.has(name),name);bridgeHits++;
 const {server_key,operation,payload}=await req.json();
 try {const result=(await db.query('select public.'+name+'($1,$2,$3::jsonb) as value',[server_key,operation,JSON.stringify(payload)])).rows[0].value;
 return Response.json(result);}
 catch(e){return Response.json({message:e.message,code:e.code,details:null,hint:null},{status:400});}
};
const cache=new Map(),supabase=deps('@supabase/supabase-js');
function moduleAt(file){
 if(cache.has(file))return cache.get(file);
 const filename=path.join(repo,file),req=createRequire(filename),out={exports:{}},source=fs.readFileSync(filename,'utf8');
 const resolve=id=>{
  if(id==='@supabase/supabase-js')return {...supabase,createClient:(url,key,options)=>supabase.createClient(url,key,{...options,global:{fetch:rpcFetch}})};
  if(id.startsWith('@/')) {const rel=id.slice(2);return rel.endsWith('.js')?req(path.join(repo,rel)):moduleAt(rel+'.ts');}
  if(id.startsWith('.'))return req(id);
  return deps(id);
 };
 const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
 new Function('require','module','exports','process',js)(resolve,out,out.exports,{env});cache.set(file,out.exports);return out.exports;
}
const api=moduleAt('app/api/boat/[operation]/route.ts'),ops=moduleAt('app/api/boat-ops/[operation]/route.ts');
async function setup(){
 await open();await db.exec('create role anon;create role authenticated;create schema extensions;create extension pgcrypto schema extensions;');
 for(const prefix of ['20261006212349','20261006213500','20261008001830','20261014104404','20261014122718'])await db.exec(sql(prefix));
 await db.query("insert into boat_control.config(secret_hash) values(encode(extensions.digest($1,'sha256'),'hex'))",[env.BOAT_CONTROL_SERVER_SECRET]);
 await db.query("insert into boat_control.accounts(id,name,username,password,admin) values('qa-admin','QA Admin','qa-admin',$1,true)",[hashPassword(testKey)]);
 const fixture=fs.readFileSync(path.join(repo,'tests/boat-warehouse-portions.test.mjs'),'utf8').split('await db.exec(`')[1].split('`);')[0];
 const keep=['operation_receipts','events','notifications','push_subscriptions','push_jobs','stockroom'];
 for(const stmt of fixture.split(';')){const match=/create table boat_control\.(\w+)/i.exec(stmt);if(match&&keep.includes(match[1]))await db.exec(stmt);}
 await db.exec(fixture.match(/insert into boat_control.stockroom[^;]+;/i)[0]);
 const admin=sql('20261124202124'),opsSql=sql('20261023145110'),pack=sql('20261126204807');
 await db.exec(admin.slice(admin.indexOf('create function boat_control.stockroom_match'),admin.indexOf('create function boat_control.stockroom_price')));
 const at=opsSql.indexOf('create function boat_control.stock_delta');await db.exec(opsSql.slice(at,opsSql.indexOf('end $$;',at)+7));
 await db.exec(pack.slice(0,pack.indexOf('-- Carry depot receipts')));await db.exec(sql('20261127174723'));
}
async function browserClient(){
 const ctx=await browser.newContext({serviceWorkers:'block',viewport:{width:390,height:844}});
 await ctx.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url());
  if(url.origin!=='https://abordo.fixture'){foreign++;return route.abort();}
  if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><title>QA</title>'});
  const [moduleName,op]=url.pathname.slice(5).split('/');
  const handler=moduleName==='boat'?api:ops;
  const headers=await request.allHeaders(),method=request.method();
  const nextRequest=new NextRequest(url.toString(),{headers,method,body:['POST','PUT'].includes(method)?request.postData():undefined});
  const res=await handler[method](nextRequest,{params:{operation:op}});
  const resultHeaders=Object.fromEntries(res.headers);
  // CDP expects multiple Set-Cookie fields as newline-separated values.
  const setCookies=res.headers.getSetCookie();if(setCookies.length)resultHeaders['set-cookie']=setCookies.join('\n');
  await route.fulfill({status:res.status,headers:resultHeaders,body:Buffer.from(await res.arrayBuffer())});
 });
 const page=await ctx.newPage();await page.goto('https://abordo.fixture/');
 return {ctx,call:async(endpoint,body)=>page.evaluate(async({endpoint,body})=>{
   const res=await fetch('/api/'+endpoint,{method:body?'POST':'GET',headers:body?{'content-type':'application/json'}:{},body:body?JSON.stringify(body):undefined});
   return {status:res.status,body:await res.json()};
  },{endpoint,body})};
}
async function response(client,endpoint,body,status){
 const res=await client.call(endpoint,body);assert.equal(res.status,status,endpoint+' '+JSON.stringify(res));return res.body;
}
(async()=>{
 try{
  await setup();browser=await chromium.launch({executablePath:process.env.CHROMIUM_BIN || undefined,args:['--disable-gpu','--disable-crash-reporter'],headless:true});
  const admin=await browserClient(),chef=await browserClient(),reader=await browserClient(),another=await browserClient();
  assert.equal((await response(chef,'boat/session',undefined,200)).user,null);
  await response(admin,'boat/login',{username:'qa-admin',password:testKey},200);
  const ck=(await admin.ctx.cookies()).find(c=>c.name==='boat_session');assert(ck?.httpOnly&&ck.secure&&ck.sameSite==='Strict','browser did not accept session cookie');
  assert.equal((await response(admin,'boat/session',undefined,200)).user.admin,true);
  log('Admin login through actual RPC and browser stores HttpOnly/Secure/Strict cookie',true);
  const boat=(await response(admin,'boat/boats',{name:'QA Nomade'},201)).id;
  const other=(await response(admin,'boat/boats',{name:'QA Pacifico'},201)).id;
  for(const [client,role,scope,name] of [[chef,'chef',boat,'qa-chef'],[reader,'lector',boat,'qa-reader'],[another,'chef',other,'qa-other']]){
   const password=pwd();await response(admin,'boat/users',{boat:scope,username:name,password,name,role},201);
   await response(client,'boat/login',{username:name,password},200);
   assert.deepEqual((await response(client,'boat/boats',undefined,200)).map(v=>v.id),[scope]);
  }
  log('Three independent user accounts created via real handler, assigned by boat, logged in from separate browser contexts',true);
  const bytes=(n)=>'data:image/png;base64,'+Buffer.from('synthetic-photo-'+n).toString('base64');
  const pic=async(client,n)=>(await response(client,'boat/photos',{boat,data:bytes(n)},200)).url.split('id=')[1];
  const send={boat,key:crypto.randomUUID(),photo:await pic(admin,1),revision:0,items:[{productId:'soda',packs:1,perPack:24}]};
  const sent=await response(admin,'boat-ops/warehouse_package_send',send,200);assert.equal(sent.status,'in_transit');
  const get='boat-ops/warehouse_package_list?boat='+boat;
  assert.equal((await response(chef,get,undefined,200))[0].id,sent.id);await response(another,get,undefined,403);
  const receipt={boat,id:sent.id,key:crypto.randomUUID(),photo:await pic(chef,2),signature:await pic(chef,3),verified:true};
  await response(reader,'boat-ops/warehouse_package_receive',receipt,403);
  const received=await response(chef,'boat-ops/warehouse_package_receive',receipt,200);assert.equal(received.status,'received');
  await db.close();await open();assert.deepEqual(await response(chef,'boat-ops/warehouse_package_receive',receipt,200),received);
  const final=(await db.query('select (select products from boat_control.stockroom) as ground,(select state from boat_control.boats where id=$1) as onboard',[boat])).rows[0];
  assert.equal(final.ground.find(x=>x.id==='soda').current,120);assert.equal(final.onboard.products[0].current,24);assert.equal(final.onboard.movements.length,1);
  log('Reopen database and retry same signed receipt',{'Tierra':120,barco:24,movimientos:1});
  await response(chef,'boat/logout',{},200);assert.equal((await response(chef,'boat/session',undefined,200)).user,null);
  assert.equal((await response(admin,'boat/session',undefined,200)).user.admin,true);assert.equal((await response(reader,'boat/session',undefined,200)).user.name,'qa-reader');
  assert.equal(foreign,0);log('Logout isolated to its own browser; other sessions retained',true);log('External requests',foreign);log('PostgREST transport calls translated to parameterized in-process SQL',bridgeHits);
 }finally{
   await browser?.close();await db?.close();
   const folder=path.resolve(dataDir);
   if(path.dirname(folder)===path.resolve(os.tmpdir()) && path.basename(folder).startsWith('abordo-real-login-')) fs.rmSync(folder,{recursive:true,force:true});
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
