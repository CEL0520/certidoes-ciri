import * as N from './nucleo.js?v=0.11.6';
import { analisarArquivo, ocrInstalado, desenharPrint, pdfjsLib } from './leitura.js?v=0.11.6';
import { montarPdfPrint, arquivosParaFotos, pdfParaPaginas, LIMITE_PROJUDI } from './printpdf.js?v=0.11.6';
import * as J from './juntar.js?v=0.11.6';

const $ = (id) => document.getElementById(id);
const estado = window.__ciri = {
  fontes: [], temOcr: false, visivel: 0, zoom: 1, visorAberto: true, recebidos: new Set(),
  adicionando: false, atoConfirmado: false, contatos: [],
};

const CAMPOS = ['situacao', 'tipo', 'qualificacao', 'pj', 'representante', 'papelRep', 'nomes', 'telefone', 'numeroComum', 'textoComum', 'email',
  'data', 'hora', 'tipoAto', 'evento', 'extras', 'identidadeData', 'identidadeHora', 'frase', 'tacita',
  'docTipo', 'audData', 'audHora', 'audLink', 'audFrust', 'encData', 'encHora', 'emailDocs', 'confData', 'confHora', 'confEmail', 'confPor', 'falhaTipo'];
const ehFrustrada = N.ehFrustrada;
const SIT_FRUST = Object.keys(N.SITUACOES).filter(ehFrustrada);

// ---------- Preparação ----------
for (const [k, v] of Object.entries(N.SITUACOES)) $('situacao').add(new Option(v, k));
for (const [k, v] of Object.entries(N.ROTULOS_QUALIFICACAO)) $('qualificacao').add(new Option(v, k));
$('tipo').hidden = true; // o ato é escolhido nos botões do topo da certidão
$('tipo').closest('label').hidden = true;

(async () => {
  const origem = await ocrInstalado();
  estado.temOcr = !!origem;
  const s = $('statusOcr');
  if (origem === 'local') { s.textContent = 'OCR instalado'; s.className = 'selo ok'; }
  else if (origem === 'internet') { s.textContent = 'OCR pronto'; s.className = 'selo ok'; s.title = 'Arquivos do OCR carregados da internet; a leitura dos prints é feita neste computador.'; }
  else { s.textContent = 'OCR não instalado – veja o LEIA-ME'; s.className = 'selo falta'; }
})();

// ---------- Entrada de arquivos ----------
const zona = $('zona');
zona.addEventListener('dragover', (e) => { e.preventDefault(); zona.classList.add('sobre'); });
zona.addEventListener('dragleave', () => zona.classList.remove('sobre'));
zona.addEventListener('drop', (e) => { e.preventDefault(); zona.classList.remove('sobre'); receber([...e.dataTransfer.files]); });
zona.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') $('arquivos').click(); });
$('arquivos').addEventListener('change', (e) => { receber([...e.target.files]); e.target.value = ''; });

function progresso(msg, erro = false) {
  const p = $('progresso');
  p.hidden = !msg; p.textContent = msg || ''; p.classList.toggle('erro', erro);
}

// Arquivo do print salvo pelo botão "Ler conversa" (.ciri), quando a entrega direta falha
async function lerArquivoCiri(a) {
  const d = JSON.parse(await a.text());
  if (!d || d.tipo !== 'ciri-conversa') throw new Error('arquivo .ciri inválido');
  const paraBlob = async (x) => (typeof x === 'string' && x.startsWith('data:') ? (await fetch(x)).blob() : x);
  if (d.print) d.print.telas = await Promise.all((d.print.telas || []).map(paraBlob));
  d.id = d.id || Math.random().toString(36).slice(2);
  if (estado.recebidos.has(d.id)) return;
  estado.recebidos.add(d.id);
  receberConversa(d);
  const faixa = $('faixaCiri'); if (faixa) faixa.remove();
}
async function receber(arquivos) {
  const ciri = arquivos.filter((a) => /\.ciri$/i.test(a.name));
  for (const a of ciri) { try { await lerArquivoCiri(a); } catch (e) { alert('Não foi possível abrir ' + a.name + ': ' + (e.message || e)); } }
  arquivos = arquivos.filter((a) => !/\.ciri$/i.test(a.name));
  for (const a of arquivos) {
    try {
      progresso(`Lendo ${a.name}…`);
      const lista = await analisarArquivo(a, progresso, estado.temOcr);
      for (const r of lista) estado.fontes.push({ ...r, ativa: true, file: a });
      estado.visivel = estado.fontes.length - lista.length;
    } catch (e) {
      progresso(`Não consegui ler ${a.name}: ${e.message}`, true);
      console.error(e);
      return;
    }
  }
  progresso('');
  estado.adicionando = false;
  aposAnalise();
}

// ---------- Lista de fontes ----------
function desenharFontes() {
  const ul = $('fontes');
  ul.innerHTML = '';
  estado.fontes.forEach((fo, i) => {
    const f = fo.f;
    const li = document.createElement('li');
    if (!fo.ativa) li.className = 'inativa';
    const contato = f.canal === 'email' ? f.email : f.telefone;
    const cls = ehFrustrada(f.situacao) ? 'etq frust' : /EXPEDIDA/.test(f.situacao) ? 'etq exp' : 'etq';
    li.innerHTML = `<div><b></b> <span class="meta"></span></div><div class="botoes"><span class="${cls}"></span><button class="mini">remover</button></div>`;
    li.querySelector('b').textContent = fo.arquivo;
    li.querySelector('.meta').textContent = [contato, (f.nomes || []).join(' e ') || f.nome].filter(Boolean).join(' · ');
    li.querySelector('.etq').textContent = N.SITUACOES[f.situacao] + (fo.ativa ? '' : ' (não entra)');
    li.querySelector('button').onclick = () => { estado.fontes.splice(i, 1); aposAnalise(); };
    ul.appendChild(li);
  });
  $('acoesFontes').hidden = !estado.fontes.length;
  $('esperaConversa').hidden = !estado.adicionando;
  $('adicionarConversa').classList.toggle('ativo', estado.adicionando);
}
$('adicionarConversa').onclick = () => { estado.adicionando = true; desenharFontes(); };
$('novaCertidao').onclick = () => {
  estado.print = null; mostrarPrint();
  estado.fontes = []; estado.adicionando = false; estado.atoConfirmado = false; estado.contatos = [];
  aposAnalise();
};

// Regra: se houver um contato com resposta (não frustrado), só ele entra na certidão.
function escolherFontes() {
  const naoFrust = estado.fontes.filter((x) => !ehFrustrada(x.f.situacao));
  estado.fontes.forEach((x) => { x.ativa = naoFrust.length ? x === naoFrust[0] : true; });
  return naoFrust.length ? [naoFrust[0]] : estado.fontes;
}

