'use strict';
const crypto=require('node:crypto');
const rules=require('./payment-rules.cjs');
const {fulfillmentForVerifiedOrder}=require('./fulfillment.cjs');
const validId=value=>typeof value==='string'&&/^txn_[A-Za-z0-9_-]{1,156}$/.test(value);
const validUUID=value=>typeof value==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value);
const validPix=value=>typeof value==='string'&&/^000201[\x20-\x7e]{20,4090}$/.test(value);
const isTorvikoToken=value=>typeof value==='string'&&value.startsWith('osukt1_');
const states=Object.freeze({CREATED:'pending',PENDING_PAYMENT:'pending',PROCESSING:'pending',CONFIRMED:'approved',FAILED:'rejected',CANCELED:'cancelled',EXPIRED:'cancelled',REFUNDED:'refunded',PARTIALLY_REFUNDED:'refunded',DISPUTED:'rejected'});
const RETRY_WINDOW_MS=23*3600000; // Idempotência do provedor: 24h. Margem para trânsito e relógios.
function pixAmount(code){
  for(let offset=0;offset+4<=code.length;){
    const tag=code.slice(offset,offset+2),size=code.slice(offset+2,offset+4);
    if(!/^\d{2}$/.test(tag)||!/^\d{2}$/.test(size))return null;
    const end=offset+4+Number(size);if(end>code.length)return null;
    if(tag==='54'){const value=code.slice(offset+4,end);return /^\d{1,7}\.\d{2}$/.test(value)?rules.amountCents(Number(value)):NaN;}
    offset=end;
  }
  return null;
}
function createService({env=process.env,fetcher=fetch,clock=Date.now,qrCode}={}){
  function apiKey(){
    const key=env.TORVIKO_API_KEY?.trim();
    if(!key)throw new rules.PaymentError(503,'Pagamento em configuração. Cadastre TORVIKO_API_KEY na Vercel.');
    if(!/^tvk_live_[A-Za-z0-9_-]+$/.test(key))throw new rules.PaymentError(503,'Use uma chave de produção tvk_live_ em TORVIKO_API_KEY.');
    return key;
  }
  function purchase(body,key){
    return rules.validatePurchase(body,key);
  }
  const secret=()=>crypto.createHmac('sha256',apiKey()).update('OSUK Torviko receipt v1').digest();
  const reference=p=>'osukt_'+crypto.createHmac('sha256',secret()).update(JSON.stringify([p.pack,p.email,p.name,p.key,p.amountCents])).digest('base64url');
  const metadata=o=>({orderId:o.id,pack:o.pack,attempt:o.key});
  const description=o=>`OSUK | ${rules.products[o.pack].name} | ${o.key}`;
  function recovery(message){const e=new rules.PaymentError(409,message);e.code='PIX_ATTEMPT_UNCONFIRMED';return e;}
  function seal(order){
    const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',secret(),iv);
    const encrypted=Buffer.concat([cipher.update(JSON.stringify(order),'utf8'),cipher.final()]);
    const token='osukt1_'+Buffer.concat([iv,cipher.getAuthTag(),encrypted]).toString('base64url');
    if(token.length>8007)throw recovery('O acesso retornou dados incompletos. Confira a tentativa no Discord.');
    return token;
  }
  function open(token){
    apiKey();
    try{
      if(typeof token!=='string'||!/^osukt1_[A-Za-z0-9_-]{80,8000}$/.test(token))throw Error();
      const encoded=token.slice(7),bytes=Buffer.from(encoded,'base64url');
      if(bytes.toString('base64url')!==encoded)throw Error();
      const decipher=crypto.createDecipheriv('aes-256-gcm',secret(),bytes.subarray(0,12));decipher.setAuthTag(bytes.subarray(12,28));
      const o=JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()]).toString('utf8'));
      if(o.v!==1||!Object.hasOwn(rules.products,o.pack)||!/^osukt_[A-Za-z0-9_-]{43}$/.test(o.id)||!validUUID(o.key)||
        typeof o.email!=='string'||o.email.length>254||typeof o.name!=='string'||o.name.length>100||
        !Number.isSafeInteger(o.amountCents)||o.amountCents<100||o.amountCents>50000||
        !Number.isSafeInteger(o.issuedAt)||o.issuedAt>clock()+60000||!Number.isSafeInteger(o.expiresAt)||o.expiresAt<=clock()||
        (o.providerId!==null&&(!validId(o.providerId)||!Number.isFinite(Date.parse(o.pixExpiresAt||''))||!validPix(o.brCode))))throw Error();
      return o;
    }catch{
      const e=new rules.PaymentError(401,'Este acesso de compra não é mais válido. Se já pagou, fale no Discord para recuperar o pedido.');e.code='ORDER_ACCESS_INVALID';throw e;
    }
  }
  async function request(route,body,idempotencyKey){
    const creating=!!body,operation=creating?'criar':'consultar';let res;
    try{
      res=await fetcher('https://api.torviko.com.br/v1'+route,{method:creating?'POST':'GET',redirect:'error',
        headers:{Authorization:'Bearer '+apiKey(),Accept:'application/json',...(creating?{'Content-Type':'application/json','Idempotency-Key':idempotencyKey}:{})},
        body:creating?JSON.stringify(body):undefined,signal:AbortSignal.timeout(12000)});
    }catch{
      console.error('OSUK Pix',JSON.stringify({provider:'Torviko',operation,code:'network_or_timeout'}));
      const error=new rules.PaymentError(502,'A comunicação do Pix falhou. Aguarde e tente novamente com os mesmos dados para recuperar a cobrança.');error.retryAfter=2;throw error;
    }
    let data;try{data=await res.json();}catch{
      console.error('OSUK Pix',JSON.stringify({provider:'Torviko',operation,httpStatus:res.status,code:'invalid_json'}));
      throw new rules.PaymentError(502,'A Torviko retornou uma resposta inválida. Aguarde e tente novamente com os mesmos dados.');
    }
    if(!res.ok||!data||typeof data!=='object'||Array.isArray(data)||data.error){
      const raw=data?.error?.code,code=typeof raw==='string'&&/^[a-z][a-z0-9_]{1,79}$/.test(raw)?raw:'provider_error';
      const labels={amount_cents:'valor do pack',method:'forma de pagamento',description:'descrição',
        'customer.name':'nome do comprador','customer.email':'e-mail','customer.document':'documento',customer:'dados do comprador',metadata:'identificação do pedido',subaccount_id:'subconta'};
      // Não repassar issues.message: pode repetir valores pessoais ou conteúdo recebido.
      const paths=Array.isArray(data?.error?.issues)?data.error.issues.map(issue=>typeof issue?.path==='string'?issue.path.replace(/^\//,'').replace(/\//g,'.'):''):[];
      const fields=[...new Set(paths.map(path=>Object.hasOwn(labels,path)?path:path.startsWith('metadata.')?'metadata':null).filter(Boolean))];
      const id=res.headers?.get?.('request-id'),requestId=typeof id==='string'&&/^[A-Za-z0-9_-]{8,120}$/.test(id)?id:undefined;
      console.error('OSUK Pix',JSON.stringify({provider:'Torviko',operation,httpStatus:res.status,code,...(fields.length?{fields}:{}),...(requestId?{requestId}:{})}));
      const hint=res.status===401?'A chave da Torviko não foi aceita.':res.status===403?'Confira a conta e as permissões payments:read e payments:write.':
        res.status===409?'A cobrança ainda está sendo processada. Aguarde antes de tentar com os mesmos dados.':
        res.status===422?'A Torviko recusou os dados ou o limite da conta. Confira a tentativa no Discord.':
        res.status===429?'Aguarde antes de tentar novamente.':res.status===404?'Pagamento não encontrado nesta conta.':'A Torviko está indisponível. Aguarde e tente novamente com os mesmos dados.';
      const validation=code==='validation_error'&&fields.length?
        fields.includes('customer.name')?'A Torviko recusou o nome vazio. O provedor exige um nome preenchido para esta cobrança.':
        'Confira os campos recusados pela Torviko: '+fields.map(field=>labels[field]).join(', ')+'.':null;
      const message=`Falha ao ${operation} Pix (HTTP ${res.status} · ${code}). ${validation||hint}`;
      if(creating&&[400,401,403,404,422].includes(res.status))throw recovery(message);
      const error=new rules.PaymentError(res.status===429?429:502,message);
      const retryHeader=res.headers?.get?.('retry-after');
      const seconds=typeof retryHeader==='string'&&/^\d+$/.test(retryHeader)?Number(retryHeader):typeof retryHeader==='string'?Math.ceil((Date.parse(retryHeader)-clock())/1000):NaN;
      error.retryAfter=Number.isFinite(seconds)?Math.max(1,Math.min(86400,seconds)):2;
      throw error;
    }
    return data;
  }
  function verify(data,order){
    if(!data||data.object!=='payment'||!validId(data.id)||data.kind!=='charge'||data.method!=='PIX'||data.currency!=='BRL'||data.livemode!==true||
      !Number.isSafeInteger(data.amount_cents)||data.amount_cents!==order.amountCents||!Object.hasOwn(states,data.status)||
      (order.providerId!==null&&data.id!==order.providerId)||
      !data.metadata||typeof data.metadata!=='object'||Array.isArray(data.metadata)||
      Object.entries(metadata(order)).some(([key,value])=>data.metadata[key]!==value)||
      (data.subaccount_id!=null)||
      (data.refunded_cents!=null&&(!Number.isSafeInteger(data.refunded_cents)||data.refunded_cents<0||data.refunded_cents>order.amountCents)))
      throw new rules.PaymentError(502,'O pagamento retornou ID, valor, ambiente ou identificação incompatíveis. Confira no Discord.');
    if(data.status==='CONFIRMED'&&(!Number.isFinite(Date.parse(data.confirmed_at||''))||data.refunded_cents!==0))
      throw new rules.PaymentError(502,'A confirmação do Pix está incompleta ou há devolução. Confira no Discord.');
    return states[data.status];
  }
  async function clientOrder(order,data){
    const status=data?verify(data,order):'pending';let pix;
    if(order.providerId&&status==='pending'){
      pix=rules.validatePayment({id:order.providerId,amount:order.amountCents/100,copyPaste:order.brCode,expiresAt:order.pixExpiresAt},order).pix;
      pix.qrCodeBase64=await(qrCode||require('qrcode')).toDataURL(pix.copyPaste,{errorCorrectionLevel:'M',margin:4,width:320});
      pix.paymentAmountCents=order.amountCents;pix.payerCoversFee=false;
    }
    return {orderId:order.providerId||order.id,pack:order.pack,amountCents:order.amountCents,status,emailMasked:rules.maskEmail(order.email),
      lookupPending:!data,...(pix?{pix}:{}),...fulfillmentForVerifiedOrder({...order,status})};
  }
  async function prepare(body,key){
    apiKey();const p=purchase(body,key),issuedAt=clock();
    // CreatePayment.customer.name é string sem minLength no OpenAPI. Não inventar um nome.
    const order={v:1,id:reference({...p,name:''}),key:p.key,pack:p.pack,email:p.email,name:'',amountCents:p.amountCents,
      issuedAt,expiresAt:issuedAt+30*86400000,providerId:null,pixExpiresAt:null,brCode:null};
    return {accessToken:seal(order),order:await clientOrder(order,null)};
  }
  async function createOrder(body,key,ip,token){
    apiKey();const p=purchase(body,key),accessToken=token||(await prepare(body,key)).accessToken,order=open(accessToken);
    // Recibos anteriores conservam o nome já informado e o corpo idempotente original.
    if(order.id!==reference({...p,name:order.name})||order.key!==p.key||order.pack!==p.pack||order.email!==p.email||order.amountCents!==p.amountCents)
      throw new rules.PaymentError(409,'Os dados não correspondem a esta tentativa. Confira a compra antes de iniciar outra.');
    if(order.providerId!==null)return {accessToken,order:await current(accessToken)};
    if(clock()-order.issuedAt>=RETRY_WINDOW_MS)throw recovery('O prazo seguro para recuperar esta tentativa terminou. Confira no painel ou no Discord antes de iniciar outra cobrança.');
    const data=await request('/payments',{amount_cents:order.amountCents,method:'PIX',description:description(order),
      customer:{name:order.name,email:order.email},metadata:metadata(order)},'osuk-'+order.key);
    verify(data,order);
    const expiry=Date.parse(data.expires_at||''),code=data.pix?.copy_paste;
    if(!Number.isFinite(expiry)||!validPix(code))throw new rules.PaymentError(502,'A cobrança foi solicitada e ainda não retornou o Pix completo. Aguarde e repita com os mesmos dados.');
    const amount=pixAmount(code);if(amount!==null&&amount!==order.amountCents)throw recovery('O valor do código Pix não corresponde à compra. Confira no Discord.');
    const saved={...order,providerId:data.id,pixExpiresAt:new Date(expiry).toISOString(),brCode:code},savedToken=seal(saved);
    // Mesmo um POST reaproveitado que informe CONFIRMED precisa ser confirmado por GET.
    if(data.status!=='PENDING_PAYMENT')return {accessToken:savedToken,order:await current(savedToken)};
    return {accessToken:savedToken,order:await clientOrder(saved,data)};
  }
  async function current(token){
    const order=open(token);
    if(order.providerId===null)return clientOrder(order,null);
    return clientOrder(order,await request('/payments/'+encodeURIComponent(order.providerId)));
  }
  return {prepare,createOrder,current};
}
module.exports={createService,isTorvikoToken};
