// Botão "Ler conversa" (bookmarklet). Roda na aba da conversa aberta:
// lê as mensagens visíveis (texto, posição, fotos e arquivos), rola até o início para
// carregar o histórico e entrega tudo ao site do gerador, na mesma máquina.
// Não envia nada para a internet: os dados passam de uma aba para outra do navegador.
(async () => {
  const SITE = '__SITE__';
  // Na extensão (script injetado pelo botão da extensão) a entrega e as fotos da tela passam pela extensão
  const EXT = typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id ? chrome : null;
  const ORIGEM = EXT ? '' : new URL(SITE).origin;
  if (window.__ciriLendo) return;
  window.__ciriLendo = true;
  const espera = (ms) => new Promise((r) => setTimeout(r, ms));

  // Aviso flutuante na página da conversa
  const aviso = document.createElement('div');
  aviso.style.cssText = 'position:fixed;z-index:2147483647;right:16px;bottom:16px;background:#1f3a5f;color:#fff;font:14px Segoe UI,Arial,sans-serif;padding:10px 14px;border-radius:8px;box-shadow:0 2px 10px rgba(0,0,0,.3);border-bottom:3px solid #b8860b;max-width:320px';
  const avisar = (t) => { aviso.textContent = 'Certidões CIRI: ' + t; };
  let fim = () => { aviso.remove(); window.__ciriLendo = false; const m = document.querySelector('[data-ciri-marca]'); if (m) m.remove(); };
  document.body.appendChild(aviso);
  avisar('procurando a conversa…');


  // 1. Achar a área rolável das mensagens: a maior área com rolagem vertical e texto
  // (vale também a área que ainda não transbordou: o histórico antigo carrega ao rolar)
  const candidatos = [...document.querySelectorAll('*')].filter((el) => {
    if (el === aviso || aviso.contains(el)) return false;
    const s = getComputedStyle(el);
    if (!/(auto|scroll)/.test(s.overflowY)) return false;
    const r = el.getBoundingClientRect();
    return r.width > 250 && r.height > 200 && (el.innerText || '').trim().length > 20;
  });
  // A conversa aberta fica no centro-direita da tela (WhatsApp Web, painéis de atendimento,
  // e-mail); listas de contatos ficam à esquerda. Vota pelos pontos centrais da janela.
  const ehRolavel = (el) => el && el !== aviso && /(auto|scroll)/.test(getComputedStyle(el).overflowY) && el.getBoundingClientRect().height > 200 && el.getBoundingClientRect().width > 250;
  const votos = new Map();
  for (const fx of [0.5, 0.6, 0.7]) for (const fy of [0.35, 0.5, 0.65]) {
    let el = document.elementFromPoint(innerWidth * fx, innerHeight * fy);
    while (el && el !== document.body && !ehRolavel(el)) el = el.parentElement;
    if (el && el !== document.body) votos.set(el, (votos.get(el) || 0) + 1);
  }
  let caixa = null, melhor = 0;
  for (const [el, v] of votos) if (v > melhor && (el.innerText || '').trim().length > 20) { melhor = v; caixa = el; }
  let melhorPontos = 0;
  if (!caixa) for (const el of candidatos) {
    const r = el.getBoundingClientRect();
    const texto = (el.innerText || '');
    // prefere a área com mais texto de mensagens e mais larga, que rola
    const pontos = texto.length + r.width * r.height / 200 + (el.scrollHeight > el.clientHeight + 20 ? 2000 : 0)
      + (/(\d{1,2}:\d{2})/.test(texto) ? 1500 : 0);
    if (pontos > melhorPontos) { melhorPontos = pontos; caixa = el; }
  }
  const pagina = !caixa;
  if (!pagina) { const o = caixa.style.outline; caixa.style.outline = '3px solid #b8860b'; setTimeout(() => { caixa.style.outline = o; }, 2500); }
  if (pagina) caixa = document.scrollingElement || document.documentElement;

  // 2. Rolar até o início para carregar o histórico
  avisar('carregando o histórico da conversa…');
  let alturaAnterior = -1, iguais = 0;
  for (let i = 0; i < 60 && iguais < 3; i++) {
    caixa.scrollTop = 0;
    caixa.dispatchEvent(new Event('scroll'));
    await espera(700);
    if (caixa.scrollHeight === alturaAnterior) iguais++; else { iguais = 0; alturaAnterior = caixa.scrollHeight; }
  }

  // 3. Ler de cima para baixo (listas virtuais só mostram parte das mensagens por vez)
  const linhas = new Map();
  const ehVisivel = (el) => { const s = getComputedStyle(el); return s.visibility !== 'hidden' && s.display !== 'none' && +s.opacity !== 0; };
  const coletar = () => {
    const cr = pagina ? { left: 0, top: 0 } : caixa.getBoundingClientRect();
    const topo = caixa.scrollTop;
    const walker = document.createTreeWalker(caixa, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    let n;
    while ((n = walker.nextNode())) {
      const t = n.textContent.replace(/\s+/g, ' ').trim();
      if (!t || !n.parentElement || aviso.contains(n) || !ehVisivel(n.parentElement)) continue;
      range.selectNodeContents(n);
      const rs = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
      if (!rs.length) continue;
      const x0 = Math.min(...rs.map((r) => r.left)) - cr.left;
      const x1 = Math.max(...rs.map((r) => r.right)) - cr.left;
      const y0 = rs[0].top - cr.top + topo;
      const y1 = rs[rs.length - 1].bottom - cr.top + topo;
      const k = Math.round(y0) + '|' + Math.round(x0) + '|' + t.slice(0, 40);
      if (!linhas.has(k)) linhas.set(k, { texto: t, x0, x1, y0, y1 });
    }
    // Fotos e arquivos enviados (não lê o conteúdo: só registra que existem e onde estão)
    for (const img of caixa.querySelectorAll('img, canvas, video')) {
      if (aviso.contains(img)) continue;
      const r = img.getBoundingClientRect();
      if (r.width < 90 || r.height < 70 || !ehVisivel(img)) continue;
      const x0 = r.left - cr.left, y0 = r.top - cr.top + topo;
      const k = Math.round(y0) + '|' + Math.round(x0) + '|img';
      if (!linhas.has(k)) linhas.set(k, { texto: '[imagem enviada]', x0, x1: r.right - cr.left, y0, y1: r.bottom - cr.top + topo });
    }
  };
  // WhatsApp Web: cada mensagem guarda, por dentro, data, hora e autor ("[07:26, 05/11/2026] Fulano: ")
  // e se é recebida (message-in) ou enviada (message-out). Lê isso em vez da posição na tela.
  const ehWhats = /(^|\.)web\.whatsapp\.com$/.test(location.host) || !!document.querySelector('#main .message-in, #main .message-out');
  const mensagensWa = new Map();
  const lerPre = (pre) => {
    const m = (pre || '').match(/\[(\d{1,2}):(\d{2})\s*([AaPp]\.?\s*[Mm]\.?)?,\s*(\d{1,2})\/(\d{1,2})\/(\d{2,4})\]/);
    if (!m) return null;
    let h = +m[1];
    if (m[3]) { const pm = /p/i.test(m[3]); if (pm && h !== 12) h += 12; if (!pm && h === 12) h = 0; }
    let dia = +m[4], mes = +m[5];
    if (m[3]) { dia = +m[5]; mes = +m[4]; } // formato americano: [9:35 AM, 7/1/2026]
    let ano = +m[6]; if (ano < 100) ano += 2000;
    return { dia, mes, ano, hora: h, min: +m[2] };
  };
  const coletarWa = () => {
    for (const el of document.querySelectorAll('#main .message-in, #main .message-out')) {
      const linha = el.closest('[data-id]') || el;
      const id = linha.getAttribute('data-id') || (el.innerText || '').slice(0, 60);
      if (mensagensWa.has(id)) continue;
      // a mensagem citada (resposta) fica num bloco clicável com o seu próprio data-pre-plain-text:
      // usa só o bloco da própria mensagem
      const citada = (x) => { const q = x.closest('[role="button"], [aria-label*="itad"], [aria-label*="uot"], .quoted-mention, [data-testid*="quoted"]'); return !!q && q !== el && el.contains(q); };
      const pres = [...el.querySelectorAll('[data-pre-plain-text]')];
      const pre = pres.find((x) => !citada(x)) || null;
      let texto = '';
      const sel = pre && [...pre.querySelectorAll('span.selectable-text')].filter((x) => !citada(x));
      if (sel && sel.length) texto = sel.map((x) => x.innerText).join(' ');
      else if (pre) texto = pre.innerText;
      else { // sem o atributo (mensagens longas, com emojis, encaminhadas): texto visível sem a hora
        const copia = el.cloneNode(true);
        copia.querySelectorAll('[role="button"]').forEach((x) => x.remove());
        texto = (copia.innerText || '').replace(/\n?\s*(Editada\s*)?\d{1,2}:\d{2}\s*$/i, '').replace(/\bLer mais\b/i, '');
      }
      const temImagem = [...el.querySelectorAll('img')].some((im) => im.getBoundingClientRect().width > 90 && /^blob:|^data:image/.test(im.src || ''));
      if (temImagem) texto = ('[imagem enviada] ' + texto).trim();
      if (/\.(pdf|jpe?g|png|docx?)\b/i.test(el.innerText || '') && !texto.includes('[arquivo]')) texto = ('[arquivo] ' + texto).trim();
      texto = texto.replace(/\s+/g, ' ').trim();
      if (!texto) continue;
      let tempo = lerPre(pre && pre.getAttribute('data-pre-plain-text'));
      if (!tempo) { // sem o atributo (fotos, áudios): só a hora visível
        const hm = (el.innerText || '').match(/(\d{1,2}):(\d{2})\s*$/m);
        if (hm) tempo = { hora: +hm[1], min: +hm[2], soHora: true };
      }
      mensagensWa.set(id, { lado: el.classList.contains('message-out') ? 'servidor' : 'parte', texto, tempo, y: linha.getBoundingClientRect().top + caixa.scrollTop });
    }
  };
  avisar('lendo as mensagens…');
  const passo = Math.max(200, caixa.clientHeight * 0.7);
  for (let y = 0, i = 0, ultimo = -1; i < 400; i++) {
    caixa.scrollTop = y;
    await espera(120);
    coletar();
    if (ehWhats) coletarWa();
    if (caixa.scrollTop + caixa.clientHeight >= caixa.scrollHeight - 8) break;
    if (caixa.scrollTop <= ultimo + 2) break; // não anda mais: fim da conversa
    ultimo = caixa.scrollTop;
    y = caixa.scrollTop + passo;
  }

  // Arquivos citados no texto (ex.: "documento.pdf") viram marcação de arquivo
  const lista = [...linhas.values()].sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
  for (const l of lista) if (/\.(pdf|jpe?g|png|heic|webp)\b/i.test(l.texto) && !/compartilhou|shared/i.test(l.texto)) l.texto = '[arquivo] ' + l.texto;

  // Telefone: só da conversa aberta (cabeçalho) ou do painel de dados do contato, à direita.
  // A lista de conversas, à esquerda, é ignorada.
  const RE_TEL = /\+\s?\d{2}\s?\(?\d{2}\)?\s?9?\d{4}[-\s]?\d{4}|\(\d{2}\)\s?9?\d{4}-?\d{4}/;
  const limiteEsq = pagina ? 0 : caixa.getBoundingClientRect().left - 4;
  const listaContatos = ehWhats ? document.querySelector('#pane-side') : null;
  const cands = [];
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let nt;
  while ((nt = walk.nextNode())) {
    const t = (nt.textContent || '').trim();
    if (t.length > 40 || !RE_TEL.test(t) || !nt.parentElement || aviso.contains(nt.parentElement)) continue;
    if (listaContatos && listaContatos.contains(nt.parentElement)) continue;
    const r = nt.parentElement.getBoundingClientRect();
    if (!r.width || r.right < limiteEsq) continue;           // à esquerda da conversa: lista de contatos
    if (caixa.contains(nt.parentElement) && !pagina) continue; // dentro das mensagens: número citado no texto
    cands.push({ t: t.match(RE_TEL)[0], x: r.left });
  }
  cands.sort((a, b) => b.x - a.x); // painel da direita primeiro, depois o cabeçalho
  const telefones = [...new Set(cands.map((c) => c.t))].slice(0, 3);
  // Nome: cabeçalho da conversa aberta
  let nome = '';
  const cabecalho = ehWhats ? document.querySelector('#main header') : null;
  if (cabecalho) { const sp = cabecalho.querySelector('span[dir="auto"], span[title]'); nome = sp ? (sp.getAttribute('title') || sp.innerText || '').trim() : ''; }
  let avisoTelefone = '';
  if (!telefones.length) avisoTelefone = ehWhats
    ? 'O telefone não aparece: no WhatsApp Web, abra os dados do contato (clique no nome no topo da conversa) e clique de novo em Ler conversa — ou preencha o telefone.'
    : 'O telefone não aparece na tela: abra o painel de dados do contato e leia de novo, ou preencha o telefone.';
  if (ehWhats && RE_TEL.test(nome)) { telefones.unshift(nome.match(RE_TEL)[0]); nome = ''; avisoTelefone = ''; }
  const dados = {
    tipo: 'ciri-conversa', versao: 1, botao: 12,
    origem: location.host, titulo: document.title,
    largura: pagina ? window.innerWidth : caixa.clientWidth,
    linhas: lista, telefones, nome, avisoTelefone,
    mensagens: null,
    textoCaixa: (caixa.innerText || '').slice(0, 200000),
    data: new Date().toISOString(),
  };

  // 4. Leitura pronta: o gerador só abre agora, num clique da pessoa (a aba do chat
  //    precisa ficar à frente durante a leitura, senão o navegador a "adormece")
  dados.id = Math.random().toString(36).slice(2);
  // Início da conversa (opcional): o que estiver acima fica de fora da certidão e do print
  const msgsY = ehWhats ? [...mensagensWa.values()].sort((a, b) => a.y - b.y) : null;
  const textoTodo = dados.textoCaixa;
  let inicioY = null;
  const aplicarInicio = () => {
    const y0 = inicioY == null ? -Infinity : inicioY - 2;
    dados.linhas = lista.filter((l) => l.y1 >= y0);
    dados.mensagens = msgsY ? msgsY.filter((m) => m.y >= y0).map(({ y, ...m }) => m) : null;
    dados.textoCaixa = inicioY == null ? textoTodo : dados.linhas.map((l) => l.texto).join('\n');
    dados.inicioEscolhido = inicioY != null;
  };
  aplicarInicio();
  const msgsParte = lista.length;
  aviso.textContent = '';
  aviso.style.cursor = 'default';
  const titulo = document.createElement('div');
  titulo.textContent = `Certidões CIRI: conversa lida (${msgsParte} trechos).`;
  const subtitulo = document.createElement('div');
  subtitulo.style.cssText = 'font-size:12.5px;opacity:.85;margin-top:3px;max-width:420px';
  subtitulo.textContent = 'Toda a conversa. Se houver uma intimação/citação anterior, use "Escolher o início".';
  const estilo = 'margin:8px 8px 0 0;font:600 14px Segoe UI,Arial,sans-serif;color:#fff;border:0;border-radius:6px;padding:7px 14px;cursor:pointer';
  const botao = document.createElement('button');
  botao.textContent = 'Abrir a certidão';
  botao.style.cssText = estilo + ';background:#b8860b';
  const botaoPrint = document.createElement('button');
  botaoPrint.textContent = 'Gerar PDF do print';
  botaoPrint.title = 'Fotografa a conversa e os dados do contato, rolando do início ao fim, e monta o PDF no gerador';
  botaoPrint.style.cssText = estilo + ';background:#2f5d8f;border:1px solid #fff6';
  const fechar = document.createElement('button');
  fechar.textContent = 'Cancelar';
  fechar.style.cssText = 'margin:8px 0 0 0;font:13px Segoe UI,Arial,sans-serif;background:transparent;color:#fff;border:1px solid #fff8;border-radius:6px;padding:6px 10px;cursor:pointer';
  fechar.onclick = fim;
  const botaoInicio = document.createElement('button');
  botaoInicio.textContent = 'Escolher o início';
  botaoInicio.title = 'Clique na mensagem da abordagem atual: o que estiver antes fica de fora da certidão e do print';
  botaoInicio.style.cssText = estilo + ';background:transparent;border:1px solid #fff9';
  aviso.append(titulo, subtitulo, botao);
  if (ehWhats || !pagina) aviso.append(botaoPrint);
  aviso.append(botaoInicio, fechar);

  // ---------- Escolher o início ----------
  const marca = document.createElement('div');
  marca.setAttribute('data-ciri-marca', '1');
  marca.style.cssText = 'position:fixed;z-index:2147483646;height:0;border-top:3px dashed #b8860b;pointer-events:none;display:none';
  const rotuloMarca = document.createElement('span');
  rotuloMarca.textContent = 'Início da certidão e do print ▼';
  rotuloMarca.style.cssText = 'position:absolute;right:6px;top:-22px;background:#b8860b;color:#fff;font:600 12px Segoe UI,Arial,sans-serif;padding:2px 8px;border-radius:4px';
  marca.append(rotuloMarca);
  document.body.appendChild(marca);
  const posMarca = (yAbs) => {
    const r = caixa.getBoundingClientRect();
    const yv = yAbs - caixa.scrollTop + r.top;
    marca.style.left = r.left + 'px'; marca.style.width = r.width + 'px'; marca.style.top = yv + 'px';
    marca.style.display = yv < r.top - 2 || yv > r.bottom ? 'none' : 'block';
  };
  let capturando = false;
  const aoRolar = () => { if (inicioY != null && !capturando) posMarca(inicioY); };
  caixa.addEventListener('scroll', aoRolar, { passive: true });
  // topo da mensagem clicada (balão inteiro)
  const topoDaMensagem = (alvo, yClique) => {
    const r = caixa.getBoundingClientRect();
    let el = ehWhats ? (alvo.closest('[data-id]') || alvo.closest('.message-in, .message-out')) : null;
    if (!el) {
      el = alvo;
      while (el.parentElement && el.parentElement !== caixa && el.parentElement.getBoundingClientRect().height < Math.min(600, r.height * 0.8) && el.parentElement.getBoundingClientRect().width < r.width * 0.98) el = el.parentElement;
    }
    const t = el && el !== caixa ? el.getBoundingClientRect().top : yClique;
    return Math.min(t, yClique) - r.top + caixa.scrollTop - 6;
  };
  botaoInicio.onclick = () => {
    aviso.style.visibility = 'hidden';
    const dica = document.createElement('div');
    dica.textContent = 'Clique na mensagem da abordagem atual (onde a certidão e o print devem começar). Esc cancela.';
    dica.style.cssText = 'position:fixed;z-index:2147483647;left:50%;top:12px;transform:translateX(-50%);background:#1f3a5f;color:#fff;font:600 14px Segoe UI,Arial,sans-serif;padding:10px 16px;border-radius:8px;box-shadow:0 4px 18px #0005';
    document.body.appendChild(dica);
    const guia = document.createElement('div');
    guia.style.cssText = 'position:fixed;z-index:2147483646;height:0;border-top:2px solid #b8860b;pointer-events:none';
    document.body.appendChild(guia);
    const r = caixa.getBoundingClientRect();
    guia.style.left = r.left + 'px'; guia.style.width = r.width + 'px'; guia.style.display = 'none';
    const mover = (e) => {
      const rr = caixa.getBoundingClientRect();
      const dentro = e.clientX >= rr.left && e.clientX <= rr.right && e.clientY >= rr.top && e.clientY <= rr.bottom;
      guia.style.display = dentro ? 'block' : 'none';
      guia.style.top = e.clientY + 'px';
    };
    const sair = () => {
      document.removeEventListener('mousemove', mover, true);
      document.removeEventListener('click', clicar, true);
      document.removeEventListener('keydown', tecla, true);
      dica.remove(); guia.remove();
      aviso.style.visibility = '';
    };
    const clicar = (e) => {
      const rr = caixa.getBoundingClientRect();
      if (e.clientX < rr.left || e.clientX > rr.right || e.clientY < rr.top || e.clientY > rr.bottom) return;
      e.preventDefault(); e.stopPropagation();
      inicioY = Math.max(0, topoDaMensagem(e.target, e.clientY));
      aplicarInicio();
      posMarca(inicioY);
      sair();
      const primeira = (dados.mensagens && dados.mensagens[0]) || dados.linhas.find((l) => l.texto.length > 12) || dados.linhas[0];
      const trecho = primeira ? primeira.texto.slice(0, 70) : '';
      subtitulo.textContent = `Começa em: “${trecho}${trecho.length >= 70 ? '…' : ''}”. O que está acima fica de fora.`;
      botaoInicio.textContent = 'Mudar o início';
      titulo.textContent = `Certidões CIRI: conversa lida (${dados.linhas.length} trechos a partir do início escolhido).`;
    };
    const tecla = (e) => { if (e.key === 'Escape') { e.preventDefault(); sair(); } };
    document.addEventListener('mousemove', mover, true);
    document.addEventListener('click', clicar, true);
    document.addEventListener('keydown', tecla, true);
  };

  // ---------- PDF do print (WhatsApp Web) ----------
  // Fotografa a área da conversa + painel "Dados do contato" (sem a lista de conversas, à esquerda),
  // rolando do início ao fim. Cada tela repete um trecho do fim da anterior.
  const RE_PROC = /\b\d{7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4}\b/;
  const areaDoPrint = () => {
    // WhatsApp: #main. Outros (ViperChat): sobe da área das mensagens até a coluna da conversa
    // (cabeçalho + mensagens + caixa de resposta), sem pegar a lista de conversas à esquerda
    let main = document.querySelector('#main');
    if (!main) {
      const rc = caixa.getBoundingClientRect();
      main = caixa;
      while (main.parentElement && main.parentElement !== document.body) {
        const r = main.parentElement.getBoundingClientRect();
        if (r.left < rc.left - 40 || r.width > innerWidth * 0.92) break;
        main = main.parentElement;
      }
    }
    const rm = main.getBoundingClientRect();
    let up = main;
    while (up.parentElement && up.parentElement !== document.body && up.parentElement.getBoundingClientRect().left >= rm.left - 2) up = up.parentElement;
    let direita = Math.max(rm.right, up.getBoundingClientRect().right);
    // painel de dados do contato aberto à direita da conversa
    let painel = null;
    if (rm.right < innerWidth - 60) {
      let el = document.elementFromPoint(Math.min(innerWidth - 5, rm.right + 40), innerHeight * 0.4);
      while (el && el !== document.body && el.getBoundingClientRect().height < innerHeight * 0.7) el = el.parentElement;
      if (el && el !== document.body && el.getBoundingClientRect().left >= rm.right - 4) { painel = el; direita = Math.max(direita, el.getBoundingClientRect().right); }
    }
    const x = Math.max(0, rm.left), y = Math.max(0, rm.top);
    const baixo = Math.min(innerHeight, Math.max(rm.bottom, painel ? painel.getBoundingClientRect().bottom : 0));
    const temPainel = !!painel || direita - caixa.getBoundingClientRect().right > 150; // painel do contato dentro da área
    return { x, y, w: Math.min(innerWidth, direita) - x, h: baixo - y, painel, temPainel };
  };
  const nomeNoWhats = (painel) => {
    if (!painel) return '';
    const w = document.createTreeWalker(painel, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = w.nextNode())) { const t = (n.textContent || '').trim(); if (/^~\s?\S/.test(t) && t.length < 60) return t; }
    return '';
  };
  // cor de fundo da área das mensagens (para cobrir o que fica acima do início escolhido)
  const corDeFundo = () => {
    for (let el = caixa; el && el !== document.documentElement; el = el.parentElement) {
      const c = getComputedStyle(el).backgroundColor;
      if (c && !/rgba\(0, 0, 0, 0\)|transparent/.test(c)) return c;
    }
    return '#ffffff';
  };
  const telaParaJpeg = (f, area) => {
    const s = f.escala, ox = f.dx || 0, oy = f.dy || 0;
    const c = document.createElement('canvas');
    const esc = Math.min(1, 1600 / (area.w * s));
    c.width = Math.round(area.w * s * esc); c.height = Math.round(area.h * s * esc);
    const g = c.getContext('2d');
    g.drawImage(f.fonte, (area.x + ox) * s, (area.y + oy) * s, area.w * s, area.h * s, 0, 0, c.width, c.height);
    // o que estiver acima do início escolhido (conversa anterior) sai em branco
    if (inicioY != null) {
      const rc = caixa.getBoundingClientRect();
      const yv = Math.min(rc.bottom, inicioY - caixa.scrollTop + rc.top);
      if (yv > rc.top + 1) {
        const k = c.width / area.w;
        g.fillStyle = corDeFundo();
        g.fillRect((rc.left - area.x) * k, (rc.top - area.y) * k, rc.width * k, (yv - rc.top) * k);
      }
    }
    return new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.85));
  };
  const fotosVistas = new Map();
  const coletarFotos = () => {
    const rc = caixa.getBoundingClientRect();
    const imgs = ehWhats ? document.querySelectorAll('#main .message-in img') : [...caixa.querySelectorAll('img')].filter((im) => { const r = im.getBoundingClientRect(); return r.left + r.width / 2 < rc.left + rc.width / 2; });
    for (const im of imgs) {
      const r = im.getBoundingClientRect();
      if (inicioY != null && r.top - rc.top + caixa.scrollTop < inicioY) continue;
      if (r.width < 110 || r.height < 80 || !im.naturalWidth || im.naturalWidth < 160) continue;
      if ((ehWhats && !/^(blob:|data:image)/.test(im.src || '')) || !im.src || fotosVistas.has(im.src)) continue;
      try {
        const k = Math.min(1, 1800 / Math.max(im.naturalWidth, im.naturalHeight));
        const c = document.createElement('canvas');
        c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
        const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(im, 0, 0, c.width, c.height);
        const msg = im.closest('.message-in');
        const pre = msg && msg.querySelector('[data-pre-plain-text]');
        const hm = ((msg && msg.innerText) || '').match(/(\d{1,2}:\d{2})\s*$/m);
        fotosVistas.set(im.src, { src: c.toDataURL('image/jpeg', 0.9), legenda: hm ? hm[1].replace(':', 'h') : '', pre: pre ? pre.getAttribute('data-pre-plain-text') : '' });
      } catch (e) { fotosVistas.set(im.src, null); /* imagem protegida: fica de fora */ }
    }
  };
  // Fonte das fotos da tela: extensão (sem pedir nada) ou compartilhamento da aba (botão da barra)
  const abrirCamera = async () => {
    if (EXT) {
      let ultima = 0;
      return {
        foto: async () => {
          const falta = 600 - (Date.now() - ultima); if (falta > 0) await espera(falta); // limite do navegador: 2 por segundo
          ultima = Date.now();
          const url = await EXT.runtime.sendMessage({ tipo: 'ciri-foto-tela' });
          if (!url || url.erro) throw new Error((url && url.erro) || 'sem imagem');
          const img = new Image(); img.src = url; await img.decode();
          return { fonte: img, escala: img.naturalWidth / innerWidth };
        },
        fechar: () => {},
      };
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) throw new Error('Este navegador não permite capturar a tela pelo botão.');
    // Firefox: não compartilha só a aba; compartilha a janela e o site corta a barra de endereço e as abas
    const firefox = typeof window.mozInnerScreenX === 'number';
    const opcoes = firefox ? { video: { frameRate: 5 }, audio: false }
      : { video: { displaySurface: 'browser', frameRate: 5 }, audio: false, preferCurrentTab: true, selfBrowserSurface: 'include', surfaceSwitching: 'exclude' };
    // Uma permissão por aba: o compartilhamento fica aberto para as próximas conversas desta aba
    // e é encerrado sozinho depois de 10 minutos sem uso (ou quando a pessoa clica em "Parar" no navegador)
    const guardada = window.__ciriCamera;
    let stream, video;
    if (guardada && guardada.stream.getVideoTracks().some((t) => t.readyState === 'live')) {
      ({ stream, video } = guardada);
      clearTimeout(guardada.timer);
    } else {
      stream = await navigator.mediaDevices.getDisplayMedia(opcoes);
      video = document.createElement('video');
      video.muted = true; video.srcObject = stream; await video.play();
      await espera(500);
    }
    const trilha = stream.getVideoTracks()[0];
    const encerrar = () => { stream.getTracks().forEach((t) => t.stop()); if (window.__ciriCamera && window.__ciriCamera.stream === stream) window.__ciriCamera = null; };
    const sup = trilha.getSettings().displaySurface;
    if (!firefox && sup && sup !== 'browser') { encerrar(); throw new Error('Escolha a opção "Esta aba" (não a tela inteira nem uma janela).'); }
    window.__ciriCamera = { stream, video, timer: 0 };
    const fechar = () => { // não encerra: guarda para a próxima conversa
      if (!window.__ciriCamera) return;
      clearTimeout(window.__ciriCamera.timer);
      window.__ciriCamera.timer = setTimeout(encerrar, 10 * 60 * 1000);
    };
    const medir = () => {
      const fw = video.videoWidth;
      if (!firefox || sup === 'browser') return { escala: fw / innerWidth, dx: 0, dy: 0 };
      if (sup === 'monitor') { // tela inteira: posição da página na tela
        const s = fw / screen.width;
        return { escala: s, dx: window.mozInnerScreenX - (screen.left || 0), dy: window.mozInnerScreenY - (screen.top || 0) };
      }
      // janela: a imagem começa no canto da janela
      return { escala: fw / outerWidth, dx: window.mozInnerScreenX - screenX, dy: window.mozInnerScreenY - screenY };
    };
    return {
      foto: async () => {
        await new Promise((ok) => { setTimeout(ok, 350); if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(() => setTimeout(ok, 30)); });
        return { fonte: video, ...medir() };
      },
      fechar,
    };
  };
  // Rolagem suave (desliza em vez de pular), no mesmo tempo da espera de antes; depois confere que parou
  const rolarSuave = async (destino, ms = 300) => {
    const ini = caixa.scrollTop;
    const fimR = Math.max(0, Math.min(destino, caixa.scrollHeight - caixa.clientHeight));
    const dist = fimR - ini;
    if (Math.abs(dist) > 1) {
      const t0 = performance.now();
      await new Promise((ok) => {
        const passo = (t) => {
          const k = Math.min(1, (t - t0) / ms);
          const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2; // acelera e freia devagar
          caixa.scrollTop = ini + dist * e;
          if (k < 1) requestAnimationFrame(passo); else ok();
        };
        requestAnimationFrame(passo);
      });
    }
    // espera a tela ficar parada (2 quadros iguais) antes de fotografar
    let ult = -1;
    for (let i = 0; i < 10; i++) {
      await new Promise((ok) => requestAnimationFrame(() => ok()));
      if (Math.abs(caixa.scrollTop - ult) < 0.5) break;
      ult = caixa.scrollTop;
    }
    await espera(60);
  };
  botaoPrint.onclick = async () => {
    botaoPrint.disabled = true; botao.disabled = true;
    let camera;
    try { camera = await abrirCamera(); } catch (e) {
      titulo.textContent = 'Certidões CIRI: ' + (e && e.name === 'NotAllowedError' ? 'captura cancelada.' : (e.message || 'não foi possível capturar a tela.'));
      botaoPrint.disabled = false; botao.disabled = false; return;
    }
    const area = areaDoPrint();
    const telas = [];
    // durante a captura o aviso some da tela (senão sairia no print); o título da aba mostra o andamento
    const tituloAba = document.title;
    const avisarCaptura = (t) => { document.title = 'Certidões CIRI: ' + t; };
    aviso.style.visibility = 'hidden';
    try {
      capturando = true; marca.style.display = 'none';
      await rolarSuave(inicioY == null ? 0 : Math.max(0, inicioY), 450); await espera(250);
      for (let i = 0; i < 60; i++) {
        coletarFotos();
        const f = await camera.foto();
        telas.push(await telaParaJpeg(f, area));
        if (caixa.scrollTop + caixa.clientHeight >= caixa.scrollHeight - 8) break;
        const antes = caixa.scrollTop;
        await rolarSuave(antes + Math.max(Math.round(caixa.clientHeight * 0.5), caixa.clientHeight - 70)); // a última linha da tela anterior abre a seguinte
        // não andou (fim da conversa, com espaço sobrando embaixo): a próxima tela só repetiria a anterior
        if (caixa.scrollTop - antes < 40) break;
        avisarCaptura(`fotografando a conversa (${telas.length} telas)…`);
      }
    } catch (e) {
      titulo.textContent = 'Certidões CIRI: a captura parou (' + (e.message || e) + ').';
    } finally { camera.fechar(); aviso.style.visibility = ''; document.title = tituloAba; capturando = false; aoRolar(); }
    const servidor = (dados.mensagens || []).filter((m) => m.lado === 'servidor').map((m) => m.texto).join('\n') + '\n' + dados.textoCaixa;
    const proc = servidor.match(RE_PROC);
    dados.print = {
      telas,
      fotos: [...fotosVistas.values()].filter(Boolean),
      cab: { sistema: ehWhats ? 'WhatsApp Web' : (/chatwoot|viper/i.test(location.host + ' ' + document.title) ? 'ViperChat' : location.host), telefone: telefones[0] || '', nomeWhats: nomeNoWhats(area.painel), nome, processo: proc ? proc[0] : '', quando: new Date().toISOString(), painel: area.temPainel },
    };
    titulo.textContent = `Certidões CIRI: print pronto (${telas.length} telas${dados.print.fotos.length ? ', ' + dados.print.fotos.length + ' foto(s) da parte' : ''}).` + (area.temPainel ? '' : ' Dica: abra os dados do contato antes, para o telefone e a foto de perfil saírem no print.');
    botao.textContent = 'Abrir a certidão e o PDF';
    botao.disabled = false;
    botaoPrint.remove();
  };

  // Plano B: arquivo .ciri com a conversa lida e o print (arrastar no gerador)
  const salvarArquivo = async () => {
    const paraUrl = (b) => (b instanceof Blob ? new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(b); }) : b);
    const copia = { ...dados };
    if (dados.print) copia.print = { ...dados.print, telas: await Promise.all(dados.print.telas.map(paraUrl)) };
    const blob = new Blob([JSON.stringify(copia)], { type: 'application/octet-stream' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    const tel = ((dados.telefones && dados.telefones[0]) || '').replace(/\D/g, '').slice(-9);
    a.download = `conversa${tel ? '-' + tel : ''}-${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}.ciri`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 120000);
    titulo.textContent = 'Certidões CIRI: arquivo salvo em Downloads (' + a.download + '). Arraste-o na área "Arraste aqui os prints" do gerador.';
  };
  botao.onclick = async () => {
    if (EXT) {
      botao.disabled = true; botao.textContent = 'Enviando…';
      try {
        const paraUrl = (b) => (b instanceof Blob ? new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(b); }) : b);
        if (dados.print) dados.print.telas = await Promise.all(dados.print.telas.map(paraUrl));
        await EXT.runtime.sendMessage({ tipo: 'ciri-entregar', dados }); fim();
      }
      catch (e) { titulo.textContent = 'Certidões CIRI: não foi possível abrir o gerador (' + (e.message || e) + ').'; botao.disabled = false; botao.textContent = 'Abrir a certidão'; }
      return;
    }
    // Firefox: o envio direto entre abas costuma ser bloqueado; o arquivo .ciri já é baixado junto
    const firefox = typeof window.mozInnerScreenX === 'number';
    const janela = window.open(SITE + (firefox ? '#leitor-arquivo' : '#leitor'), 'certidoes-ciri');
    if (!janela) { titulo.textContent = 'Certidões CIRI: o navegador bloqueou a nova aba. Permita pop-ups para este site e clique de novo.'; return; }
    const rotulo = botao.textContent;
    botao.disabled = true; botao.textContent = 'Enviando…';
    let arquivoBaixado = false;
    if (firefox) { try { await salvarArquivo(); arquivoBaixado = true; } catch (e) { /* tenta o envio direto */ } }
    // 1) espera o gerador abrir (mensagem pequena); 2) envia tudo uma única vez; 3) espera a confirmação
    let pronto = false, entregue = false, alvo = janela;
    const ouvir = (e) => {
      if (e.origin !== ORIGEM || !e.data) return;
      if (e.data.tipo === 'ciri-pronto') { pronto = true; if (e.source) alvo = e.source; }
      if (e.data.tipo === 'ciri-recebido' && e.data.id === dados.id) entregue = true;
    };
    window.addEventListener('message', ouvir);
    for (let i = 0; i < (firefox ? 40 : 150) && !pronto; i++) {
      try { janela.postMessage({ tipo: 'ciri-ola' }, ORIGEM); } catch (e) { /* aba ainda carregando */ }
      await espera(200);
    }
    if (pronto) {
      try { alvo.postMessage(dados, ORIGEM); } catch (e) { /* aba fechada */ }
      for (let i = 0; i < 300 && !entregue; i++) await espera(200);
    }
    window.removeEventListener('message', ouvir);
    if (entregue) { fim(); return; }
    titulo.textContent = arquivoBaixado
      ? 'Certidões CIRI: arquivo .ciri baixado. Na aba do gerador, arraste-o (direto do painel de downloads, a seta no alto à direita) para a área indicada.'
      : 'Certidões CIRI: o gerador não recebeu. Clique em "Salvar arquivo" e arraste o arquivo baixado na área de prints do gerador — ou clique de novo em ' + rotulo + '.';
    botao.disabled = false; botao.textContent = rotulo;
    if (!aviso.querySelector('[data-ciri-salvar]')) {
      const salvar = document.createElement('button');
      salvar.setAttribute('data-ciri-salvar', '1');
      salvar.textContent = 'Salvar arquivo';
      salvar.title = 'Baixa a conversa lida (e o print) num arquivo .ciri para arrastar no gerador';
      salvar.style.cssText = estilo + ';background:#2f5d8f;border:1px solid #fff6';
      salvar.onclick = salvarArquivo;
      botao.after(salvar);
    }
  };
})();