// ---------- Preencher o formulário a partir da análise ----------
const T = (t) => ({ d: N.fmtData(t), h: N.fmtHora(t) });
function qualificacaoInicial(f, tipo) {
  if (f.perito) return 'perito';
  return tipo === 'citacao' ? 'parte_requerida' : 'parte';
}
function preencher(fo, usadas) {
  const f = fo.f;
  const v = {};
  v.situacao = f.situacao;
  v.tipo = f.tipo || 'intimacao';
  const nomes = (f.nomes && f.nomes.length ? f.nomes : (f.nome || '').split('\n')).filter(Boolean);
  v.nomes = nomes.join('\n');
  v.qualificacao = qualificacaoInicial(f, v.tipo);
  v.pj = !!f.pj || !!f.representante;
  v.representante = f.representante || '';
  v.papelRep = f.papelRep || 'representante legal';
  v.telefone = f.telefone || '';
  v.numeroComum = nomes.length > 1;
  v.textoComum = nomes.length > 1 ? 'número comum a ambas as partes' : $('textoComum').value;
  v.email = f.email || '';
  const p = T(f.tempoPrincipal || (f.tentativas && f.tentativas[0]));
  v.data = p.d; v.hora = p.h;
  v.tipoAto = f.tipoAto || 'ato ordinatório';
  v.evento = f.evento || '';
  v.extras = f.extras || '';
  const id = T(f.identidadeAnterior);
  v.identidadeData = id.d; v.identidadeHora = id.h;
  v.frase = f.frase || 'Recebi e estou ciente';
  v.tacita = f.tacita || '';
  v.docTipo = f.docTipo || 'documento';
  v.audData = f.audiencia ? f.audiencia.data : '';
  v.audHora = f.audiencia ? f.audiencia.hora : '';
  v.audLink = f.audiencia ? !!f.audiencia.link : false;
  v.audFrust = !!f.audiencia && usadas.every((u) => ehFrustrada(u.f.situacao));
  const e = T(f.encerramento);
  v.encData = e.d; v.encHora = e.h;
  v.emailDocs = f.emailDocs || '';
  const c = T(f.confTempo);
  v.confData = c.d; v.confHora = c.h;
  v.confEmail = f.confEmail || '';
  v.confPor = f.confPor || '';
  v.falhaTipo = f.falhaTipo || '';
  for (const k of CAMPOS) {
    const el = $(k);
    if (el.type === 'checkbox') el.checked = !!v[k];
    else el.value = v[k] ?? '';
  }
  // Contatos da certidão frustrada: um por conversa (número ou e-mail)
  estado.contatos = usadas.map((u) => {
    const t = T(u.f.tempoPrincipal || (u.f.tentativas || [])[0]);
    return { canal: u.f.canal, situacao: u.f.situacao, telefone: u.f.telefone || '', email: u.f.email || '', data: t.d, hora: t.h, papel: u.f.papelTerceiro || '', falhaTipo: u.f.falhaTipo || '' };
  });
  desenharContatos();
  desenharEscolha(f);

  $('avisos').innerHTML = '';
  const avisos = [...new Set(usadas.flatMap((u) => u.f.avisos || []))];
  for (const a of avisos) { const pp = document.createElement('p'); pp.textContent = a; $('avisos').appendChild(pp); }
  // Diagnóstico: o que foi lido de cada conversa (sem nada além do próprio print)
  $('textoLido').textContent = usadas.map((u) => {
    const cab = `=== ${u.arquivo || ''} · ${u.f.telefone || u.f.email || 'sem telefone'} · ${N.SITUACOES[u.f.situacao] || ''}`;
    const linhas = (u.msgs || []).map((m) => `${m.lado === 'parte' ? 'PARTE   ' : 'SERVIDOR'} ${m.tempo ? (N.fmtData(m.tempo) || '??/??') + ' ' + N.fmtHora(m.tempo) : '-- sem hora --'} | ${m.texto}`);
    const painel = (u.painel || []).length ? ['--- painel do contato ---', ...u.painel] : [];
    return [cab, ...linhas, ...painel].join('\n');
  }).join('\n\n');
  const ul = $('evidencias');
  ul.innerHTML = '';
  for (const u of usadas) for (const ev of u.f.evidencias || []) {
    const li = document.createElement('li');
    li.innerHTML = '<b></b> <span></span>';
    const quem = usadas.length > 1 ? `[${u.f.telefone || u.f.email || ''}] ` : '';
    li.querySelector('b').textContent = `${quem}${ev.rotulo}${ev.tempo ? ` (${N.fmtData(ev.tempo)} ${N.fmtHora(ev.tempo)})` : ''}:`;
    li.querySelector('span').textContent = ev.texto;
    ul.appendChild(li);
  }
}

// ---------- Contatos tentados (frustrada) ----------
function desenharContatos() {
  const caixa = $('contatos');
  caixa.innerHTML = '';
  estado.contatos.forEach((k, i) => {
    const linha = document.createElement('div');
    linha.className = 'contato-linha';
    const num = document.createElement('input');
    num.value = k.canal === 'email' ? k.email : k.telefone;
    num.placeholder = k.canal === 'email' ? 'e-mail' : 'telefone';
    num.title = k.canal === 'email' ? 'E-mail' : 'Telefone';
    const data = document.createElement('input'); data.value = k.data; data.placeholder = 'dd/mm/aaaa';
    const hora = document.createElement('input'); hora.value = k.hora; hora.placeholder = '13h29';
    const sit = document.createElement('select');
    for (const s of SIT_FRUST) {
      if ((k.canal === 'email') !== (s === 'EMAIL_FRUSTRADA')) continue;
      sit.add(new Option(N.SITUACOES[s].replace(/^Frustrada – /, '').replace(/^E-mail – frustrada/, 'E-mail sem resposta'), s));
    }
    sit.value = k.situacao;
    const atualizar = () => {
      if (k.canal === 'email') k.email = num.value.trim(); else k.telefone = num.value.trim();
      k.data = data.value.trim(); k.hora = hora.value.trim(); k.situacao = sit.value;
      if (estado.contatos.length === 1) $('situacao').value = k.situacao;
      gerar();
    };
    if (k.canal !== 'email') aplicarMascara(num, mascaraTelefone);
    aplicarMascara(data, mascaraData);
    aplicarMascara(hora, mascaraHora);
    for (const el of [num, data, hora]) el.addEventListener('input', atualizar);
    sit.addEventListener('change', atualizar);
    linha.append(num, data, hora, sit);
    caixa.appendChild(linha);
  });
}

