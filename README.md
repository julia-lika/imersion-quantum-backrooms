# Monachopsis

Horror liminal em WebXR, sozinho ou em dupla: um explora no VR, o outro guia do PC.
Os labirintos nascem de medições num computador quântico da IBM, e uma IA aprende
a te encurralar. Você nunca está onde deveria estar.

## Proposta e entrega

Monachopsis (antes Quantum Backrooms VR) é um jogo de horror liminal feito com
A-Frame e WebXR. No modo solo, você atravessa a campanha de 10 andares. No modo
duo, assimétrico, o explorador anda pelo labirinto no Meta Quest e o operador o
guia do PC, os dois conectados por WebRTC. Os labirintos são gerados a partir de
medições reais num computador quântico da IBM, e a IA do duo aprende com
Q-learning onde fechar o caminho.

As entregas de cada semana, incluindo a ficha de projeto e as apresentações, estão
na documentação: https://julia-lika.github.io/monachopsis/docs/semanas/

- Semana 1, apresentação e ficha de projeto: https://julia-lika.github.io/monachopsis/docs/semanas/semana-1/
- Semana 2, parte quântica e ambientação: https://julia-lika.github.io/monachopsis/docs/semanas/semana-2/
- Semana 3, modo duo, sons e assets: https://julia-lika.github.io/monachopsis/docs/semanas/semana-3/

O código da documentação fica em [`docs/`](docs/).

## Rodar

```bash
docker compose up --build
```

Abra `https://localhost:8443`. Na primeira execução, aceite o certificado local do Caddy.

O conteúdo de desenvolvimento fica em `src/`. Como essa pasta é montada no contêiner, alterações em `src/index.html` aparecem após recarregar o navegador sem refazer a imagem.

## Mapas do modo solo

Na tela inicial (e no menu dentro do VR) dá para escolher o mapa do modo solo
antes de ENTRAR NO LOBBY:

- **Backrooms (Nível 0)**: o mapa de sempre, carpete e papel de parede amarelo.
- **Poolrooms (Nível 37)**: azulejo branco, luz fria, névoa verde-água e
  piscinas "sem fundo" nas salas abertas (qubit = 1: verde-água na borda, preta
  no meio), com arandelas, grades de ventilação, bancos de azulejo e ralos.

Nas Poolrooms o miolo das salas abertas vira piscina funda: o jogador não
entra na água (ela bloqueia como parede e o Salto de Fase não cai nela) e anda
pela borda seca de azulejo. O mapa sempre deixa um caminho seco da entrada até
todas as posições da porta e os itens. As piscinas são ligadas por canais; onde
um canal cruza o caminho, há uma ponte de azulejo. Pela água nada um **monstro
gigante** (~2,7 m): ele sente o jogador em qualquer ponto do andar e segue pelos
canais até a água mais perto dele, mergulha debaixo das pontes, emerge até o
peito quando chega perto, e de perto a sanidade despenca. Ele nunca
sai da água, então a regra é manter distância da borda.

O labirinto, a porta em superposição, a entidade e a campanha são os mesmos nos
dois mapas. O lobby de treinamento continua igual, e a porta
dele leva ao andar 1 do mapa escolhido. A escolha fica salva no save, então
CONTINUAR volta no mesmo mapa. O modo cooperativo usa sempre as Backrooms.

## Modo cooperativo (2 jogadores)

O objetivo do duo é o **explorador** chegar com segurança à sala do
**operador**. O operador (desktop ou VR) clica em SER O OPERADOR e fica na
sala dele, no lobby: um telão mostra o código da sala, o labirinto inteiro do
explorador, a porta e cada jogada da IA. O explorador (Quest ou outro PC)
digita o código de 4 letras e começa num lobby só dele, onde não há nada além
do Visor Zeta para pegar (a energia do visor aparece no Q-LINK). Ele não tem
QPS: com o visor ligado, o próprio visor mede o labirinto ao redor e desenha o
mapa, gastando energia. Ele só tem a
sanidade e o microfone (mutado ou não). Os dois conversam por voz pela mesma
conexão.

