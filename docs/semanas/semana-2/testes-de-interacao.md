---
title: Testes de interação (mecânicas)
sidebar_label: Testes de interação
sidebar_position: 3
---

# Testes de interação: o lobby

Para testar as mecânicas, montei o lobby (fase 0) como um salão de treinamento. Ele reúne todas as interações do jogo num lugar seguro, antes do primeiro andar. Cada mecânica tem uma estação com placa explicando o gesto no VR e a tecla no computador, então dá para testar tudo nos dois jeitos.

## Como funciona o percurso

1. A pessoa nasce de frente para o balcão do briefing, com a placa **FASE 0 // LOBBY** explicando como andar.
2. Abre o computador do balcão e lê a missão: encontrar a agente desaparecida.
3. Pega os três equipamentos, cada um na sua estação ao longo do salão.
4. Pratica nas paredes de treino.
5. Sai pela porta amarela, que só abre depois de pegar os três equipamentos e ler a missão.

## As mecânicas

| Mecânica | No VR | No computador | O que faz |
| --- | --- | --- | --- |
| Andar | Marchar no lugar, balançando os braços para ir mais rápido | WASD ou setas, mouse para olhar, Shift corre | Movimento pelo salão e pelos andares |
| Computador do briefing | Encostar a mão no notebook | Clicar ou apertar E | Abre o arquivo da agente desaparecida e libera a seta até a porta |
| Q-LINK (relógio) | Encostar a mão para pegar; trazer o pulso esquerdo ao rosto, virado para os olhos, e segurar um instante | Q pega, H mostra | Mostra andar, sanidade, energia, Visor Zeta, distância da entidade e objetivo |
| Visor Zeta (óculos) | Pinça na testa liga e desliga | Q pega, Z liga e desliga | Mostra em roxo as paredes em superposição. Gasta energia |
| QPS (chip) | Trazer o pulso direito ao rosto e girar | Q pega, M mostra | Mede tudo num raio de uns 4 m e desenha o mapa |
| Água de Amêndoa | Estender a mão para pegar e levar à boca para beber | E pega, E de novo bebe | Restaura sanidade e recarrega toda a energia. No lobby, uma garrafa nova aparece a cada 10 s |
| Salto de fase (tunelamento) | Duas palmas empurrando a parede | Olhar para a parede e apertar X | Atravessa a parede ciano de treino |
| Medir uma parede em superposição | Encostar na parede roxa com o Visor ligado | Encostar com o Visor ligado (Z) | Mede o qubit da parede: se der passagem, ela abre; se der parede, é preciso se afastar e tentar de novo |
| Proteger os olhos da entidade | Cobrir os olhos com as duas mãos | — | Evita encarar a entidade |
| Telão de slides | Tocar os botões com a mão | Clicar nos botões ou usar [ e ] | Explica a física do jogo, do bit ao efeito Zeno |

## As estações

- **Estação 1: Q-LINK.** O relógio do pulso esquerdo. É o painel com tudo o que a pessoa precisa acompanhar enquanto anda.
- **Estação 2: Visor Zeta.** Os óculos que mostram as paredes em superposição. Quanto mais transparente a parede, maior a chance de ela dar passagem quando for medida.
- **Estação 3: QPS.** O chip que mede o tempo todo ao redor do jogador. O que está sendo medido não muda (efeito Zeno). Longe dele, ninguém mede e o labirinto evolui; no mapa, essas partes aparecem com "?". A porta do andar fica entre algumas posições possíveis e só é sorteada quando uma delas entra no raio do QPS.
- **Água de Amêndoa.** Uma garrafa ao lado da estação 1 para treinar pegar e beber.
- **Paredes de treino.** A parede ciano é para o salto de fase e a roxa é uma parede em superposição para o Visor Zeta. As duas levam à mesma sala, e ficam bem marcadas: campo listrado que se move, moldura brilhante, faixa no chão com a tecla e um aviso quando a pessoa chega perto.
- **TV de segurança.** Mostra a entidade andando, embaixo da placa que avisa do perigo e de como se proteger.
- **Telão de slides.** No fundo do salão, explica computação quântica do zero e como isso vira o mapa do jogo.

## O que os testes mostraram

O principal resultado veio da pergunta 4 do [mapa de interação](./mapa-de-interacao): andar de verdade para andar no jogo cansa com o tempo, ainda mais porque o jogo incentiva a fugir da entidade.