// ---------- Escolha do ato e da parte (no topo da certidão) ----------
function ladoDaQualificacao(q) {
  for (const [lado, lista] of Object.entries(N.LADO_QUALIFICACAO)) if (lista.includes(q)) return lado;
  return '';
}
function desenharEscolha(f) {
  const tipo = $('tipo').value;
  $('escolhaAto').querySelectorAll('button').forEach((b) => b.classList.toggle('ativo', b.dataset.v === tipo));
  $('linhaParte').hidden = false;
  const lado = ladoDaQualificacao($('qualificacao').value);
  $('escolhaParte').querySelectorAll('button').forEach((b) => {
    b.classList.toggle('ativo', b.dataset.v === lado);
    b.hidden = tipo === 'citacao' && b.dataset.v !== 'requerida';
  });
  const dica = $('escolhaDica');
  if (!estado.atoConfirmado) dica.textContent = f && f.atoIndicado ? '(sugerido pelo print — confirme)' : '(o print não diz — escolha)';
  else dica.textContent = '';
  $('escolha').classList.toggle('confirmada', estado.atoConfirmado);
}
$('escolhaAto').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  $('tipo').value = b.dataset.v;
  if (b.dataset.v === 'citacao' && ladoDaQualificacao($('qualificacao').value) !== 'requerida') $('qualificacao').value = 'parte_requerida';
  estado.atoConfirmado = true;
  // refaz a análise de cada conversa com o ato escolhido (citação: efetivada/expedida; intimação: ciência...)
  const q = $('qualificacao').value;
  for (const fo of estado.fontes) {
    if (!fo.msgs || !fo.msgs.length || fo.f.canal === 'email') continue;
    const antigo = fo.f;
    const f = N.analisarConversa(fo.msgs, { ...(fo.meta || {}), telefone: antigo.telefone, ato: b.dataset.v });
    f.nomes = antigo.nomes; f.nome = antigo.nome; f.pj = antigo.pj; f.representante = antigo.representante; f.papelRep = antigo.papelRep;
    if (antigo.audiencia && !f.audiencia) f.audiencia = antigo.audiencia;
    fo.f = f;
  }
  aposAnalise();
  $('tipo').value = b.dataset.v;
  if (ladoDaQualificacao(q) && (b.dataset.v !== 'citacao' || ladoDaQualificacao(q) === 'requerida')) $('qualificacao').value = q;
  desenharEscolha(); gerar();
});
$('escolhaParte').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  $('qualificacao').value = N.LADO_QUALIFICACAO[b.dataset.v][0];
  estado.atoConfirmado = true;
  desenharEscolha(); gerar();
});
$('qualificacao').addEventListener('change', () => { desenharEscolha(); });

function lerCampos() {
  const c = {};
  for (const k of CAMPOS) { const el = $(k); c[k] = el.type === 'checkbox' ? el.checked : el.value.trim(); }
  return c;
}

// ---------- Mostrar / esconder campos ----------
function ajustarCampos() {
  const sit = $('situacao').value;
  const frust = ehFrustrada(sit) || (estado.contatos.length > 1 && estado.fontes.filter((x) => x.ativa).every((x) => ehFrustrada(x.f.situacao)));
  const canal = /^EMAIL/.test(sit) ? 'email' : 'whatsapp';
  document.querySelectorAll('[data-sit]').forEach((el) => {
    const lista = el.dataset.sit.split(' ');
    const negado = lista[0].startsWith('-');
    const dentro = lista.map((x) => x.replace('-', '')).includes(sit);
    el.hidden = negado ? dentro : !dentro;
  });
  document.querySelectorAll('[data-canal]').forEach((el) => { el.hidden = el.dataset.canal !== canal; });
  document.querySelectorAll('[data-nao-frust]').forEach((el) => { if (frust) el.hidden = true; else if (!el.dataset.canal) el.hidden = false; });
  document.querySelectorAll('[data-frust]').forEach((el) => { el.hidden = !frust; });
  document.querySelectorAll('[data-comum]').forEach((el) => { el.hidden = canal !== 'whatsapp' || !$('numeroComum').checked; });
  $('situacao').closest('label').hidden = frust && estado.contatos.length > 1;
  document.querySelectorAll('[data-pj]').forEach((el) => { el.hidden = !$('pj').checked; });
}

// ---------- Gerar certidões ----------
function gerar() {
  ajustarCampos();
  const c = lerCampos();
  const nomes = c.nomes.split('\n').map((s) => N.limparNome(s)).filter(Boolean);
  if (!nomes.length) nomes.push('');
  const caixa = $('certidoes');
  caixa.innerHTML = '';
  const frust = ehFrustrada(c.situacao) || (estado.contatos.length > 1 && estado.fontes.filter((x) => x.ativa).every((x) => ehFrustrada(x.f.situacao)));
  for (const nome of nomes) {
    let md;
    if (frust) {
      const contatos = estado.contatos.length ? estado.contatos
        : [{ canal: /^EMAIL/.test(c.situacao) ? 'email' : 'whatsapp', situacao: c.situacao, telefone: c.telefone, email: c.email, data: c.data, hora: c.hora, falhaTipo: c.falhaTipo }];
      md = N.gerarFrustrada({ ...c, nome }, contatos);
    } else {
      md = N.gerarCertidao({ ...c, nome });
    }
    const div = document.createElement('div');
    div.className = 'certidao';
    div.innerHTML = '<div class="cab"><span></span><div class="botoes"><button class="copiar">Copiar com formatação</button><button class="sec copiarTexto">Copiar só o texto</button></div></div><div class="texto" contenteditable="true" spellcheck="true"></div>';
    div.querySelector('.cab span').textContent = (frust && estado.contatos.length > 1 ? 'Vários contatos · ' : '') + (nome || 'Certidão');
    const texto = div.querySelector('.texto');
    texto.innerHTML = N.paraHtml(md);
    div.querySelector('.copiar').onclick = (e) => copiar(texto, true, e.target);
    div.querySelector('.copiarTexto').onclick = (e) => copiar(texto, false, e.target);
    caixa.appendChild(div);
  }
}

// HTML limpo para colar no Projudi: Arial 16, justificado, só negrito e itálico.
// Sem cor nem fundo: o texto assume a cor do editor onde é colado.
const FONTE_COLAR = 'font-family: Arial, Helvetica, sans-serif; font-size: 16pt; text-align: justify;';
function htmlLimpo(el) {
  const fora = (n) => {
    if (n.nodeType === 3) return n.textContent.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    if (n.nodeType !== 1) return '';
    const dentro = [...n.childNodes].map(fora).join('');
    const tag = n.tagName.toLowerCase();
    if (tag === 'b' || tag === 'strong') return `<b>${dentro}</b>`;
    if (tag === 'i' || tag === 'em') return `<i>${dentro}</i>`;
    if (tag === 'br') return '<br>';
    if (tag === 'div' || tag === 'p') return `<br>${dentro}`; // quebras feitas ao editar na caixa
    return dentro;
  };
  const corpo = [...el.childNodes].map(fora).join('').replace(/^(<br>)+/, '');
  return `<p style="${FONTE_COLAR}"><span style="font-family: Arial, Helvetica, sans-serif; font-size: 16pt;">${corpo}</span></p>`;
}

async function copiar(el, comFormato, botao) {
  const html = htmlLimpo(el);
  const texto = el.innerText;
  let ok = false;
  try {
    if (comFormato && window.ClipboardItem) {
      await navigator.clipboard.write([new ClipboardItem({
        'text/html': new Blob([html], { type: 'text/html' }),
        'text/plain': new Blob([texto], { type: 'text/plain' }),
      })]);
    } else {
      await navigator.clipboard.writeText(texto);
    }
    ok = true;
  } catch { /* segue para a alternativa */ }
  if (!ok) {
    // Alternativa (navegadores sem acesso à área de transferência): o mesmo conteúdo, pelo evento de cópia
    const naCopia = (e) => {
      e.preventDefault();
      if (comFormato) e.clipboardData.setData('text/html', html);
      e.clipboardData.setData('text/plain', texto);
    };
    document.addEventListener('copy', naCopia, { once: true });
    document.execCommand('copy');
  }
  const antes = botao.textContent;
  botao.textContent = 'Copiado!';
  setTimeout(() => { botao.textContent = antes; }, 1400);
}

$('copiarDiag').onclick = (e) => copiar($('textoLido'), false, e.target);

