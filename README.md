# OSUK — Pix com Torviko

## Publicar com uma variável na Vercel

1. Envie todo o conteúdo deste projeto para a raiz do repositório privado GitHub: public/, api/, osuk-server/, scripts/, tests/, package.json, package-lock.json, vercel.json e os arquivos de configuração.
2. Na Vercel, importe o repositório com Root Directory na raiz. vercel.json define instalação, build e Output Directory public. O domínio é reconhecido automaticamente.
3. Na Torviko, em Desenvolvedores → Chaves de API, gere uma chave de PRODUÇÃO tvk_live_ com somente payments:read e payments:write. Não precisa de permissões para saque, transferência, estorno ou subcontas.
4. Na Vercel → Settings → Environment Variables → Production, adicione TORVIKO_API_KEY com a chave completa, sem escrever Bearer. Faça Deploy/Redeploy. Nunca envie a chave ao GitHub, config.js ou chat.
5. Abra /api/health no domínio publicado: provider deve ser Torviko e status configuration_present. Isso comprova presença e prefixo da variável, não a validade da chave nem um pagamento real.

TORVIKO_API_KEY é a única variável obrigatória para NOVAS compras. Conta/recebimento devem estar habilitados na Torviko. Chaves tvk_test_ são bloqueadas nesta loja, pois testes simulados não podem liberar packs reais. O build funciona sem credenciais.

## Conteúdo preservado

O site inteiro permanece: oito páginas, imagens, logo animada, favicon, packs, preços, descontos, cronômetro, avaliações, Discord, gráfico de FPS, QR Code/Pix copia e cola, foguete de aprovação e chat com os links de tutorial e download de cada pack.

O pagamento pede apenas e-mail e confirmação. Não existe campo de nome. O OpenAPI exige a propriedade customer.name, mas a declara como string sem minLength; novas compras enviam name vazio, sem fabricar um nome. A aceitação real desse campo vazio ainda precisa ser validada com a conta habilitada. Documento não é coletado.

## Contrato da integração

- Base fixa: https://api.torviko.com.br/v1.
- Autenticação: Authorization: Bearer com a chave do servidor.
- POST /payments envia amount_cents, method PIX, description, customer.name vazio, customer.email e metadata como objeto de strings.
- Ultra 3590 (R$35,90), Valorant 2290 (R$22,90), Completo 1790 (R$17,90). Todos estão entre R$1,00 e R$500,00, limites documentados; limites menores da conta também se aplicam.
- Idempotency-Key: osuk- seguido do UUID da compra, guardado antes da primeira chamada. A descrição e o corpo são reconstruídos do recibo criptografado para repetir exatamente a mesma operação.
- GET /payments/{id} confirma na fonte: só CONFIRMED, livemode true, kind charge, method PIX, moeda BRL, ID/valor/metadata correspondentes, confirmed_at válido e zero centavos devolvidos liberam o pack.
- CREATED/PENDING_PAYMENT/PROCESSING aguardam; FAILED/CANCELED/EXPIRED bloqueiam. REFUNDED/PARTIALLY_REFUNDED/DISPUTED encerram a entrega. Qualquer divergência ou erro bloqueia a liberação.
- Mesmo se o POST reaproveitado retornar CONFIRMED, uma nova consulta GET precisa confirmar antes de liberar.
- pix.copy_paste é o código real do provedor. Geramos a imagem PNG desse código, sem inventar chave Pix nem prazo. expires_at vem da Torviko. Código/vencimento ficam também no recibo protegido para manter o Pix ao recarregar.

A tarifa é descontada na carteira conforme a conta/provedor; este pacote não acrescenta tarifa ao preço do pack, não faz saques, não transfere saldo nem cria subcontas.

## Recuperação da tentativa

A Torviko documenta idempotência por 24 horas, por conta e ambiente. O site conserva a identificação e permite repetir a mesma tentativa com o mesmo e-mail. Uma resposta perdida não exige criar outro UUID.

Por segurança, o servidor bloqueia POST de rascunhos com 23 horas ou mais, preservando margem antes do vencimento da idempotência. Após esse prazo, a tentativa precisa ser conferida no painel/Discord antes de reiniciar. Recibos que já têm o ID do pagamento continuam consultando por GET por até 30 dias.

