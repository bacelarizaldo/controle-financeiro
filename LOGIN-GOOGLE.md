# Como ligar o "Continuar com o Google"

Enquanto isso não for feito, a tela de entrada mostra só usuário e senha
(o botão do Google some sozinho). Leva uns 10 minutos.

## 1. Criar a credencial no Google (uma vez)

1. Abra https://console.cloud.google.com e entre com sua conta Google.
2. No topo, crie um projeto novo (ex.: "Controle financeiro").
3. Menu → **APIs e serviços → Tela de consentimento OAuth** (ou "Google Auth Platform → Branding").
   - Tipo de usuário: **Externo**. Nome do app: "Financeiro". E-mail de suporte: o seu.
   - Em **Público-alvo / Usuários de teste**, adicione os e-mails de vocês dois.
     (Pode deixar em "Teste": só quem está na lista consegue entrar, que é o que queremos.)
4. Menu → **APIs e serviços → Credenciais → Criar credenciais → ID do cliente OAuth**.
   - Tipo: **Aplicativo da Web**.
   - **URIs de redirecionamento autorizados**: adicione
     `https://controle-financeiro-ruddy-phi.vercel.app/api/google-retorno`
     (se usar outro domínio, adicione também `https://SEU-DOMINIO/api/google-retorno`).
   - Salve. Copie o **ID do cliente** e a **Chave secreta do cliente**.

## 2. Colocar na Vercel

Vercel → projeto → **Settings → Environment Variables**, adicione:

| Nome | Valor |
|---|---|
| `GOOGLE_CLIENT_ID` | o ID do cliente (termina em `.apps.googleusercontent.com`) |
| `GOOGLE_CLIENT_SECRET` | a chave secreta do cliente |
| `GOOGLE_EMAILS` | `{"seu-email@gmail.com":"heloisa","email-do-izaldo@gmail.com":"izaldo"}` |

Em `GOOGLE_EMAILS`, o nome à direita é o usuário do app (o mesmo do
`APP_USERS`). Qualquer conta Google fora dessa lista é recusada.

Confira também se `EXIGIR_LOGIN` está com o valor `1`; sem ela o app abre
direto, sem tela de entrada.

Depois: **Deployments → ⋯ → Redeploy**.

## Observações
- Usuário e senha continuam funcionando, como alternativa.
- "Lembrar de mim neste aparelho" vale também para o Google: marcado, a
  sessão dura 60 dias; desmarcado, 12 horas.
- Links de prévia da Vercel têm outro endereço; o Google só aceita os
  endereços cadastrados no passo 1, então nas prévias use usuário e senha.

## Contas separadas (convidados)

Quem não está em `GOOGLE_EMAILS` só entra pelo Google se já tiver uma conta
criada por convite (menu → Convidar alguém). Enquanto o app do Google estiver
em **modo Teste**, o e-mail do convidado também precisa estar em Google Cloud →
APIs e serviços → Tela de consentimento OAuth → **Usuários de teste**. Sem
isso, o Google recusa a pessoa antes de ela chegar ao app. O convidado pode
sempre criar a conta com usuário e senha, sem depender do Google.