// ---------- Formato automático ao digitar: telefone, data e hora ----------
const so = (v) => v.replace(/\D/g, '');
export function mascaraTelefone(v) {
  let d = so(v);
  if (d.length > 11 && d.startsWith('55')) d = d.slice(2); // sem o +55
  d = d.slice(0, 11);
  if (d.length <= 2) return d.length ? `(${d}` : '';
  const ddd = d.slice(0, 2), n = d.slice(2);
  if (n.length <= 4) return `(${ddd}) ${n}`;
  const corte = n.length === 9 ? 5 : 4; // celular (9 dígitos) ou fixo (8)
  return `(${ddd}) ${n.slice(0, corte)}-${n.slice(corte)}`;
}
export function mascaraData(v) {
  const d = so(v).slice(0, 8);
  if (d.length <= 2) return d;
  if (d.length <= 4) return `${d.slice(0, 2)}/${d.slice(2)}`;
  return `${d.slice(0, 2)}/${d.slice(2, 4)}/${d.slice(4)}`;
}
export function mascaraHora(v) {
  const d = so(v).slice(0, 4);
  if (d.length <= 2) return d;
  return `${d.slice(0, 2)}h${d.slice(2)}`;
}
function aplicarMascara(el, f) {
  el.addEventListener('input', (e) => {
    if (e.inputType && e.inputType.startsWith('delete')) return; // deixa apagar livremente
    const novo = f(el.value);
    if (novo !== el.value) { el.value = novo; el.setSelectionRange(novo.length, novo.length); }
  }, true); // antes de regerar a certidão
}
aplicarMascara($('telefone'), mascaraTelefone);
for (const id of ['data', 'encData', 'identidadeData', 'audData', 'confData']) aplicarMascara($(id), mascaraData);
for (const id of ['hora', 'encHora', 'identidadeHora', 'audHora', 'confHora']) aplicarMascara($(id), mascaraHora);

// ---------- Visor do print ----------
let desenhando = 0;
async function desenharVisor() {
  const tem = estado.fontes.length > 0;
  const aberto = tem && estado.visorAberto;
  $('visor').hidden = !aberto;
  $('visorMostrar').hidden = !tem || estado.visorAberto;
  $('principal').classList.toggle('lado-a-lado', aberto);
  document.body.classList.toggle('com-print', aberto);
  if (!aberto) return;
  if (estado.visivel >= estado.fontes.length) estado.visivel = 0;
  const abas = $('visorAbas');
  abas.innerHTML = '';
  estado.fontes.forEach((fo, i) => {
    const b = document.createElement('button');
    b.textContent = fo.arquivo;
    b.title = fo.arquivo;
    if (i === estado.visivel) b.className = 'ativa';
    b.onclick = () => { estado.visivel = i; desenharVisor(); };
    abas.appendChild(b);
  });
  $('zoomValor').textContent = `${Math.round(estado.zoom * 100)}%`;
  const fo = estado.fontes[estado.visivel];
  const destino = $('visorConteudo');
  // guarda o ponto central visível para manter o foco depois do zoom
  const cx = destino.scrollWidth ? (destino.scrollLeft + destino.clientWidth / 2) / destino.scrollWidth : 0.5;
  const cy = destino.scrollHeight ? (destino.scrollTop + destino.clientHeight / 2) / destino.scrollHeight : 0;
  const minha = ++desenhando;
  if (fo.lida) {
    desenharConversaLida(fo, destino);
  } else if (fo.file) {
    try { await desenharPrint(fo.file, destino, estado.zoom); } catch (e) { destino.textContent = 'Não foi possível mostrar o print: ' + e.message; }
    if (minha !== desenhando) return;
  } else {
    const pre = document.createElement('pre');
    pre.textContent = fo.texto || '';
    pre.style.fontSize = `${13 * estado.zoom}px`;
    destino.replaceChildren(pre);
  }
  // recentra: horizontal no meio (ou onde estava), vertical no mesmo ponto
  destino.scrollLeft = Math.max(0, cx * destino.scrollWidth - destino.clientWidth / 2);
  if (cy) destino.scrollTop = Math.max(0, cy * destino.scrollHeight - destino.clientHeight / 2);
}
$('zoomMais').onclick = () => { estado.zoom = Math.min(3, +(estado.zoom + 0.25).toFixed(2)); desenharVisor(); };
$('zoomMenos').onclick = () => { estado.zoom = Math.max(0.5, +(estado.zoom - 0.25).toFixed(2)); desenharVisor(); };
$('visorFechar').onclick = () => { estado.visorAberto = false; desenharVisor(); };
$('visorMostrar').onclick = () => { estado.visorAberto = true; desenharVisor(); };
let tempoRedim;
window.addEventListener('resize', () => { clearTimeout(tempoRedim); tempoRedim = setTimeout(desenharVisor, 250); });

function aposAnalise() {
  desenharVisor();
  desenharFontes();
  const tem = estado.fontes.length > 0;
  $('secDados').hidden = !tem;
  $('secCertidao').hidden = !tem;
  if (!tem) return;
  const usadas = escolherFontes();
  desenharFontes();
  preencher(usadas[0], usadas);
  if (estado.fontes.length > 1 && usadas.length === 1) {
    const p = document.createElement('p');
    p.textContent = 'Há mais de um contato: a certidão considera só aquele em que houve resposta. Os demais ficam de fora.';
    $('avisos').prepend(p);
  }
  if (usadas.length > 1) {
    const p = document.createElement('p');
    p.textContent = `Todos os ${usadas.length} contatos foram frustrados: a certidão reúne todos num só texto, cada um com a sua data.`;
    $('avisos').prepend(p);
  }
  gerar();
}

for (const k of CAMPOS) {
  $(k).addEventListener('input', gerar);
  $(k).addEventListener('change', gerar);
}
$('situacao').addEventListener('change', () => {
  if (estado.contatos.length === 1 && ehFrustrada($('situacao').value)) { estado.contatos[0].situacao = $('situacao').value; desenharContatos(); }
  if (estado.contatos.length === 0 || (estado.contatos.length === 1 && !ehFrustrada($('situacao').value))) {
    estado.contatos = ehFrustrada($('situacao').value) ? [{ canal: 'whatsapp', situacao: $('situacao').value, telefone: $('telefone').value, email: $('email').value, data: $('data').value, hora: $('hora').value, falhaTipo: $('falhaTipo').value }] : estado.contatos;
    desenharContatos();
  }
  gerar();
});

// ---------- Conversa lida direto da aba (botão "Ler conversa") ----------
function desenharConversaLida(fo, destino) {
  const box = document.createElement('div');
  box.className = 'conversa-lida';
  box.style.fontSize = `${14 * estado.zoom}px`;
  const cab = document.createElement('p');
  cab.className = 'conversa-cab';
  cab.textContent = `Lida de ${fo.lida.origem} em ${new Date(fo.lida.data).toLocaleString('pt-BR')}`;
  box.appendChild(cab);
  for (const m of fo.msgs || []) {
    const b = document.createElement('div');
    b.className = 'bolha ' + (m.lado === 'parte' ? 'parte' : 'servidor');
    const t = document.createElement('div');
    t.textContent = m.texto;
    const h = document.createElement('small');
    h.textContent = m.tempo ? `${N.fmtData(m.tempo)} ${N.fmtHora(m.tempo)}` : '';
    b.append(t, h);
    box.appendChild(b);
  }
  destino.replaceChildren(box);
}

