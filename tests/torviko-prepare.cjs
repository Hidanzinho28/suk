'use strict';
const assert=require('node:assert/strict'),crypto=require('node:crypto');
const prepare=require('../api/orders/prepare.js'),health=require('../api/health.js');
const originalKey=process.env.TORVIKO_API_KEY,originalFetch=global.fetch;
let status,value,networkCalls=0;
const response={setHeader(){},set statusCode(n){status=n;},end(text){value=JSON.parse(text);}};
const req={method:'POST',headers:{host:'novo-osuk.vercel.app',origin:'https://novo-osuk.vercel.app','content-type':'application/json','idempotency-key':crypto.randomUUID()},
  body:{pack:'ultra',email:'cliente@example.invalid',paymentMethod:'pix'}};
(async()=>{
  global.fetch=async()=>{networkCalls++;throw Error('A preparação não deve chamar o gateway');};
  process.env.TORVIKO_API_KEY='tvk_live_OFFLINE_TEST';
  await health({method:'GET'},response);assert.equal(status,200);assert.equal(value.provider,'Torviko');
  await prepare(req,response);assert.equal(status,200);assert(value.accessToken.startsWith('osukt1_'));assert.equal(value.order.status,'pending');assert.deepEqual(value.order.files,[]);
  assert.equal(networkCalls,0,'Preparar não chama Torviko: não é uma rejeição 401 da chave no gateway');
  delete process.env.TORVIKO_API_KEY;await prepare(req,response);assert.equal(status,503);assert(value.error.includes('TORVIKO_API_KEY'));
  assert.equal(networkCalls,0);
  console.log('Preparação da API: e-mail sem nome retorna JSON 200 com chave configurada, 503 sem chave e nenhuma chamada ao gateway.');
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>{global.fetch=originalFetch;if(originalKey===undefined)delete process.env.TORVIKO_API_KEY;else process.env.TORVIKO_API_KEY=originalKey;});
