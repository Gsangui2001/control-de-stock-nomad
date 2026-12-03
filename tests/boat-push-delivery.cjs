const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript');
test('absent or malformed notification credentials return 401, and only authorized dispatch can flush',async()=>{
  const src=fs.readFileSync('app/api/boat-push/route.ts','utf8');
  const js=ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const exports={};let flushes=0;
  const modules={'next/server':{NextResponse:Response},'node:crypto':require('node:crypto'),'@/lib/boat-push':{flushBoatPush:async()=>{flushes++;return {configured:false,sent:0}}}};
  vm.runInNewContext(js,{exports,require:id=>modules[id],Buffer,process:{env:{CRON_SECRET:'abc'}}});
  for(const auth of ['', 'Bearer abñ','Bearer abc']){
    const res=await exports.GET(new Request('https://fixture.invalid',{headers:{authorization:auth}}));
    assert.equal(res.status,auth==='Bearer abc'?200:401);
  }
  assert.equal(flushes,1);
});
test('notification click opens the matching local boat screen',async()=>{
  const handlers={},opened=[],notifications=[];
  const self={location:{origin:'https://fixture.invalid'},addEventListener:(name,fn)=>{handlers[name]=fn},registration:{showNotification:(title,opts)=>notifications.push({title,opts})}};
  vm.runInNewContext(fs.readFileSync('public/a-bordo/push-sw.js','utf8'),{self,URL,clients:{openWindow:href=>opened.push(href)}});
  const route='/a-bordo/index.html?boat=qa';
  handlers.push({data:{json:()=>({title:'Stock',body:'Llegó una caja',url:route})},waitUntil(){}});
  handlers.notificationclick({notification:{data:notifications[0].opts.data,close(){}},waitUntil(){}});
  assert.deepEqual(opened,['https://fixture.invalid'+route]);
  const manifest=JSON.parse(fs.readFileSync('public/manifest.json','utf8'));
  assert.equal(manifest.display,'standalone');for(const icon of manifest.icons)assert(fs.existsSync('public'+icon.src));
});