function receberConversa(d) {
  const quando = new Date(d.data);
  const ano = quando.getFullYear();
  const dataCaptura = { dia: quando.getDate(), mes: quando.getMonth() + 1, ano };
  let fonte;
  if (N.pareceEmail(d.textoCaixa || '')) {
    const f = N.analisarEmail(d.textoCaixa);
    fonte = { tipo: 'email', f, msgs: [], meta: {} };
  } else {
    let msgs;
    if (Array.isArray(d.mensagens) && d.mensagens.length) {
      // WhatsApp Web: data, hora, autor e lado exatos de cada mensagem
      let ultimo = null;
      msgs = d.mensagens.map((m) => {
        let tempo = m.tempo || null;
        if (tempo && !tempo.soHora) ultimo = tempo;
        else if (tempo && tempo.soHora) tempo = ultimo ? { ...ultimo, hora: tempo.hora, min: tempo.min } : { dia: 0, mes: 0, ano, hora: tempo.hora, min: tempo.min };
        return { lado: m.lado, texto: m.texto, tempo };
      });
      msgs.titulo = d.nome || '';
    } else {
      const telas = [{ largura: d.largura, linhas: d.linhas || [], modo: 'livre' }];
      msgs = N.telasParaMensagens(telas, ano, { dataCaptura });
    }
    const telefone = N.formatarTelefone((d.telefones || [])[0] || '');
    const f = N.analisarConversa(msgs, { telefone });
    f.nomes = N.escolherNome({ titulo: d.nome || msgs.titulo, saudacao: f.nomeSaudacao });
    f.nome = f.nomes.join('\n');
    f.pj = f.pj || f.nomes.some((n) => N.ehPessoaJuridica(n));
    N.ajustarPessoaJuridica(f);
    if (d.avisoTelefone) { f.avisos = f.avisos.filter((a) => !/telefone não aparece/.test(a)); f.avisos.unshift(d.avisoTelefone); }
    fonte = { tipo: 'conversa', f, msgs, meta: {} };
  }
  if (d.print && d.print.telas && d.print.telas.length) {
    const url = (x) => (x instanceof Blob ? URL.createObjectURL(x) : x);
    const conversa = { cab: d.print.cab || {}, telas: d.print.telas.map(url) };
    const fotos = (d.print.fotos || []).map((f) => ({ ...f, src: url(f.src), auto: true }));
    if (estado.adicionando && estado.print) {
      // "Adicionar outra conversa": outro número da mesma parte entra no mesmo PDF
      estado.print.conversas.push(conversa);
      estado.print.fotos.push(...fotos);
      estado.print.pdf = null;
    } else {
      estado.print = { conversas: [conversa], fotos, anexos: [] };
    }
    mostrarPrint();
    setTimeout(prepararPdf, 300);
  }
  if (!/^(chrome|moz)-extension:/.test(location.protocol) && !(d.botao >= 12) && fonte.f && fonte.f.avisos) {
    fonte.f.avisos.unshift('O botão "Ler conversa" da sua barra de favoritos é de uma versão antiga (sem "Gerar PDF do print"). Apague-o e arraste de novo o botão dourado deste site para a barra.');
  }
  fonte.arquivo = `Conversa lida – ${d.origem}`;
  fonte.lida = d;
  fonte.ativa = true;
  if (estado.adicionando && estado.fontes.length) {
    // "Adicionar outra conversa": entra na mesma certidão
    estado.fontes.push(fonte);
    estado.visivel = estado.fontes.length - 1;
  } else {
    estado.fontes = [fonte];
    estado.visivel = 0;
    estado.atoConfirmado = false;
  }
  estado.adicionando = false;
  aposAnalise();
  progresso('');
}

window.addEventListener('message', (e) => {
  const d = e.data;
  if (d && d.tipo === 'ciri-ola' && e.source) { try { e.source.postMessage({ tipo: 'ciri-pronto' }, e.origin); } catch { /* aba fechada */ } return; }
  if (!d || d.tipo !== 'ciri-conversa' || !e.source) return;
  // Só aceita de abas (a da conversa), nunca de páginas embutidas em outras páginas
  try { if (e.source.top !== e.source) return; } catch { return; }
  try { e.source.postMessage({ tipo: 'ciri-recebido', id: d.id }, e.origin); } catch { /* aba fechada */ }
  if (estado.recebidos.has(d.id)) return;
  estado.recebidos.add(d.id);
  receberConversa(d);
  const faixa = $('faixaCiri'); if (faixa) faixa.remove();
});

// Botão para a barra de favoritos (só no site; a extensão não precisa)
(async () => {
  const el = $('botaoLeitor');
  if (!el || /^(chrome|moz)-extension:/.test(location.protocol)) { const s = $('secLeitor'); if (s) s.hidden = true; return; }
  try {
    const cod = await (await fetch('leitor.min.js?v=0.11.6', { cache: 'no-store' })).text();
    const site = location.origin + location.pathname.replace(/index\.html$/, '');
    el.href = 'javascript:' + encodeURIComponent(cod.replace('__SITE__', site).trim());
  } catch { const s = $('secLeitor'); if (s) s.hidden = true; }
})();
el_click_guard();
function el_click_guard() {
  const el = $('botaoLeitor');
  if (el) el.addEventListener('click', (e) => { e.preventDefault(); alert('Arraste este botão para a barra de favoritos. Depois, clique nele com a conversa aberta.'); });
}

if (location.hash === '#leitor') progresso('Recebendo a conversa lida…');
// Firefox: a conversa vem num arquivo .ciri baixado agora; aceita soltar em qualquer lugar da página
if (location.hash === '#leitor-arquivo') {
  const faixa = document.createElement('div');
  faixa.id = 'faixaCiri';
  faixa.className = 'faixa-ciri';
  faixa.innerHTML = '<b>Arraste aqui o arquivo .ciri que acabou de ser baixado</b><br>No Firefox, abra o painel de downloads (a seta no alto, à direita) e arraste o arquivo para esta página.';
  const zona = $('zona');
  zona.parentNode.insertBefore(faixa, zona);
  const temArquivos = (e) => [...(e.dataTransfer && e.dataTransfer.types || [])].includes('Files');
  document.addEventListener('dragover', (e) => { if (temArquivos(e)) { e.preventDefault(); faixa.classList.add('sobre'); } });
  document.addEventListener('dragleave', () => faixa.classList.remove('sobre'));
  document.addEventListener('drop', (e) => {
    if (!temArquivos(e) || e.defaultPrevented) return;
    e.preventDefault(); faixa.classList.remove('sobre');
    receber([...e.dataTransfer.files]);
  });
}
// Avisa a aba da conversa que o gerador está aberto (ajuda quando a aba do gerador já existia)
if (/^#leitor/.test(location.hash) && window.opener) {
  let n = 0;
  const t = setInterval(() => { try { window.opener.postMessage({ tipo: 'ciri-pronto' }, '*'); } catch { /* fechada */ } if (++n > 40) clearInterval(t); }, 250);
}

