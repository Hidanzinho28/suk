'use strict';
const assert=require('node:assert/strict'),crypto=require('node:crypto');
const {createService}=require('../osuk-server/torviko-commerce.cjs');
const {createService:router}=require('../osuk-server/commerce-router.cjs');
const core=require('../public/commerce-core.js');
const env={TORVIKO_API_KEY:'tvk_live_OFFLINE_TEST_KEY'},rows=new Map(),calls=[];
let clock=Date.now(),failure=null,loseReply=false,override=null,expectedName='';
const pix=cents=>'0002015405'+(cents/100).toFixed(2)+'5802BR5904OSUK6009SAO PAULO6304ABCD';
const fetcher=async(url,options)=>{
  assert(url.startsWith('https://api.torviko.com.br/v1/payments'));
  assert.equal(options.headers.Authorization,'Bearer '+env.TORVIKO_API_KEY);assert.equal(options.redirect,'error');
  calls.push({url,method:options.method,body:options.body,key:options.headers['Idempotency-Key']});
  if(failure==='network')throw Error('offline');
  if(failure==='html')return {ok:false,status:502,json:async()=>{throw Error('HTML');}};
  if(failure)return {ok:false,status:failure.http,headers:{get:key=>key==='retry-after'?'5':key==='request-id'?'test-request-id-123':null},json:async()=>({error:{code:failure.code,message:env.TORVIKO_API_KEY+' Ana Silva cliente@example.com',issues:failure.issues}})};
  if(options.method==='POST'){
    assert(/^osuk-[a-f0-9-]{36}$/.test(options.headers['Idempotency-Key']));
    const input=JSON.parse(options.body);
    assert.deepEqual(Object.keys(input),['amount_cents','method','description','customer','metadata']);assert.equal(input.method,'PIX');
    assert.equal(input.customer.name,expectedName);assert.equal(input.customer.email,'cliente@example.com');assert.equal(input.customer.document,undefined);
    assert.equal(typeof input.metadata,'object');assert.equal(input.metadata.attempt,options.headers['Idempotency-Key'].slice(5));
    let row=rows.get(options.headers['Idempotency-Key']);
    if(!row){
      row={object:'payment',id:'txn_'+crypto.randomUUID(),kind:'charge',method:'PIX',amount_cents:input.amount_cents,currency:'BRL',livemode:true,
        status:'PENDING_PAYMENT',confirmed_at:null,refunded_cents:0,expires_at:new Date(clock+1800000).toISOString(),pix:{copy_paste:pix(input.amount_cents)},metadata:input.metadata};
      rows.set(options.headers['Idempotency-Key'],row);
    }
    if(loseReply){loseReply=false;throw Error('reply lost after creation');}
    return {ok:true,status:201,json:async()=>({...row,...override})};
  }
  assert.equal(options.headers['Idempotency-Key'],undefined);
  const row=[...rows.values()].find(r=>url.endsWith('/'+r.id));assert(row,'Unknown payment');
  return {ok:true,status:200,json:async()=>({...row,...override})};
};
const service=extra=>createService({env,fetcher,clock:()=>clock,...extra});
const purchase=pack=>({pack,email:'cliente@example.com',paymentMethod:'pix',amount:1,status:'CONFIRMED'});
(async()=>{
  for(const [pack,cents] of [['ultra',3590],['valorant',2290],['completo',1790]]){
    const key=crypto.randomUUID(),body=purchase(pack),draft=await service().prepare(body,key),before=calls.length;
    assert(core.token(draft.accessToken));assert(draft.accessToken.startsWith('osukt1_'));
    assert.deepEqual((await service().current(draft.accessToken)).files,[]);assert.equal(calls.length,before);
    const created=await service().createOrder(body,key,'offline',draft.accessToken),row=rows.get('osuk-'+key);
    assert.equal(created.order.amountCents,cents);assert.equal(created.order.status,'pending');assert.equal(created.order.lookupPending,false);
    assert.equal(created.order.pix.copyPaste,pix(cents));assert.deepEqual(created.order.files,[]);
    const png=Buffer.from(created.order.pix.qrCodeBase64.split(',')[1],'base64');assert(png.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])));
    row.status='CONFIRMED';row.confirmed_at=new Date(clock).toISOString();
    const approved=await router({env,fetcher,clock:()=>clock}).current(created.accessToken);
    assert.equal(approved.status,'approved');assert.equal(approved.files.length,1);assert(approved.tutorialUrl.startsWith('https://youtu.be/'));
    const posts=calls.filter(c=>c.method==='POST').length;
    await service().createOrder({...body,recoverOnly:true},key,'offline',created.accessToken);
    assert.equal(calls.filter(c=>c.method==='POST').length,posts,'Recibo com ID consulta, não cria');
    const recoverStart=calls.length,recordCount=rows.size;
    const recovered=await service().createOrder({...body,recoverOnly:true},key,'offline',draft.accessToken);
    assert.equal(recovered.order.status,'approved');assert.equal(rows.size,recordCount);
    assert.deepEqual(calls.slice(recoverStart).map(c=>c.method),['POST','GET'],'Reaproveitamento pago precisa de GET');
    for(const bad of [{object:'withdrawal'},{kind:'deposit'},{method:'CARD'},{amount_cents:1},{id:'txn_other'},{currency:'USD'},
      {livemode:false},{metadata:{}},{metadata:{...row.metadata,attempt:crypto.randomUUID()}},{subaccount_id:'sacc_other'},
      {status:'paid'},{confirmed_at:null},{refunded_cents:10},{refunded_cents:'0'}]){
      override=bad;await assert.rejects(service().current(created.accessToken),e=>e.status===502);
    }
    override=null;
    for(const [status,mapped] of [['FAILED','rejected'],['CANCELED','cancelled'],['EXPIRED','cancelled'],['REFUNDED','refunded'],['PARTIALLY_REFUNDED','refunded'],['DISPUTED','rejected']]){
      override={status};const order=await service().current(created.accessToken);assert.equal(order.status,mapped);assert.deepEqual(order.files,[]);assert.equal(order.pix,undefined);
    }
    override={status:'PROCESSING'};assert.deepEqual((await service().current(created.accessToken)).files,[]);override=null;
    const tampered=created.accessToken.slice(0,30)+(created.accessToken[30]==='A'?'B':'A')+created.accessToken.slice(31);
    await assert.rejects(service().current(tampered),e=>e.code==='ORDER_ACCESS_INVALID');
    await assert.rejects(service({env:{TORVIKO_API_KEY:'tvk_live_ROTATED'}}).current(created.accessToken),e=>e.status===401);
    await assert.rejects(service().createOrder({...body,email:'outra@example.com'},key,'ip',draft.accessToken),e=>e.status===409);
  }
  const body=purchase('ultra'),key=crypto.randomUUID(),draft=await service().prepare(body,key),before=rows.size;
  loseReply=true;await assert.rejects(service().createOrder(body,key,'ip',draft.accessToken),e=>e.status===502);
  const originalCall=calls.at(-1);
  const recovered=await service().createOrder({...body,recoverOnly:true},key,'ip',draft.accessToken);
  assert.equal(rows.size,before+1);assert.equal(calls.at(-1).key,originalCall.key);assert.equal(calls.at(-1).body,originalCall.body);
  assert.deepEqual(recovered.order.files,[]);
  const oldClock=clock;clock+=23*3600000;const noCall=calls.length;
  await assert.rejects(service().createOrder({...body,recoverOnly:true},key,'ip',draft.accessToken),e=>e.code==='PIX_ATTEMPT_UNCONFIRMED');
  assert.equal(calls.length,noCall,'Não repete POST fora da janela segura');
  assert.equal((await service().current(recovered.accessToken)).status,'pending','ID continua consultável após janela');clock=oldClock;
  for(const item of [{http:401,code:'unauthenticated'},{http:403,code:'forbidden'},{http:409,code:'idempotency_in_progress'},{http:422,code:'idempotency_key_reused'},{http:429,code:'rate_limited'},{http:503,code:'provider_unavailable'}]){
    failure=item;await assert.rejects(service().createOrder(body,key,'ip',draft.accessToken),e=>e.message.includes(item.code)&&!e.message.includes(env.TORVIKO_API_KEY)&&!e.message.includes('Ana Silva')&&([409,429,503].includes(item.http)?e.retryAfter===5:true));
  }
  failure='html';await assert.rejects(service().current(recovered.accessToken),e=>e.status===502);failure=null;
  failure={http:422,code:'validation_error',issues:[{path:'customer.name',message:'Nome obrigatório: '+env.TORVIKO_API_KEY},{path:'sensitive.'+env.TORVIKO_API_KEY,message:'cliente@example.com'}]};
  await assert.rejects(service().createOrder(body,key,'ip',draft.accessToken),e=>e.message.includes('recusou o nome vazio')&&!e.message.includes(env.TORVIKO_API_KEY)&&!e.message.includes('cliente@example.com'));
  failure={http:422,code:'validation_error',issues:[{path:'customer.email',message:'cliente@example.com'},{path:'amount_cents',message:'muito baixo'}]};
  await assert.rejects(service().createOrder(body,key,'ip',draft.accessToken),e=>e.message.includes('e-mail, valor do pack')&&!e.message.includes('cliente@example.com'));
  failure=null;
  // Fixture do recibo v1 da versão anterior: conserva nome real já fornecido e corpo do retry.
  const legacyKey=crypto.randomUUID(),secret=crypto.createHmac('sha256',env.TORVIKO_API_KEY).update('OSUK Torviko receipt v1').digest();
  const legacyId='osukt_'+crypto.createHmac('sha256',secret).update(JSON.stringify(['ultra','cliente@example.com','Ana Silva',legacyKey,3590])).digest('base64url');
  const legacyOrder={v:1,id:legacyId,key:legacyKey,pack:'ultra',email:'cliente@example.com',name:'Ana Silva',amountCents:3590,issuedAt:clock,expiresAt:clock+30*86400000,providerId:null,pixExpiresAt:null,brCode:null};
  const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',secret,iv),encrypted=Buffer.concat([cipher.update(JSON.stringify(legacyOrder)),cipher.final()]);
  const legacyToken='osukt1_'+Buffer.concat([iv,cipher.getAuthTag(),encrypted]).toString('base64url');
  expectedName='Ana Silva';const legacyRecovered=await service().createOrder({...body,recoverOnly:true},legacyKey,'ip',legacyToken);assert.equal(legacyRecovered.order.status,'pending');expectedName='';
  const beforeKey=calls.length;
  for(const invalid of ['', 'tvk_test_OFFLINE','ps_live_OTHER'])await assert.rejects(service({env:{TORVIKO_API_KEY:invalid}}).prepare(body,crypto.randomUUID()),e=>e.status===503);
  assert.equal(calls.length,beforeKey);
  console.log('Torviko: 3 packs, apenas e-mail, nome vazio sem dado inventado, centavos, Bearer, idempotência/23h, resposta perdida, QR, confirmação GET, estornos/disputas, ambiente e recibos. Testes offline; nenhuma cobrança real.');
})().catch(e=>{console.error(e);process.exitCode=1;});
