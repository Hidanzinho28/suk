'use strict';
const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),crypto=require('node:crypto');
const core=require('../public/commerce-core.js'),source=fs.readFileSync(require.resolve('../public/commerce.js'),'utf8');
class Node{
  constructor(){this.hidden=false;this.disabled=false;this.value='';this.handlers={};this.dataset={};this.textContent='';}
  addEventListener(k,f){(this.handlers[k]??=[]).push(f);}
  async emit(k){for(const f of this.handlers[k]||[])await f({preventDefault(){}});}
  setCustomValidity(value){this.invalid=value;}setAttribute(){}removeAttribute(){}focus(){}animate(){}replaceChildren(){}
}
function setup({fetcher,storage=new Map(),provider='Torviko'}={}){
  const selectors=[...new Set([...source.matchAll(/\$\('([^']+)'\)/g)].map(x=>x[1]))];
  const nodes=Object.fromEntries(selectors.filter(x=>x!=='#delivery-thread').map(x=>[x,new Node()]));
  for(const key of ['#payment-order-state','#access-pack','#payment-restart','#payment-restart-note','#payment-previous-access','#payment-recovery'])nodes[key].hidden=true;
  const methods=['pix','card','boleto'].map(value=>Object.assign(new Node(),{value,checked:value==='pix'}));
  const form=nodes['#payment-form'];form.querySelectorAll=()=>methods;form.querySelector=()=>methods.find(x=>x.checked);
  form.reportValidity=()=>!!nodes['#buyer-email'].value&&!!nodes['#buyer-email-confirm'].value&&!nodes['#buyer-email-confirm'].invalid;
  const calls=[],timers=new Map(),celebrations=[];
  const window={OSUK_COMMERCE:core,OSUK_CONFIG:{promotion:{demo:true},commerce:{apiBase:'/api',prepareOrder:true,provider,pollIntervalMs:60000,methods:['pix']}},addEventListener(){},OSUK_APPROVAL_MOTION:{play:()=>celebrations.push('flight')}};
  const context={window,document:{querySelector:s=>nodes[s]||null,createElement:()=>new Node(),addEventListener(){},hidden:false},
    location:{origin:'https://osuk.example',pathname:'/pagamento.html',search:'?pack=ultra',hash:''},history:{replaceState(){}},
    matchMedia:()=>({matches:true}),sessionStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},
    URL,URLSearchParams,Date,AbortController,TextEncoder,Uint8Array,crypto:crypto.webcrypto,
    setTimeout:(fn,delay)=>{const id=crypto.randomUUID();timers.set(id,{fn,delay});return id;},clearTimeout:id=>timers.delete(id),
    fetch:async(url,options)=>{assert.equal(options.credentials,'same-origin');calls.push({url,options});return fetcher(url,options);}};
  vm.runInNewContext(source,context);
  return {nodes,storage,calls,timers,celebrations};
}
const settle=()=>new Promise(r=>setImmediate(r));
const draft='osukt1_'+'D'.repeat(500),receipt='osukt1_'+'R'.repeat(7000);
const pix={copyPaste:'000201'+'0'.repeat(70),expiresAt:new Date(Date.now()+1800000).toISOString(),paymentAmountCents:3590};
const json=value=>({ok:true,status:200,json:async()=>value});
(async()=>{
  let attempts=0;
  const page=setup({fetcher:async(url,options)=>{
    if(url.endsWith('/prepare'))return json({accessToken:draft,order:{pack:'ultra',amountCents:3590,status:'pending'}});
    const body=JSON.parse(options.body);assert.equal(body.buyerName,undefined);
    if(++attempts===1)throw Error('Resposta perdida');
    assert.equal(body.recoverOnly,true);assert.equal(options.headers.Authorization,'Bearer '+draft);
    return json({accessToken:receipt,order:{pack:'ultra',amountCents:3590,status:'pending',pix}});
  }});
  assert.equal(page.nodes['#buyer-name'],undefined);assert(!fs.readFileSync(require.resolve('../public/pagamento.html'),'utf8').includes('buyer-name'));
  page.nodes['#buyer-email'].value=page.nodes['#buyer-email-confirm'].value='cliente@example.com';
  await page.nodes['#payment-form'].emit('submit');const key=page.calls[1].options.headers['Idempotency-Key'];
  assert.equal(page.nodes['#pay-button'].disabled,false);
  await page.nodes['#payment-form'].emit('submit');assert.equal(page.calls.length,3);assert.equal(page.calls[2].options.headers['Idempotency-Key'],key);
  assert.equal(page.calls.filter(c=>c.url.endsWith('/prepare')).length,1);
  assert.equal(page.storage.get('osuk-delivery-access'),receipt);assert.equal(page.nodes['#access-pack'].hidden,true);
  assert.equal(page.nodes['#pix-code'].value,pix.copyPaste);assert(page.storage.has('osuk-pix-attempt-ultra-torviko'));
  assert(!JSON.stringify([...page.storage]).includes('Ana Silva'));assert(!JSON.stringify([...page.storage]).includes('cliente@example.com'));
  const paid=setup({storage:page.storage,fetcher:async()=>json({pack:'ultra',status:'approved',amountCents:3590})});
  await settle();assert.equal(paid.nodes['#access-pack'].hidden,false);assert.equal(paid.celebrations.length,1);
  const reload=setup({storage:new Map([['osuk-delivery-access',draft]]),fetcher:async()=>json({pack:'ultra',status:'pending',amountCents:3590,lookupPending:true})});
  await settle();assert.equal(reload.nodes['.payment-form-panel'].hidden,false);assert.equal(reload.timers.size,0);assert.equal(reload.nodes['#access-pack'].hidden,true);
  const old=setup({storage:new Map([['osuk-delivery-access','osuku1_'+'P'.repeat(600)]]),fetcher:async()=>{throw Error('Não deve consultar gateway anterior');}});
  await settle();assert.equal(old.calls.length,0);assert.equal(old.nodes['#payment-previous-access'].hidden,true);
  const expired=setup({storage:new Map([['osuk-delivery-access',draft]]),fetcher:async()=>({ok:false,status:409,json:async()=>({code:'PIX_ATTEMPT_UNCONFIRMED',error:'Janela de recuperação encerrada.'})})});
  await settle();assert.equal(expired.nodes['#payment-restart'].hidden,false);assert.equal(expired.nodes['#pay-button'].disabled,true);
  const before=expired.calls.length;await expired.nodes['#payment-restart'].emit('click');assert.equal(expired.calls.length,before);assert(expired.storage.get('osuk-previous-purchase-accesses').includes(draft));
  const limited=setup({fetcher:async(url)=>url.endsWith('/prepare')?json({accessToken:draft,order:{pack:'ultra',status:'pending',amountCents:3590}}):{ok:false,status:429,json:async()=>({error:'Aguarde.',retryAfter:30})}});
  limited.nodes['#buyer-email'].value=limited.nodes['#buyer-email-confirm'].value='cliente@example.com';
  await limited.nodes['#payment-form'].emit('submit');assert.equal(limited.calls.length,2);
  await limited.nodes['#payment-form'].emit('submit');assert.equal(limited.calls.length,2,'Retry-After impede nova chamada antes do prazo');assert(limited.nodes['#payment-feedback'].textContent.includes('Aguarde'));
  const blocked=setup({fetcher:async()=>({ok:false,status:401,json:async()=>{throw Error('HTML de autenticação');}})});
  blocked.nodes['#buyer-email'].value=blocked.nodes['#buyer-email-confirm'].value='cliente@example.com';
  await blocked.nodes['#payment-form'].emit('submit');assert.equal(blocked.calls.length,1);assert(blocked.nodes['#payment-feedback'].textContent.includes('sessão do site não foi autorizada'));
  assert(!blocked.nodes['#payment-feedback'].textContent.includes('chave da Torviko'));assert.equal(blocked.nodes['#access-pack'].hidden,true);
  // Tentativa da versão anterior (resumo incluía nome) mantém o recibo/UUID, sem criar outro pedido.
  const priorKey=crypto.randomUUID();
  const priorStorage=new Map([['osuk-pix-attempt-ultra-torviko',JSON.stringify({key:priorKey,token:draft,fingerprint:'resumo-do-formulario-anterior',submitted:true})]]);
  const prior=setup({storage:priorStorage,fetcher:async(url,options)=>{assert(!url.endsWith('/prepare'));assert.equal(options.headers['Idempotency-Key'],priorKey);assert.equal(JSON.parse(options.body).recoverOnly,true);return json({accessToken:receipt,order:{pack:'ultra',amountCents:3590,status:'pending',pix}});}});
  prior.nodes['#buyer-email'].value=prior.nodes['#buyer-email-confirm'].value='cliente@example.com';await prior.nodes['#payment-form'].emit('submit');assert.equal(prior.calls.length,1);
  console.log('Checkout somente Torviko: sem campo de nome, sessão same-origin, 401 claro sem confundir chave, recuperação sem nova cobrança, QR e confirmação preservados.');
})().catch(e=>{console.error(e);process.exitCode=1;});