- São 5 fases. A porta do lobby do explorador leva à fase 1, e a porta da fase
  5 leva à sala do operador, onde os dois se veem (um boneco com visor marca o
  outro jogador). Se a sanidade zerar, ele volta ao começo da mesma fase, com o
  mesmo labirinto.
- O labirinto é uma **IA com aprendizado por reforço** (Q-learning tabular,
  `src/js/coop/coop-rl.js`). A cada jogada ela olha a fase, a distância do
  explorador até a porta, se a fase já passou do tempo esperado e se ele está
  travado, e escolhe: esperar, cortar o caminho perto, no meio ou longe,
  dividir o corte entre dois lugares, ou (a partir da fase 2) cercá-lo numa
  jaula. Ganha recompensa quando o caminho até a porta fica mais longo e
  quando o colapso fecha o caminho; perde quando o explorador fica travado, a
  sanidade cai demais ou a fase passa muito do tempo. Assim ela fica invasiva
  sem deixar o jogo impossível: sempre sobra um desvio, a jaula some sozinha em
  14 s e, com o explorador travado ou com pouca sanidade, ela só espera.
- Cada jogada é **quântica**: as paredes entram em superposição (o explorador
  as vê tremeluzindo em roxo, o operador vê a probabilidade de cada uma no
  telão) e alguns segundos depois colapsam pela regra de Born, em parede ou em
  passagem. No corte dividido, a superposição é entre dois lugares e o colapso
  escolhe um. As paredes da IA se desfazem depois de 45 s.
- A VARREDURA é um botão num pedestal no fundo da sala do operador: ele corre
  até lá e aperta (E, clique ou encostar a mão no VR). Cancela a próxima jogada
  e desfaz a jaula. Recarga de 20 s. V muta o microfone do operador.
- O explorador muta o microfone com V (desktop) ou fazendo a pinça com a outra
  mão perto do Q-LINK (VR); o telão mostra quando ele está mudo.
- A tabela da IA fica salva no navegador do operador
  (`quantum-backrooms-duo-rl-v1`), então ela continua aprendendo entre
  partidas. `?rl=novo` zera. `?semente=N` fixa a semente dos labirintos e dos
  colapsos, para repetir a mesma partida.
- **Registro do estudo**: o operador grava, por fase, as jogadas da IA, as
  superposições e colapsos, jaulas, varreduras, sanidade a cada 5 s, tempo,
  mutes do microfone e o aparelho de cada um (VR ou desktop), com a semente.
  O botão BAIXAR REGISTRO DO ESTUDO (ou L) baixa um JSON completo e um CSV com
  uma linha por evento.
- Conexão navegador a navegador (WebRTC via PeerJS). Não precisa de servidor
  próprio; o serviço público do PeerJS só faz o pareamento pelo código. O
  operador é o host: gera as fases, roda a IA e manda o labirinto; o explorador
  manda posição, olhar, sanidade e mutes.
- Se a rede bloquear a conexão direta (Wi-Fi da faculdade, isolamento de
  clientes, NAT restrito), o jogo passa sozinho para o **plano B**: as mensagens
  e a voz vão pelo próprio servidor de pareamento do PeerJS (WebSocket na porta
  443), com um pouco mais de atraso. O status mostra "(PELO SERVIDOR)".
  `?rede=relay` força o plano B e `?rede=direta` desliga.
- Se o explorador não conectar, a tela diz onde parou. "Sala não encontrada"
  é código errado ou o operador saiu do jogo. "A conexão não fechou" é a rede: as duas
  pontas acham a sala, mas a rede (Wi-Fi da faculdade, isolamento de clientes,
  NAT restrito) bloqueia a conexão direta. Permita o microfone nas duas pontas,
  ponha os dois no mesmo Wi-Fi ou no roteador do celular, ou use um servidor
  TURN próprio nos dois links:
  `?turn=turn:SERVIDOR:3478&turnuser=USUARIO&turnpass=SENHA`.
- Para testar sem rede, em duas abas do mesmo navegador:
  `index.html?transporte=local&operador&sala=TEST` e `index.html?transporte=local&sala=TEST`
  (`operador.html` também leva ao jogo como operador)
  (sem voz).

## IBM Quantum

O navegador nunca recebe o token da IBM. A API Python em `backend/` é acessada
internamente pelo Caddy em `/api/measure`.