// ---------- PDF do print (WhatsApp Web) ----------
function mostrarPrint() {
  const p = estado.print;
  $('secPrint').hidden = !p;
  if (!p) return;
  const item = (texto, aoRemover, extra) => {
    const li = document.createElement('li');
    const sp = document.createElement('span'); sp.textContent = texto;
    li.append(sp);
    if (extra) li.append(extra);
    const x = document.createElement('button'); x.className = 'sec'; x.textContent = 'tirar'; x.onclick = aoRemover;
    li.append(x);
    return li;
  };
  const lista = $('printConversas');
  lista.replaceChildren(...p.conversas.map((cv, i) => {
    const c = cv.cab;
    return item(`Conversa ${i + 1}: ${cv.telas.length} tela(s)${c.telefone ? ' · ' + c.telefone : ''}${c.nomeWhats ? ' · ' + c.nomeWhats : ''}${c.painel === false ? ' · painel do contato fechado' : ''}`,
      () => { p.conversas.splice(i, 1); p.pdf = null; if (!p.conversas.length && !p.anexos.length) estado.print = null; mostrarPrint(); });
  }));
  $('printAnexos').replaceChildren(...p.anexos.map((a, i) => {
    const sel = document.createElement('select');
    sel.innerHTML = '<option value="inicio">no início</option><option value="fim">no fim</option>';
    sel.value = a.posicao;
    sel.onchange = () => { a.posicao = sel.value; p.pdf = null; prepararPdf(); };
    return item(`Outro sistema: ${a.nome}${a.n ? ` (${a.n} pág.)` : ''}`, () => { p.anexos.splice(i, 1); p.pdf = null; mostrarPrint(); }, sel);
  }));
  const box = $('printFotos');
  box.replaceChildren(...p.fotos.map((f, i) => {
    const d = document.createElement('figure');
    const im = document.createElement('img'); im.src = f.src; im.alt = 'foto ' + (i + 1);
    const cap = document.createElement('figcaption'); cap.textContent = (f.auto ? 'da conversa' : 'arrastada') + (f.legenda ? ' · ' + f.legenda : '');
    const x = document.createElement('button'); x.textContent = '×'; x.title = 'Tirar esta foto do PDF';
    x.onclick = () => { p.fotos.splice(i, 1); p.pdf = null; mostrarPrint(); };
    d.append(im, cap, x);
    return d;
  }));
  $('printSemFotos').hidden = p.fotos.length > 0;
  setTimeout(atualizarNomePdf, 0);
}
async function receberOutroSistema(arquivos) {
  const pdfs = arquivos.filter((a) => /pdf$/i.test(a.type) || /\.pdf$/i.test(a.name));
  if (!pdfs.length) return;
  if (!estado.print) estado.print = { conversas: [], fotos: [], anexos: [] };
  $('printEstado').textContent = 'Lendo o PDF de outro sistema…';
  try {
    for (const a of pdfs) {
      const bytes = new Uint8Array(await a.arrayBuffer());
      let n = 0;
      try { n = await J.contarPaginas(a); } catch { n = 0; }
      estado.print.anexos.push({ nome: a.name, arquivo: a, bytes, n, posicao: $('printPosicao').value });
    }
    estado.print.pdf = null;
  } catch (e) { alert('Não foi possível ler o PDF: ' + (e.message || e)); }
  $('printEstado').textContent = '';
  mostrarPrint();
  prepararPdf();
}
$('printOutro').addEventListener('change', (e) => { receberOutroSistema([...e.target.files]); e.target.value = ''; });
async function receberFotosPrint(arquivos) {
  if (!estado.print || !arquivos.length) return;
  $('printEstado').textContent = 'Lendo os arquivos…';
  try { estado.print.fotos.push(...await arquivosParaFotos(arquivos, pdfjsLib)); estado.print.pdf = null; prepararPdf(); }
  catch (e) { alert('Não foi possível ler um dos arquivos: ' + (e.message || e)); }
  $('printEstado').textContent = '';
  mostrarPrint();
}
{
  const z = $('printZona');
  z.addEventListener('dragover', (e) => { e.preventDefault(); e.stopPropagation(); z.classList.add('sobre'); });
  z.addEventListener('dragleave', () => z.classList.remove('sobre'));
  z.addEventListener('drop', (e) => { e.preventDefault(); e.stopPropagation(); z.classList.remove('sobre'); receberFotosPrint([...e.dataTransfer.files]); });
  $('printArquivos').addEventListener('change', (e) => { receberFotosPrint([...e.target.files]); e.target.value = ''; });
}
// O PDF é montado logo que a captura chega (e de novo se as fotos mudarem)
async function prepararPdf() {
  const p = estado.print;
  if (!p) return null;
  const destinatario = ((($('nomes') && $('nomes').value) || '').split('\n')[0] || '').trim();
  if (p.pdf && p.pdf.dest === destinatario) return p.pdf;
  if (p.montando) return p.montando;
  const btns = [$('printVer'), $('printBaixar')];
  btns.forEach((b) => { b.disabled = true; });
  p.montando = (async () => {
    try {
      const avisoPdf = (t) => { $('printEstado').textContent = t; };
      let blob = null;
      const soma = (pos) => p.anexos.filter((x) => (x.posicao === 'inicio') === (pos === 'inicio')).reduce((n, x) => n + (x.n || 0), 0);
      if (p.conversas.length || p.fotos.length) blob = await montarPdfPrint({ conversas: p.conversas, fotos: p.fotos, anexos: [], destinatario, paginasAntes: soma('inicio'), paginasDepois: soma('fim') }, avisoPdf);
      if (p.anexos.length) {
        // PDFs de outros sistemas: páginas originais (texto continua selecionável)
        try { blob = await J.juntarComAnexos(blob, p.anexos); }
        catch (e) { // PDF protegido ou com defeito: entra como imagem
          for (const a of p.anexos) if (!a.paginas) a.paginas = await pdfParaPaginas(a.arquivo, pdfjsLib);
          blob = await montarPdfPrint({ conversas: p.conversas, fotos: p.fotos, anexos: p.anexos, destinatario }, avisoPdf);
        }
      }
      if (estado.print !== p) return null;
      if (p.pdf) { const velho = p.pdf.url; setTimeout(() => URL.revokeObjectURL(velho), 120000); }
      p.pdf = { blob, url: URL.createObjectURL(blob), dest: destinatario };
      const tam = blob.size >= 1048576 ? (blob.size / 1048576).toFixed(1).replace('.', ',') + ' MB' : Math.max(1, Math.round(blob.size / 1024)) + ' KB';
      $('printEstado').textContent = blob.size > LIMITE_PROJUDI
        ? `PDF pronto, mas com ${tam}: passa do limite do Projudi (2 MB). Tire algumas fotos ou o PDF de outro sistema.`
        : `PDF pronto (${tam}).`;
      return p.pdf;
    } catch (e) {
      $('printEstado').textContent = 'Erro ao montar o PDF: ' + (e.message || e);
      return null;
    } finally { p.montando = null; btns.forEach((b) => { b.disabled = false; }); }
  })();
  return p.montando;
}
// Nome do arquivo: "Abordador - 5059047-77 - Nome da Parte - Efetivada - 16.11.2026" (só iniciais maiúsculas)
function nomeSugerido(p) {
  const msgs = (estado.fontes.find((f) => f.ativa) || estado.fontes[0] || {}).msgs || [];
  let abordador = '';
  for (const m of msgs) {
    if (m.lado !== 'servidor') continue;
    const r = (m.texto || '').match(/meu nome [eé]\s+([A-Za-zÀ-ÿ]+)/i);
    if (r) { abordador = r[1]; break; }
  }
  try { if (abordador) localStorage.setItem('ciri-abordador', abordador); else abordador = localStorage.getItem('ciri-abordador') || ''; } catch { /* sem armazenamento */ }
  const cab = (p.conversas[0] && p.conversas[0].cab) || {};
  const processo = p.conversas.map((c) => c.cab.processo).find(Boolean) || '';
  const proc = processo.match(/^(\d{7}-\d{2})/);
  const nomeParte = (($('nomes') && $('nomes').value) || cab.nomeWhats || cab.nome || '').split('\n')[0].replace(/^~\s*/, '').trim();
  const sit = ($('situacao') && $('situacao').value) || '';
  const status = ehFrustrada(sit) ? 'Frustrada' : /EXPEDIDA|SEM_MANIF/.test(sit) ? 'Expedida' : sit ? 'Efetivada' : '';
  const data = (($('data') && $('data').value) || '').replace(/\//g, '.');
  return [abordador && N.nomeProprio(abordador), proc && proc[1], nomeParte && N.nomeProprio(nomeParte), status, data]
    .filter(Boolean).join(' - ').replace(/[\\/:*?"<>|]+/g, ' ');
}
function nomePdf(p) {
  const campo = $('printNome');
  const nome = (campo.value.trim() || nomeSugerido(p)).replace(/\.pdf$/i, '').replace(/[\\/:*?"<>|]+/g, ' ');
  return nome + '.pdf';
}
function atualizarNomePdf() {
  if (!estado.print || estado.print.nomeEditado) return;
  $('printNome').value = nomeSugerido(estado.print);
}
$('printNome').addEventListener('input', () => { if (estado.print) estado.print.nomeEditado = true; });
$('secDados').addEventListener('input', () => setTimeout(atualizarNomePdf, 0));
$('secDados').addEventListener('change', () => setTimeout(atualizarNomePdf, 0));
document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('#secCertidao, #secDados')) setTimeout(atualizarNomePdf, 0); });
$('printLimpar').onclick = () => {
  if (estado.print && estado.print.pdf) URL.revokeObjectURL(estado.print.pdf.url);
  estado.print = null; mostrarPrint();
};
$('printVer').onclick = async () => {
  const p = estado.print;
  if (!p) return;
  if (p.pdf) { window.open(p.pdf.url, '_blank'); return; }
  const aba = window.open('', '_blank'); // abre já (no clique), para o navegador não bloquear
  if (aba) aba.document.write('<p style="font:16px Segoe UI,Arial;padding:20px">Montando o PDF do print…</p>');
  const r = await prepararPdf();
  if (r && aba) aba.location.href = r.url; else if (aba) aba.close();
};
$('printBaixar').onclick = async () => {
  const p = estado.print;
  if (!p) return;
  const r = await prepararPdf();
  if (!r) return;
  const a = document.createElement('a');
  a.href = r.url;
  a.download = nomePdf(p);
  document.body.appendChild(a); a.click(); a.remove();
  $('printEstado').textContent = 'PDF baixado: ' + a.download;
};

// ---------- Juntar ou dividir PDFs e prints ----------
const ferramenta = { itens: [], resultado: null };
const kb = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1).replace('.', ',') + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
function nomeBase() { return ($('juntarNome').value.trim() || 'documentos juntados').replace(/\.pdf$/i, '').replace(/[\\/:*?"<>|]+/g, ' '); }
function baixar(bytes, nome) {
  const url = URL.createObjectURL(bytes instanceof Blob ? bytes : new Blob([bytes], { type: 'application/pdf' }));
  const a = document.createElement('a'); a.href = url; a.download = nome;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 120000);
}
function mostrarFerramenta() {
  const ul = $('juntarLista');
  ul.replaceChildren(...ferramenta.itens.map((it, i) => {
    const li = document.createElement('li');
    const sp = document.createElement('span');
    sp.textContent = `${i + 1}. ${it.arq.name} · ${it.n ? it.n + ' pág. · ' : ''}${kb(it.arq.size)}`;
    const b = (t, tt, f, dis) => { const x = document.createElement('button'); x.className = 'sec'; x.textContent = t; x.title = tt; x.disabled = !!dis; x.onclick = () => { f(); ferramenta.resultado = null; mostrarFerramenta(); }; return x; };
    li.append(sp,
      b('↑', 'Subir', () => { [ferramenta.itens[i - 1], ferramenta.itens[i]] = [ferramenta.itens[i], ferramenta.itens[i - 1]]; }, i === 0),
      b('↓', 'Descer', () => { [ferramenta.itens[i + 1], ferramenta.itens[i]] = [ferramenta.itens[i], ferramenta.itens[i + 1]]; }, i === ferramenta.itens.length - 1),
      b('tirar', 'Tirar da lista', () => { ferramenta.itens.splice(i, 1); }));
    return li;
  }));
  const tem = ferramenta.itens.length > 0;
  ['juntarBotao', 'dividirBotao', 'dividir2mb', 'juntarLimpar', 'imagemBotao'].forEach((id) => { $(id).disabled = !tem; });
  $('juntarVazio').hidden = tem;
}
async function receberParaJuntar(arquivos) {
  const ok = arquivos.filter((a) => J.ehPdf(a) || J.ehImagem(a));
  for (const arq of ok) {
    let n = 1;
    try { n = await J.contarPaginas(arq); } catch { n = 0; }
    ferramenta.itens.push({ arq, n });
  }
  if (!$('juntarNome').value && ok[0]) $('juntarNome').value = ok[0].name.replace(/\.[^.]+$/, '');
  ferramenta.resultado = null;
  $('juntarEstado').textContent = ok.length < arquivos.length ? 'Alguns arquivos foram ignorados (só PDF e imagens).' : '';
  $('imagemBotao').onclick = () => executar('imagemBotao', async () => {
    const bytes = await documentoAtual();
    const formato = $('imagemFormato').value;
    const t = (x) => { $('juntarEstado').textContent = x; };
    if (formato === 'pdf') {
      const out = await J.pdfDeImagens(bytes, pdfjsLib, t);
      const p = { nome: nomeBase() + ' (imagem).pdf', bytes: out };
      listarResultados([p]); baixar(out, p.nome);
      t(`PDF convertido em imagem (${kb(out.length)}): o texto não é mais selecionável nem editável.`);
      return;
    }
    const imgs = await J.paginasParaImagens(bytes, pdfjsLib, formato, t);
    const ext = formato === 'png' ? 'png' : 'jpg';
    const arquivos = imgs.map((blob, i) => ({ nome: imgs.length > 1 ? `${nomeBase()} - página ${String(i + 1).padStart(String(imgs.length).length, '0')}.${ext}` : `${nomeBase()}.${ext}`, blob }));
    if (arquivos.length === 1) { listarResultados([{ nome: arquivos[0].nome, bytes: arquivos[0].blob }]); baixar(arquivos[0].blob, arquivos[0].nome); t('Imagem pronta.'); return; }
    const zip = await J.zipar(arquivos);
    const nz = nomeBase() + ` (${arquivos.length} imagens).zip`;
    listarResultados([{ nome: nz, bytes: zip }, ...arquivos.map((a) => ({ nome: a.nome, bytes: a.blob }))]);
    baixar(zip, nz);
    t(`${arquivos.length} imagens prontas: baixado um .zip com todas (ou clique em cada uma na lista).`);
  });
  mostrarFerramenta();
}
// documento atual: os itens juntados, na ordem da lista
async function documentoAtual() {
  if (ferramenta.resultado) return ferramenta.resultado;
  const t = (x) => { $('juntarEstado').textContent = x; };
  ferramenta.resultado = await J.juntar(ferramenta.itens.map((i) => i.arq), t);
  return ferramenta.resultado;
}
async function executar(botao, tarefa) {
  const b = $(botao); b.disabled = true;
  $('juntarResultados').replaceChildren();
  try { await tarefa(); } catch (e) { $('juntarEstado').textContent = 'Erro: ' + (e.message || e); }
  b.disabled = false;
}
function listarResultados(partes) {
  $('juntarResultados').replaceChildren(...partes.map((p) => {
    const li = document.createElement('li');
    const a = document.createElement('a');
    a.href = '#'; a.textContent = p.nome;
    a.onclick = (e) => { e.preventDefault(); baixar(p.bytes, p.nome); };
    const sp = document.createElement('span');
    const tam = p.bytes.size != null ? p.bytes.size : p.bytes.length;
    const ehPdfR = /\.pdf$/i.test(p.nome);
    sp.textContent = ` · ${kb(tam)}${ehPdfR && tam > LIMITE_PROJUDI ? ' — passa de 2 MB' : ''}`;
    if (ehPdfR && tam > LIMITE_PROJUDI) sp.className = 'alerta';
    li.append(a, sp);
    return li;
  }));
}
{
  const z = $('juntarZona');
  z.addEventListener('dragover', (e) => { e.preventDefault(); e.stopPropagation(); z.classList.add('sobre'); });
  z.addEventListener('dragleave', () => z.classList.remove('sobre'));
  z.addEventListener('drop', (e) => { e.preventDefault(); e.stopPropagation(); z.classList.remove('sobre'); receberParaJuntar([...e.dataTransfer.files]); });
  $('juntarArquivos').addEventListener('change', (e) => { receberParaJuntar([...e.target.files]); e.target.value = ''; });
  $('juntarLimpar').onclick = () => { ferramenta.itens = []; ferramenta.resultado = null; $('juntarResultados').replaceChildren(); $('juntarEstado').textContent = ''; $('juntarNome').value = ''; mostrarFerramenta(); };
  $('juntarBotao').onclick = () => executar('juntarBotao', async () => {
    let bytes = await documentoAtual();
    const nome = nomeBase() + '.pdf';
    const partes = [{ nome, bytes }];
    if (bytes.length > LIMITE_PROJUDI) {
      $('juntarEstado').textContent = `Ficou com ${kb(bytes.length)}. Gerando também uma versão reduzida…`;
      const red = await J.reduzir(bytes, pdfjsLib, LIMITE_PROJUDI * 0.97, (t) => { $('juntarEstado').textContent = t; });
      partes.push({ nome: nomeBase() + ' (reduzido).pdf', bytes: red });
    }
    listarResultados(partes);
    baixar(partes[partes.length - 1].bytes, partes[partes.length - 1].nome);
    $('juntarEstado').textContent = partes.length > 1 ? 'Baixada a versão reduzida (as páginas viram imagem). A original também está na lista.' : `PDF juntado (${kb(bytes.length)}).`;
  });
  $('dividirBotao').onclick = () => executar('dividirBotao', async () => {
    const bytes = await documentoAtual();
    const total = (await (await J.pdfLib()).PDFDocument.load(bytes)).getPageCount();
    const intervalos = J.lerIntervalos($('dividirPaginas').value, total);
    if (!intervalos.length) { $('juntarEstado').textContent = `Escreva as páginas de cada parte, por exemplo: 1-2; 3-${total}`; return; }
    const partes = (await J.dividir(bytes, intervalos)).map((p) => ({ nome: `${nomeBase()} - páginas ${p.ini === p.fim ? p.ini : p.ini + '-' + p.fim}.pdf`, bytes: p.bytes }));
    listarResultados(partes);
    $('juntarEstado').textContent = `${partes.length} parte(s) prontas: clique em cada uma para baixar.`;
  });
  $('dividir2mb').onclick = () => executar('dividir2mb', async () => {
    const bytes = await documentoAtual();
    const partes = (await J.dividirPorTamanho(bytes, LIMITE_PROJUDI * 0.97, (t) => { $('juntarEstado').textContent = t; }))
      .map((p, i, l) => ({ nome: `${nomeBase()} - parte ${i + 1} de ${l.length}.pdf`, bytes: p.bytes }));
    listarResultados(partes);
    $('juntarEstado').textContent = `${partes.length} parte(s) de até 2 MB: clique em cada uma para baixar.`;
  });
  mostrarFerramenta();
}
// Extensão: a conversa lida chega pelo serviço da extensão
if (/^(chrome|moz)-extension:/.test(location.protocol) && location.hash === '#leitor') {
  const api = typeof browser !== 'undefined' ? browser : chrome;
  api.runtime.sendMessage({ tipo: 'ciri-pegar' }).then((d) => {
    if (!d) { progresso(''); return; }
    if (d.id) estado.recebidos.add(d.id);
    receberConversa(d);
  }, () => progresso(''));
}


// ---------- Aviso de nova versão ----------
// O site lê versao.json direto do GitHub (sem cache). Se houver versão mais nova que a carregada,
// mostra uma faixa no topo; "Atualizar agora" recarrega a página com os arquivos novos.
export const VERSAO = '0.11.6';
const maisNova = (a, b) => {
  const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); }
  return false;
};
let adiada = '';
async function verificarVersao() {
  if (/^(chrome|moz)-extension:/.test(location.protocol)) return; // a extensão é atualizada à mão
  try {
    const r = await fetch(`versao.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!r.ok) return;
    const v = await r.json();
    if (!v.versao || !maisNova(v.versao, VERSAO) || adiada === v.versao) return;
    $('nvNumero').textContent = v.versao;
    $('nvNovidades').textContent = (v.novidades || []).length ? '· ' + v.novidades.join('; ') : '';
    $('novaVersao').hidden = false;
  } catch { /* sem internet: segue com a versão carregada */ }
}
$('nvAtualizar').onclick = () => {
  // endereço novo obriga o navegador a buscar a página (e os arquivos) atualizados
  location.replace(`${location.pathname}?atualizado=${Date.now()}${location.hash}`);
};
$('nvDepois').onclick = () => { adiada = $('nvNumero').textContent; $('novaVersao').hidden = true; };
if (/[?&]atualizado=/.test(location.search)) history.replaceState(null, '', location.pathname + location.hash);
verificarVersao();
setInterval(verificarVersao, 30 * 60 * 1000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) verificarVersao(); });
