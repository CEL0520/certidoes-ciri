// PDF do print da conversa (WhatsApp Web): cabeçalho da CIRI, telefone grifado em amarelo,
// as telas capturadas em molduras amarelas e as fotos enviadas pela parte nos espaços livres
// (ou no fim). Tudo montado aqui no navegador, sem bibliotecas e sem internet.

const A4 = { w: 595.28, h: 841.89 };
const M = 34;                    // margem
const AMARELO = [1, 0.9, 0];     // moldura e grifo (o leitor do site reconhece este amarelo)

// ---------- texto em WinAnsi (fontes padrão Helvetica) ----------
const ESPECIAIS = { '–': 0x96, '—': 0x97, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '…': 0x85, '•': 0x95, '€': 0x80 };
function hexWinAnsi(t) {
  let h = '';
  for (const ch of String(t)) {
    const c = ch.codePointAt(0);
    const b = c < 256 ? c : ESPECIAIS[ch] || 0x3f;
    h += b.toString(16).padStart(2, '0');
  }
  return '<' + h + '>';
}
const medidor = document.createElement('canvas').getContext('2d');
function larguraTexto(t, tam, negrito) {
  medidor.font = `${negrito ? 'bold ' : ''}100px Arial, Helvetica, sans-serif`; // métricas da Arial = Helvetica
  return (medidor.measureText(t).width / 100) * tam;
}