1. Copie `.env.example` para `.env`.
2. Preencha `IBM_QUANTUM_API_KEY` com a chave da IBM Quantum Platform.
3. Preencha `IBM_QUANTUM_INSTANCE` com a instância/CRN, se sua conta exigir.
4. Opcionalmente, defina `IBM_QUANTUM_BACKEND` para fixar um backend; vazio usa o
   backend operacional menos ocupado com pelo menos 12 qubits.
5. Rode novamente:

```bash
docker compose up --build
```

Sem uma chave válida, `/api/measure` usa o fallback local e o HUD mostra
`LOCAL-SIM`. Com a chave, o serviço envia um circuito de 12 qubits pelo
`SamplerV2` e mostra `IBM-QPU` junto do backend utilizado.

Cada medição é limitada por um intervalo mínimo para não consumir a cota do
plano gratuito a cada entrada e saída do raio de medição.

## Banco de medições (caminho padrão)

O jogo sorteia amostras de `src/data/quantum-bank.json`, sem depender da fila
ou da cota da IBM. O HUD mostra a origem verdadeira, por exemplo
`SIMULADOR EXATO` ou `QPU IBM_TORINO // JOB D4F9A1C2 // 24/11/2026`.
Para forçar a API ao vivo, abra a página com `?live`.

O circuito (`backend/quantum_circuit.py`) tem rotações RY por andar, cadeia de CX,
nova camada de RY, anel de CZ e RY final. O circuito anterior (H + CZ) produzia
distribuição exatamente uniforme; este tem distribuição não uniforme e
correlações entre qubits vizinhos. Convenção: o caractere `i` do bitstring é o
qubit `i`.

Regerar o banco:

```bash
python3 tools/pregen.py                 # simulador, sem credenciais
IBM_QUANTUM_API_KEY=... python3 tools/pregen.py --backend ibm   # QPU real (precisa de qiskit-ibm-runtime)
```

### Medir no hardware real pelo GitHub

1. Crie a chave em https://quantum.cloud.ibm.com (plano Open, gratuito).
2. Salve-a como secret `IBM_QUANTUM_API_KEY` em Settings > Secrets and variables > Actions
   (e `IBM_QUANTUM_INSTANCE`, se a conta tiver mais de uma instância).
3. Em Actions, abra **Medir no computador quântico (IBM)** e clique em **Run workflow**.

Os andares vão num único job (um PUB por andar). O workflow grava o banco com
backend, job ID, data, profundidade do circuito transpilado e a fidelidade em
relação à distribuição ideal, faz o commit no `main` e republica o site. Se a fila
demorar mais que o limite do workflow, rode de novo passando o `job_id` mostrado
no log: ele só baixa o resultado, sem gastar cota.

Testes: `npm test` (JavaScript) e, em `backend/`,
`python3 -m unittest discover -s tests -v` (circuito).

## Vertical slice da Fase 0

O protótipo recria a camada jogável observada no Quantum Backrooms: o painel de
telemetria acompanha `FLOOR`, `QPS`, `TICK`, estados candidatos e entropia da
grade; a medição do console colapsa os candidatos e atualiza a sanidade; e o
stream local abre estados superpostos entre medições.

Controles no desktop: `WASD` movimenta, `H` abre o painel do pulso, `Q` pega o
QPS, `E` pega e bebe a Almond Water (e abre o caderno do lobby), `Z` alterna o
Visor Zeta, `X` executa um salto de fase e `P` pausa o stream. No headset, os controladores usam
laser para apontar ao console e o gatilho mede o estado. Com as mãos, o Visor Zeta
liga e desliga com as duas mãos nas laterais da cabeça, como quem baixa um óculos.
Com o visor ligado no VR, o mapa do QPS e o circuito quântico aparecem na parte
de baixo do campo de visão. No desktop, `H` e `M` mostram o Q-LINK e o mapa como
painéis fixos na tela, ao lado do painel do circuito.

Após a medição, o QPS revela uma posição de escadas válida no mapa. Ao entrar
no volume de chegada, o jogo salva o andar concluído, aplica uma transição e
gera o próximo andar. O progresso e a sanidade são restaurados pelo save local
`quantum-backrooms-save-v1`.