Timeout, erro de rede, 409 em processamento, 429 e 5xx permitem nova tentativa com os mesmos dados; aguarde antes de repetir e siga o prazo do provedor. Erros 4xx definitivos impedem repetição cega: o botão Começar nova compra só aparece após orientação para conferir a tentativa. A ação arquiva o acesso anterior e limpa a tentativa, sem criar cobrança por si só.

Esta implementação reduz duplicações no fluxo normal do navegador, mas depende da retenção de idempotência da Torviko. Não promete proteção global ilimitada contra chamadas fora do fluxo do site ou sessões novas.

## Entrega e limitações

A página aberta consulta no máximo a cada 60 segundos por até 10 minutos, pausa em segundo plano e oferece Atualizar pagamento. Para manter uma única variável, esta versão usa consulta autenticada, sem banco ou webhook novo. A Torviko recomenda payment.confirmed via webhook assinado; ativá-lo é uma etapa adicional com segredo/persistência. Não há promessa de entrega em segundo plano ou por e-mail.

O pack e o tutorial são exibidos no chat, após confirmação. O e-mail é enviado à Torviko e guardado apenas no recibo criptografado osukt1_; sessionStorage guarda o token opaco, o resumo criptográfico e a identificação da tentativa, não esses dados em texto. O acesso dura 30 dias. Trocar TORVIKO_API_KEY invalida seus recibos; perder a sessão exige suporte. Até dez acessos anteriores podem ser preservados para consulta.

Este pacote usa somente Torviko. Os módulos e referências de gateways anteriores foram removidos, e novas compras não consultam recibos desses provedores. Preserve os dados e o projeto anterior para eventual atendimento de compras antigas fora deste deploy.

O repositório deve ser privado: links de Drive/YouTube ficam no catálogo do servidor. Links recebidos podem ser compartilhados e não são revogados por esta aplicação. Reembolsos/disputas bloqueiam novas exibições, mas não retiram URLs já recebidas.

## Diagnóstico e testes

/api/health: configuration_required pede TORVIKO_API_KEY; production_key_required pede tvk_live_. HTTP401 indica chave inválida/revogada/expirada; HTTP403 indica permissões ou bloqueio da conta; 409 idempotency_in_progress pede espera; 422 indica validação/limites/corpo incompatível; 429 pede espera; 503 provider_unavailable indica recebimento indisponível na Torviko.

Os logs contêm apenas provedor, operação, HTTP e código estável, sem chave, nome, e-mail, corpo bruto ou recibos. Nunca envie segredos em prints ou no suporte.

npm test roda testes OFFLINE de três packs, compra sem nome, centavos, QR, idempotência, janela de recuperação, resposta perdida, aprovação GET, estados negativos, ambiente e recibos. npm run build confere páginas/recursos/APIs. Nenhuma cobrança real é criada pelos testes. O funcionamento real depende da conta habilitada e chave válida, após publicar.

## Documentação oficial

- https://docs.torviko.com.br/docs/autenticacao
- https://docs.torviko.com.br/docs/receber
- https://docs.torviko.com.br/docs/idempotencia
- https://docs.torviko.com.br/docs/api/criar-cobranca
- https://docs.torviko.com.br/docs/api/consultar-pagamento
- https://docs.torviko.com.br/api/v1/openapi.json

## HTTP 401 na preparação
A etapa POST /api/orders/prepare não consulta a Torviko. Sem chave retorna JSON 503; com configuração válida retorna JSON 200. O checkout usa credentials: same-origin para manter a sessão do próprio site. Resposta 401 sem JSON indica falha antes do handler ou na sessão de acesso; ela não é mostrada como chave rejeitada pela Torviko. Se persistir após publicar e atualizar a página, confira Deployment Protection na Vercel ou a sessão do navegador. Não há bypass de proteção ou aprovação de pagamento. O teste de preparação ao vivo em 12/12/2026 respondeu 200; nenhuma cobrança real foi gerada.

## Detalhes de validação
Erros validation_error mostram os campos de error.issues.path usando somente uma lista conhecida de nomes de campo. O servidor nunca repassa issues.message, valores informados ou o corpo bruto; logs registram campos conhecidos e request-id quando ele tem formato válido. Esse diagnóstico não resolve por si só uma validação rejeitada. Se customer.name for recusado, o nome vazio não foi aceito pela conta Torviko e será necessário ajustar o fluxo com um dado real.