// ---------- imagens ----------
async function carregarImagem(src) {
  const img = new Image();
  img.src = src;
  await img.decode();
  return img;
}
// Normaliza qualquer imagem para JPEG (o PDF guarda o JPEG como está)
async function paraJpeg(src, maxLado = 1800, qualidade = 0.88) {
  // JPEG já no tamanho certo (telas capturadas): usa os bytes como estão, sem recomprimir
  if (/^blob:/.test(src) && qualidade >= 0.85) {
    const bl = await (await fetch(src)).blob();
    if (bl.type === 'image/jpeg') {
      const bm = await createImageBitmap(bl);
      const ok = Math.max(bm.width, bm.height) <= maxLado;
      const dims = { w: bm.width, h: bm.height };
      bm.close();
      if (ok) return { ...dims, bytes: new Uint8Array(await bl.arrayBuffer()) };
    }
  }
  const img = await carregarImagem(src);
  const k = Math.min(1, maxLado / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(img.naturalWidth * k));
  c.height = Math.max(1, Math.round(img.naturalHeight * k));
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.drawImage(img, 0, 0, c.width, c.height);
  const url = c.toDataURL('image/jpeg', qualidade);
  const bin = atob(url.split(',')[1]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { w: c.width, h: c.height, bytes };
}

// ---------- escritor de PDF mínimo ----------
function escreverPdf(paginas) {
  const enc = new TextEncoder();
  const partes = [];
  let tamanho = 0;
  const offsets = [];
  const add = (x) => { const b = typeof x === 'string' ? enc.encode(x) : x; partes.push(b); tamanho += b.length; };
  let n = 0;
  const novoId = () => ++n;
  const objetos = []; // [id, conteudo (string | {dict, stream})]
  const idCatalogo = novoId(), idPaginas = novoId(), idF1 = novoId(), idF2 = novoId();
  const idsPagina = [];
  for (const pg of paginas) {
    const xobj = [];
    for (const im of pg.imagens) {
      im.id = novoId();
      objetos.push([im.id, { dict: `<< /Type /XObject /Subtype /Image /Width ${im.w} /Height ${im.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.bytes.length} >>`, stream: im.bytes }]);
      xobj.push(`/${im.nome} ${im.id} 0 R`);
    }
    const conteudo = enc.encode(pg.ops.join('\n'));
    const idC = novoId();
    objetos.push([idC, { dict: `<< /Length ${conteudo.length} >>`, stream: conteudo }]);
    const idP = novoId();
    idsPagina.push(idP);
    objetos.push([idP, `<< /Type /Page /Parent ${idPaginas} 0 R /MediaBox [0 0 ${pg.w || A4.w} ${pg.h || A4.h}] /Resources << /Font << /F1 ${idF1} 0 R /F2 ${idF2} 0 R >> /XObject << ${xobj.join(' ')} >> >> /Contents ${idC} 0 R >>`]);
  }
  objetos.unshift(
    [idCatalogo, `<< /Type /Catalog /Pages ${idPaginas} 0 R >>`],
    [idPaginas, `<< /Type /Pages /Kids [${idsPagina.map((i) => i + ' 0 R').join(' ')}] /Count ${idsPagina.length} >>`],
    [idF1, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'],
    [idF2, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'],
  );
  add('%PDF-1.4\n');
  add(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  objetos.sort((a, b) => a[0] - b[0]);
  for (const [id, c] of objetos) {
    offsets[id] = tamanho;
    if (typeof c === 'string') add(`${id} 0 obj\n${c}\nendobj\n`);
    else { add(`${id} 0 obj\n${c.dict}\nstream\n`); add(c.stream); add('\nendstream\nendobj\n'); }
  }
  const xref = tamanho;
  let tab = `xref\n0 ${n + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= n; i++) tab += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  add(tab + `trailer\n<< /Size ${n + 1} /Root ${idCatalogo} 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(partes, { type: 'application/pdf' });
}

// ---------- montagem das páginas ----------
const dois = (x) => String(x).padStart(2, '0');
function dataHora(iso) {
  const d = new Date(iso || Date.now());
  return `${dois(d.getDate())}/${dois(d.getMonth() + 1)}/${d.getFullYear()}, às ${dois(d.getHours())}h${dois(d.getMinutes())}`;
}

// conversas: [{ cab: { telefone, nomeWhats, nome, processo, quando }, telas: [src] }]
// destinatario: nome da parte (negrito, à esquerda, no alto de cada página)
// fotos: [{ src, legenda }]  (sempre no fim)
// anexos: [{ nome, paginas: [src], posicao: 'inicio' | 'fim' }]  (PDFs de outros sistemas)
// "+5562900001111" → "+55 62 90000-1111" (o que já vem formatado fica como está)
function telefoneBonito(t) {
  const d = String(t).replace(/\D/g, '');
  if (/[\s()-]/.test(t)) return t;
  const m = d.match(/^(55)?(\d{2})(9?\d{4})(\d{4})$/);
  return m ? `${m[1] ? '+55 ' : ''}${m[2]} ${m[3]}-${m[4]}` : t;
}
const CINZA = [0.6, 0.63, 0.67];     // moldura neutra (diferente do amarelo dos prints de outros sistemas)
// O Projudi não aceita arquivo acima de 2 MB: se passar, monta de novo com imagens mais leves
const PERFIS = [{ tela: 1600, foto: 1600, anexo: 1700, q: 0.88 }, { tela: 1300, foto: 1300, anexo: 1400, q: 0.72 }, { tela: 1100, foto: 1100, anexo: 1200, q: 0.6 }, { tela: 950, foto: 950, anexo: 1000, q: 0.5 }];
export const LIMITE_PROJUDI = 2 * 1024 * 1024;
export async function montarPdfPrint(dados, aviso) {
  let blob = null;
  for (let n = 0; n < PERFIS.length; n++) {
    blob = await montarComPerfil(dados, PERFIS[n], aviso);
    if (blob.size <= LIMITE_PROJUDI * 0.97) break;
    aviso && aviso(`O PDF ficou com ${(blob.size / 1048576).toFixed(1)} MB; reduzindo para caber no limite do Projudi (2 MB)…`);
  }
  return blob;
}

async function montarComPerfil(dados, perfil, aviso) {
  const conversas = dados.conversas || [{ cab: dados.cab || {}, telas: dados.telas || [] }];
  const fotos = dados.fotos || [];
  const anexos = dados.anexos || [];
  const destinatario = (dados.destinatario || conversas.map((c) => c.cab.nomeWhats || c.cab.nome).find(Boolean) || '').replace(/^~\s*/, '');
  const quando = (conversas[0] && conversas[0].cab.quando) || new Date().toISOString();
  const processo = conversas.map((c) => c.cab.processo).find(Boolean) || '';

  const paginas = [];
  let pg = null, y = 0, nImg = 0;
  const W = () => pg.w, H = () => pg.h;
  const yPdf = (yy) => H() - yy;
  const cinzaTexto = [0.35, 0.38, 0.43];
  const texto = (t, x, yy, tam, negrito, cor = [0.11, 0.14, 0.19]) => {
    pg.ops.push(`BT ${cor.join(' ')} rg /${negrito ? 'F2' : 'F1'} ${tam} Tf ${x.toFixed(2)} ${yPdf(yy).toFixed(2)} Td ${hexWinAnsi(t)} Tj ET`);
  };
  const centro = (t, yy, tam, negrito, cor) => texto(t, (W() - larguraTexto(t, tam, negrito)) / 2, yy, tam, negrito, cor);
  const retangulo = (x, yy, w, h, { traco, preenche, lw = 1 }) => {
    const ops = ['q'];
    if (preenche) ops.push(`${preenche.join(' ')} rg`);
    if (traco) ops.push(`${traco.join(' ')} RG ${lw} w`);
    ops.push(`${x.toFixed(2)} ${yPdf(yy + h).toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re ${preenche && traco ? 'B' : preenche ? 'f' : 'S'}`, 'Q');
    pg.ops.push(ops.join(' '));
  };
  const imagem = (im, x, yy, w, h) => {
    const nome = 'Im' + ++nImg;
    pg.imagens.push({ ...im, nome });
    pg.ops.push(`q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${x.toFixed(2)} ${yPdf(yy + h).toFixed(2)} cm /${nome} Do Q`);
  };
  // telefone grifado em amarelo; devolve a largura usada
  const grifo = (tel, x, yy, tam = 10) => {
    const w = larguraTexto(tel, tam, true) + 12;
    retangulo(x, yy, w, tam + 6, { preenche: AMARELO });
    texto(tel, x + 6, yy + tam + 1.5, tam, true, [0, 0, 0]);
    return w;
  };
  const novaPagina = (cabecalho = true) => {
    pg = { ops: [], imagens: [], w: A4.w, h: A4.h, rodape: cabecalho };
    paginas.push(pg);
    y = M;
    if (!cabecalho) return;
    centro('PODER JUDICIÁRIO DO ESTADO DE GOIÁS', y + 9, 9.5, true);
    centro('Diretoria Judiciária · Central de Intimação Remota do Interior (CIRI)', y + 20, 8.5, false);
    pg.ops.push(`q 0.7 0.7 0.7 RG 0.6 w ${xs} ${yPdf(y + 26)} m ${xs + ws} ${yPdf(y + 26)} l S Q`);
    y += 31;
    // só na primeira folha: destinatário em negrito (alinhado à margem dos prints) e processo
    if (!jaIdentificou) {
      jaIdentificou = true;
      if (destinatario) texto(destinatario, xs, y + 11, 11.5, true);
      if (processo) { const t = `Processo nº ${processo}`; texto(t, xs + ws - larguraTexto(t, 8.5), y + 10, 8.5, false, cinzaTexto); }
      y += 18;
    }
  };
  let jaIdentificou = false;
  // margem dos prints: todas as telas têm o mesmo tamanho; textos alinham com a borda delas
  let xs = M, ws = A4.w - 2 * M;
  const invisivel = (t, x, yy) => pg.ops.push(`q BT 3 Tr /F1 6 Tf ${x.toFixed(2)} ${yPdf(yy).toFixed(2)} Td ${hexWinAnsi(t)} Tj ET Q`);
  const fundo = () => H() - M - 12;

  // 1) PDFs de outros sistemas que vão no início (páginas como vieram)
  const paginaAnexo = async (src) => {
    const im = await paraJpeg(src, perfil.anexo, Math.min(perfil.q, 0.84));
    novaPagina(false);
    const k = Math.min(A4.w / im.w, A4.h / im.h);
    imagem(im, (A4.w - im.w * k) / 2, (A4.h - im.h * k) / 2, im.w * k, im.h * k);
  };
  for (const a of anexos.filter((x) => x.posicao === 'inicio')) {
    for (let i = 0; i < a.paginas.length; i++) { aviso && aviso(`Juntando ${a.nome} (página ${i + 1})…`); await paginaAnexo(a.paginas[i]); }
  }

  // 2) Conversas do WhatsApp: duas telas por página, moldura cinza.
  //    Telefone grifado só acima da primeira tela de cada conversa (outro número = outra conversa)
  const total = conversas.reduce((n, c) => n + c.telas.length, 0);
  const B = 1.5, GAP = 8, LEG = 19;
  if (total) {
    const prim = await paraJpeg(conversas.find((c) => c.telas.length).telas[0], perfil.tela, perfil.q);
    // altura disponível na primeira folha (cabeçalho + nome) para duas telas, cada uma com legenda
    const alturaUtil = A4.h - M - 12 - (M + 31 + 18);
    const hMax = (alturaUtil - GAP) / 2 - 2 * B - LEG;
    ws = Math.min(A4.w - 2 * M - 2 * B, hMax * prim.w / prim.h);
    xs = (A4.w - ws) / 2;
    novaPagina();
  }
  let naPagina = 0;
  for (let c = 0; c < conversas.length; c++) {
    const cv = conversas[c];
    for (let i = 0; i < cv.telas.length; i++) {
      aviso && aviso(`Montando o PDF: ${conversas.length > 1 ? `conversa ${c + 1}, ` : ''}tela ${i + 1} de ${cv.telas.length}…`);
      const im = await paraJpeg(cv.telas[i], perfil.tela, perfil.q);
      if (naPagina === 2) { novaPagina(); naPagina = 0; }
      if (i === 0) { // legenda: só na primeira tela de cada conversa
        let x0 = xs;
        if (cv.cab.telefone) x0 += grifo(telefoneBonito(cv.cab.telefone), xs, y, 10) + 8;
        const partes = [];
        if (conversas.length > 1) partes.push(`Conversa ${c + 1} de ${conversas.length}`);
        partes.push(cv.cab.sistema || 'WhatsApp Web');
        partes.push(`Capturado e gerado em ${dataHora(cv.cab.quando || quando)}`);
        texto(partes.join('  ·  '), x0, y + 11, 7.5, false, cinzaTexto);
        y += LEG;
      }
      invisivel(`WhatsApp Web · tela ${i + 1} de ${cv.telas.length}${cv.cab.telefone ? ' · ' + cv.cab.telefone : ''}`, xs, y + 6);
      let w = ws, h = ws * im.h / im.w;
      const lim = fundo() - y - 2 * B;
      if (h > lim) { h = lim; w = h * im.w / im.h; } // tela de outro formato: encolhe sem distorcer
      imagem(im, xs, y + B, w, h);
      retangulo(xs - B / 2, y + B / 2, w + B, h + B, { traco: CINZA, lw: B });
      pg.temTela = true;
      naPagina++;
      y += h + 2 * B + GAP;
    }
  }

  // 3) Fotos e documentos enviados pela parte: sempre no fim, em páginas próprias
  const fila = [];
  for (let i = 0; i < fotos.length; i++) {
    aviso && aviso(`Preparando as fotos (${i + 1} de ${fotos.length})…`);
    try { fila.push({ ...(await paraJpeg(fotos[i].src, perfil.foto, perfil.q)), legenda: fotos[i].legenda || '' }); } catch { /* imagem ilegível */ }
  }
  let nFoto = 0;
  const tituloFotos = () => {
    centro('Fotos e documentos enviados pela parte', y + 11, 10.5, true, [0.12, 0.23, 0.37]);
    y += 22;
  };
  const paginaDeFotos = () => { novaPagina(); tituloFotos(); };
  // depois da última tela: aproveita o espaço que sobrou na página; senão, página nova
  if (fila.length) {
    if (pg && pg.rodape && fundo() - y >= 200) { y += 6; tituloFotos(); } else paginaDeFotos();
  }
  while (fila.length) {
    const livre = fundo() - y;
    const f = fila[0];
    const k = Math.min(ws / f.w, (livre - 22) / f.h, 1.6); // usa a largura toda (sem passar de 1,6× o tamanho real)
    const w = f.w * k, h = f.h * k;
    if (h < 150) { paginaDeFotos(); continue; }
    fila.shift(); nFoto++;
    const x = (W() - w) / 2;
    texto(`Foto/documento enviado pela parte (${nFoto})${f.legenda ? ' · ' + f.legenda : ''}`, x, y + 10, 8.5, true, [0.12, 0.23, 0.37]);
    imagem(f, x, y + 16, w, h);
    retangulo(x, y + 16, w, h, { traco: [0.75, 0.75, 0.75], lw: 0.6 });
    y += h + 30;
  }

  // 4) PDFs de outros sistemas que vão no fim
  for (const a of anexos.filter((x) => x.posicao !== 'inicio')) {
    for (let i = 0; i < a.paginas.length; i++) { aviso && aviso(`Juntando ${a.nome} (página ${i + 1})…`); await paginaAnexo(a.paginas[i]); }
  }

  // Rodapé (só nas páginas geradas aqui; as dos anexos ficam como vieram)
  paginas.forEach((p, i) => {
    if (!p.rodape) return;
    pg = p;
    const t = `Página ${i + 1 + (dados.paginasAntes || 0)} de ${paginas.length + (dados.paginasAntes || 0) + (dados.paginasDepois || 0)}`;
    texto(t, xs + ws - larguraTexto(t, 7.5), H() - M + 6, 7.5, false, [0.45, 0.45, 0.45]); // alinhado com a margem dos prints
    texto(`Gerado pelo site Certidões CIRI em ${dataHora(quando)}`, xs, H() - M + 6, 7.5, false, [0.45, 0.45, 0.45]);
  });
  return escreverPdf(paginas);
}

// PDF de outro sistema (ex.: o do outro chat, que já tem extensão própria): páginas viram imagens
export async function pdfParaPaginas(arq, pdfjsLib) {
  const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(await arq.arrayBuffer()) }).promise;
  const paginas = [];
  for (let p = 1; p <= Math.min(pdf.numPages, 40); p++) {
    const pag = await pdf.getPage(p);
    const vp = pag.getViewport({ scale: 2 });
    const c = document.createElement('canvas');
    c.width = vp.width; c.height = vp.height;
    await pag.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
    paginas.push(await new Promise((ok) => c.toBlob((b) => ok(URL.createObjectURL(b)), 'image/jpeg', 0.9)));
  }
  return paginas;
}

// Corta as margens brancas (foto dentro de um PDF): a foto fica maior no print
function aparar(c) {
  const g = c.getContext('2d');
  const { width: w, height: h } = c;
  const d = g.getImageData(0, 0, w, h).data;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) {
    const i = (y * w + x) * 4;
    if (d[i] < 240 || d[i + 1] < 240 || d[i + 2] < 240) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  if (x1 < 0 || (x1 - x0) * (y1 - y0) > w * h * 0.9) return c;
  const pad = 12;
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(w, x1 + pad); y1 = Math.min(h, y1 + pad);
  const n = document.createElement('canvas');
  n.width = x1 - x0; n.height = y1 - y0;
  n.getContext('2d').drawImage(c, x0, y0, n.width, n.height, 0, 0, n.width, n.height);
  return n;
}

// Arquivos arrastados (fotos ou PDFs enviados pela parte): viram imagens para o PDF do print
export async function arquivosParaFotos(arquivos, pdfjsLib) {
  const fotos = [];
  for (const arq of arquivos) {
    if (/^image\//.test(arq.type)) {
      fotos.push({ src: URL.createObjectURL(arq), legenda: arq.name });
    } else if (/pdf$/i.test(arq.type) || /\.pdf$/i.test(arq.name)) {
      const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(await arq.arrayBuffer()) }).promise;
      for (let p = 1; p <= Math.min(pdf.numPages, 10); p++) {
        const pag = await pdf.getPage(p);
        const vp = pag.getViewport({ scale: 2.5 });
        const c = document.createElement('canvas');
        c.width = vp.width; c.height = vp.height;
        await pag.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
        fotos.push({ src: aparar(c).toDataURL('image/jpeg', 0.9), legenda: `${arq.name}${pdf.numPages > 1 ? ` (página ${p})` : ''}` });
      }
    }
  }
  return fotos;
}
