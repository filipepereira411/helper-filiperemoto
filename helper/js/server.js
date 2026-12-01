'use strict';

/*
 * helper · servidor local
 * Servidor HTTP sem dependências, ligado só a 127.0.0.1.
 * Serve as páginas estáticas e expõe as operações privilegiadas:
 *   - ler o estado do sistema (hora, fuso, firmware, serviço de hora)
 *   - definir hora/data, fuso horário, sincronizar com NTP
 *   - reiniciar para o firmware (UEFI) ou para as opções avançadas
 * Toda a escrita exige sessão de administrador do helper e elevação do Windows.
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const { execFile } = require('child_process');

const RAIZ = path.resolve(__dirname, '..');
const PASTA_DADOS = path.join(RAIZ, 'data');
const FICHEIRO_ADMIN = path.join(PASTA_DADOS, 'admin.json');
const FICHEIRO_REGISTO = path.join(PASTA_DADOS, 'helper.log');
const HOST = '127.0.0.1';
const PORTA = Number(process.env.PORT) || 8760;
const VERSAO = '1.0.0';
const TTL_SESSAO = 45 * 60 * 1000;

const PS = path.join(process.env.SystemRoot || 'C:\\Windows',
  'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

// Ficheiros que nunca são servidos ao browser.
const PROIBIDOS = new Set([
  '/js/server.js',
  '/time.cs',
  '/construir-time-exe.ps1',
  '/iniciar.cmd'
]);

const CABECALHOS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; " +
    "connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
};

// ---------------------------------------------------------------- utilidades

function registar(texto) {
  const linha = `[${new Date().toISOString()}] ${texto}\n`;
  try {
    fs.mkdirSync(PASTA_DADOS, { recursive: true });
    fs.appendFileSync(FICHEIRO_REGISTO, linha, 'utf8');
  } catch { /* registo é acessório */ }
  process.stdout.write(linha);
}

function executar(ficheiro, args, opcoes) {
  return new Promise((resolve) => {
    execFile(ficheiro, args, {
      windowsHide: true,
      timeout: 25000,
      maxBuffer: 2 * 1024 * 1024,
      ...opcoes
    }, (erro, stdout, stderr) => {
      resolve({
        codigo: erro ? (typeof erro.code === 'number' ? erro.code : 1) : 0,
        stdout: String(stdout || ''),
        stderr: String(stderr || ''),
        falhou: Boolean(erro),
        mensagem: erro ? String(erro.message || '') : ''
      });
    });
  });
}

function ps(script, timeout) {
  return executar(PS, [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script
  ], { timeout: timeout || 30000 });
}

function recortar(texto) {
  return String(texto || '').trim().slice(0, 4000);
}

// -------------------------------------------------------------- estado do SO

let estado = {
  firmware: 'desconhecido',
  elevado: null,
  fusoWindows: null,
  fusos: null,
  confirmacaoElevacao: null
};

// Sonda rápida: só um processo elevado consegue abrir o ficheiro hosts em escrita.
// Abrir em modo "append" sem escrever nada não altera o ficheiro.
function elevacaoRapida() {
  try {
    const descritor = fs.openSync(path.join(process.env.SystemRoot || 'C:\\Windows',
      'System32', 'drivers', 'etc', 'hosts'), 'a');
    fs.closeSync(descritor);
    return true;
  } catch {
    return false;
  }
}

estado.elevado = elevacaoRapida();

// Confirmação em segundo plano com PowerShell (lenta no primeiro arranque, por isso
// não bloqueia as páginas). Só corrige a sonda se as duas respostas discordarem.
function confirmarElevacao() {
  if (estado.confirmacaoElevacao) return estado.confirmacaoElevacao;
  estado.confirmacaoElevacao = ps(
    '([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent())' +
    '.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)'
  ).then((r) => {
    if (!r.stdout.trim()) return estado.elevado;
    const valor = /^true$/i.test(r.stdout.trim());
    if (valor !== estado.elevado) {
      registar(`elevação: sonda disse ${estado.elevado}, PowerShell disse ${valor}; a usar ${valor}`);
      estado.elevado = valor;
    }
    return estado.elevado;
  }).catch(() => estado.elevado);
  return estado.confirmacaoElevacao;
}

function testarElevacao() {
  return estado.elevado === null ? elevacaoRapida() : estado.elevado;
}

async function detetarFirmware() {
  if (estado.deteccaoFirmware) return estado.deteccaoFirmware;
  estado.deteccaoFirmware = (async () => {
    // O Windows publica o tipo de firmware numa variável de ambiente (rápido e fiável).
    const env = String(process.env.firmware_type || '').trim();
    if (/^uefi$/i.test(env)) return (estado.firmware = 'UEFI');
    if (/^(legacy|bios)$/i.test(env)) return (estado.firmware = 'Legacy');

    // Reserva: Get-ComputerInfo é lento (10 s ou mais), por isso só quando necessário.
    const r = await ps('(Get-ComputerInfo -Property BiosFirmwareType).BiosFirmwareType', 60000);
    const t = r.stdout.trim().toLowerCase();
    if (t === 'uefi') estado.firmware = 'UEFI';
    else if (t === 'bios') estado.firmware = 'Legacy';
    else estado.firmware = fs.existsSync(path.join(process.env.SystemDrive || 'C:', 'EFI'))
      ? 'UEFI' : 'desconhecido';
    return estado.firmware;
  })().catch(() => {
    estado.deteccaoFirmware = null;
    return estado.firmware;
  });
  return estado.deteccaoFirmware;
}

async function fusoAtual() {
  const r = await executar('tzutil.exe', ['/g']);
  const id = r.stdout.trim();
  if (id) estado.fusoWindows = id;
  return estado.fusoWindows;
}

async function listarFusos() {
  if (estado.fusos) return estado.fusos;
  const r = await executar('tzutil.exe', ['/l']);
  const linhas = r.stdout.split(/\r?\n/).map((l) => l.replace(/\uFEFF/g, '').trim());
  const lista = [];
  for (let i = 0; i < linhas.length; i++) {
    const atual = linhas[i];
    if (!atual || !atual.startsWith('(')) continue;
    const seguinte = (linhas[i + 1] || '').trim();
    if (!seguinte || seguinte.startsWith('(')) continue;
    lista.push({ id: seguinte, nome: atual });
  }
  if (lista.length) estado.fusos = lista;
  return lista;
}

async function estadoW32Time() {
  const r = await executar('sc.exe', ['query', 'w32time']);
  const m = /STATE\s*:\s*(\d+)/.exec(r.stdout);
  if (!m) return 'desconhecido';
  return { 1: 'parado', 2: 'arranque pendente', 3: 'paragem pendente', 4: 'em execução' }[m[1]]
    || 'desconhecido';
}

function descricoes(op) {
  const texto = `${op.stdout}\n${op.stderr}`.toLowerCase();
  if (/access is denied|acesso negado|não tem privilégios|requer elevação|5\b/.test(texto) && op.codigo !== 0) {
    return 'O Windows recusou a operação: é preciso executar o helper como administrador.';
  }
  return recortar(op.stderr || op.stdout) || op.mensagem || 'A operação falhou.';
}

// ------------------------------------------------------------- autenticação

const sessoes = new Map();
const tentativas = new Map();

function lerAdmin() {
  try {
    const reg = JSON.parse(fs.readFileSync(FICHEIRO_ADMIN, 'utf8'));
    return reg && reg.hash && reg.salt ? reg : null;
  } catch {
    return null;
  }
}

function guardarAdmin(registo) {
  fs.mkdirSync(PASTA_DADOS, { recursive: true });
  fs.writeFileSync(FICHEIRO_ADMIN, JSON.stringify(registo, null, 2), { encoding: 'utf8', mode: 0o600 });
}

function criarHash(palavra) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(palavra, salt, 64);
  return {
    v: 1,
    algoritmo: 'scrypt',
    salt: salt.toString('hex'),
    hash: hash.toString('hex'),
    criado: new Date().toISOString()
  };
}

function verificarPalavra(palavra, registo) {
  try {
    const salt = Buffer.from(registo.salt, 'hex');
    const esperado = Buffer.from(registo.hash, 'hex');
    const obtido = crypto.scryptSync(palavra, salt, esperado.length);
    return crypto.timingSafeEqual(esperado, obtido);
  } catch {
    return false;
  }
}

function ipDe(req) {
  return (req.socket && req.socket.remoteAddress) || 'local';
}

function bloqueado(ip) {
  const reg = tentativas.get(ip);
  if (!reg) return 0;
  if (reg.ate < Date.now()) {
    tentativas.delete(ip);
    return 0;
  }
  return reg.falhas >= 6 ? Math.ceil((reg.ate - Date.now()) / 1000) : 0;
}

function falhaLogin(ip) {
  const reg = tentativas.get(ip) || { falhas: 0, ate: Date.now() + 5 * 60 * 1000 };
  reg.falhas += 1;
  reg.ate = Date.now() + 5 * 60 * 1000;
  tentativas.set(ip, reg);
}

function lerCookie(req, nome) {
  const bruto = req.headers.cookie || '';
  for (const parte of bruto.split(';')) {
    const [chave, ...resto] = parte.trim().split('=');
    if (chave === nome) return decodeURIComponent(resto.join('='));
  }
  return null;
}

function sessaoAtiva(req) {
  const token = lerCookie(req, 'sid');
  if (!token) return null;
  const sessao = sessoes.get(token);
  if (!sessao) return null;
  if (Date.now() - sessao.criada > TTL_SESSAO) {
    sessoes.delete(token);
    return null;
  }
  sessao.vista = Date.now();
  return sessao;
}

function abrirSessao(res, req) {
  const token = crypto.randomBytes(32).toString('hex');
  sessoes.set(token, { criada: Date.now(), ip: ipDe(req) });
  res.setHeader('Set-Cookie',
    `sid=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${Math.floor(TTL_SESSAO / 1000)}`);
  return token;
}

// ------------------------------------------------------------------- HTTP

function json(res, codigo, dados) {
  const corpo = JSON.stringify(dados);
  res.writeHead(codigo, {
    ...CABECALHOS,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(corpo)
  });
  res.end(corpo);
}

function naoEncontrado(res) {
  const corpo = 'Não encontrado';
  res.writeHead(404, { ...CABECALHOS, 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(corpo);
}

function lerCorpo(req, limite) {
  const maximo = limite || 8192;
  return new Promise((resolve, reject) => {
    let total = 0;
    const partes = [];
    req.on('data', (parte) => {
      total += parte.length;
      if (total > maximo) {
        reject(new Error('Pedido demasiado grande.'));
        req.destroy();
        return;
      }
      partes.push(parte);
    });
    req.on('end', () => {
      const texto = Buffer.concat(partes).toString('utf8');
      if (!texto) return resolve({});
      try {
        const dados = JSON.parse(texto);
        resolve(dados && typeof dados === 'object' ? dados : {});
      } catch {
        reject(new Error('JSON inválido.'));
      }
    });
    req.on('error', reject);
  });
}

function origemPermitida(req) {
  if (req.headers['x-helper'] !== '1') return false;
  const origem = req.headers.origin;
  if (!origem) return true;
  return origem === `http://${HOST}:${PORTA}` || origem === `http://localhost:${PORTA}`;
}

function exigirSessao(req, res) {
  if (sessaoAtiva(req)) return true;
  json(res, 401, { ok: false, erro: 'É preciso entrar na área de administrador do helper.' });
  return false;
}

async function exigirElevacao(res) {
  if (await testarElevacao()) return true;
  json(res, 403, {
    ok: false,
    precisaAdmin: true,
    erro: 'O helper não está elevado. O Windows exige privilégios de administrador para esta ação.'
  });
  return false;
}

async function paginaEstado() {
  const agora = new Date();
  const fuso = await fusoAtual();
  await detetarFirmware();
  return {
    app: 'helper',
    versao: VERSAO,
    agora: agora.getTime(),
    utc: agora.toISOString(),
    fuso,
    fusoIANA: Intl.DateTimeFormat().resolvedOptions().timeZone,
    desvioMinutos: -agora.getTimezoneOffset(),
    firmware: estado.firmware,
    elevado: estado.elevado,
    w32time: await estadoW32Time(),
    utilizador: os.userInfo().username,
    maquina: os.hostname(),
    porta: PORTA,
    node: process.version
  };
}

async function handleApi(req, res, caminho) {
  const metodo = req.method;

  if (metodo === 'GET' && caminho === '/api/estado') {
    return json(res, 200, { ok: true, estado: await paginaEstado() });
  }

  if (metodo === 'GET' && caminho === '/api/auth') {
    return json(res, 200, {
      ok: true,
      configurado: Boolean(lerAdmin()),
      sessao: Boolean(sessaoAtiva(req)),
      elevado: estado.elevado
    });
  }

  const escrita = metodo === 'POST';
  if (escrita && caminho.startsWith('/api/') && !origemPermitida(req)) {
    return json(res, 403, { ok: false, erro: 'Pedido recusado (origem inválida).' });
  }

  let corpo = {};
  if (escrita) {
    try {
      corpo = await lerCorpo(req);
    } catch (erro) {
      return json(res, 400, { ok: false, erro: erro.message });
    }
  }

  if (escrita && caminho === '/api/auth/criar') {
    if (lerAdmin()) {
      return json(res, 409, { ok: false, erro: 'A palavra-passe de administrador já está definida.' });
    }
    const palavra = String(corpo.palavra || '');
    if (palavra.length < 8 || palavra.length > 200) {
      return json(res, 400, { ok: false, erro: 'A palavra-passe deve ter entre 8 e 200 caracteres.' });
    }
    guardarAdmin(criarHash(palavra));
    abrirSessao(res, req);
    registar('palavra-passe de administrador criada');
    return json(res, 200, { ok: true, configurado: true, sessao: true });
  }

  if (escrita && caminho === '/api/auth/login') {
    const ip = ipDe(req);
    const espera = bloqueado(ip);
    if (espera) {
      return json(res, 429, {
        ok: false, erro: `Demasiadas tentativas. Tenta novamente em ${espera} s.`
      });
    }
    const registo = lerAdmin();
    if (!registo) {
      return json(res, 409, { ok: false, erro: 'Ainda não há palavra-passe definida.' });
    }
    const palavra = String(corpo.palavra || '');
    if (!verificarPalavra(palavra, registo)) {
      falhaLogin(ip);
      registar(`tentativa de entrada falhada de ${ip}`);
      return json(res, 401, { ok: false, erro: 'Palavra-passe incorreta.' });
    }
    tentativas.delete(ip);
    abrirSessao(res, req);
    return json(res, 200, { ok: true, configurado: true, sessao: true });
  }

  if (escrita && caminho === '/api/auth/logout') {
    const token = lerCookie(req, 'sid');
    if (token) sessoes.delete(token);
    res.setHeader('Set-Cookie', 'sid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
    return json(res, 200, { ok: true, sessao: false });
  }

  if (metodo === 'GET' && caminho === '/api/fusos') {
    const fusos = await listarFusos();
    return json(res, 200, { ok: true, atual: await fusoAtual(), fusos });
  }

  if (escrita && caminho === '/api/fuso') {
    if (!exigirSessao(req, res)) return;
    if (!(await exigirElevacao(res))) return;
    const lista = await listarFusos();
    const id = String(corpo.id || '');
    if (!lista.some((f) => f.id === id)) {
      return json(res, 400, { ok: false, erro: 'Fuso horário desconhecido.' });
    }
    const r = await executar('tzutil.exe', ['/s', id]);
    if (r.codigo !== 0) {
      return json(res, 500, { ok: false, erro: descricoes(r) });
    }
    registar(`fuso horário alterado para ${id}`);
    return json(res, 200, { ok: true, mensagem: `Fuso horário alterado para ${id}.`, atual: await fusoAtual() });
  }

  if (escrita && caminho === '/api/tempo') {
    if (!exigirSessao(req, res)) return;

    const inteiro = (v) => (Number.isInteger(v) ? v : NaN);
    const [ano, mes, dia, hora, minuto, segundo] = [
      inteiro(corpo.ano), inteiro(corpo.mes), inteiro(corpo.dia),
      inteiro(corpo.hora), inteiro(corpo.minuto), inteiro(corpo.segundo)
    ];
    const valido = ano >= 2000 && ano <= 2100 && mes >= 1 && mes <= 12 && dia >= 1 && dia <= 31 &&
      hora >= 0 && hora <= 23 && minuto >= 0 && minuto <= 59 && segundo >= 0 && segundo <= 59;

    if (!valido) {
      return json(res, 400, { ok: false, erro: 'Data ou hora inválida.' });
    }

    if (!(await exigirElevacao(res))) return;

    const script =
      `Set-Date -Date (Get-Date -Year ${ano} -Month ${mes} -Day ${dia} -Hour ${hora} ` +
      `-Minute ${minuto} -Second ${segundo}) -ErrorAction Stop | Out-String`;

    const r = await ps(script);
    if (r.codigo !== 0) {
      return json(res, 500, { ok: false, erro: descricoes(r), detalhe: recortar(r.stdout + r.stderr) });
    }

    const nova = new Date();
    registar(`hora do sistema alterada para ${nova.toISOString()}`);
    return json(res, 200, {
      ok: true,
      mensagem: 'Hora do sistema alterada.',
      agora: nova.getTime(),
      saida: recortar(r.stdout)
    });
  }

  if (escrita && caminho === '/api/ntp') {
    if (!exigirSessao(req, res)) return;
    if (!(await exigirElevacao(res))) return;

    let aviso = '';
    const servico = await estadoW32Time();
    if (servico !== 'em execução') {
      const inicio = await ps('Start-Service -Name w32time -ErrorAction Stop; (Get-Service w32time).Status');
      if (inicio.codigo !== 0) {
        return json(res, 500, { ok: false, erro: descricoes(inicio) });
      }
      aviso = 'Serviço de hora (w32time) iniciado. ';
    }

    const r = await executar('w32tm.exe', ['/resync']);
    if (r.codigo !== 0) {
      return json(res, 500, {
        ok: false,
        erro: descricoes(r),
        detalhe: recortar(r.stdout + r.stderr)
      });
    }
    registar('sincronização NTP pedida');
    return json(res, 200, {
      ok: true,
      mensagem: `${aviso}Pedido de sincronização aceite.`,
      saida: recortar(r.stdout + r.stderr),
      agora: Date.now()
    });
  }

  if (metodo === 'GET' && caminho === '/api/w32tm') {
    const r = await executar('w32tm.exe', ['/query', '/status']);
    return json(res, 200, {
      ok: r.codigo === 0,
      servico: await estadoW32Time(),
      saida: recortar(r.stdout + r.stderr) || 'Sem resposta do serviço de hora.',
      elevado: await testarElevacao()
    });
  }

  if (escrita && caminho === '/api/bios/cancelar') {
    if (!exigirSessao(req, res)) return;
    if (!(await exigirElevacao(res))) return;
    const r = await executar('shutdown.exe', ['/a']);
    if (r.codigo !== 0) {
      return json(res, 500, {
        ok: false,
        erro: 'Não há nenhum reinício agendado para cancelar.',
        detalhe: recortar(r.stdout + r.stderr)
      });
    }
    registar('reinício agendado cancelado');
    return json(res, 200, { ok: true, mensagem: 'Reinício cancelado.' });
  }

  if (escrita && caminho === '/api/bios') {
    if (!exigirSessao(req, res)) return;

    const modo = String(corpo.modo || '');
    await detetarFirmware();
    if (modo === 'firmware' && estado.firmware !== 'UEFI') {
      return json(res, 409, {
        ok: false,
        erro: 'Este computador arranca em modo Legacy (BIOS), por isso o Windows não consegue ' +
          'reiniciar diretamente para o firmware. Usa as opções avançadas e a tecla do fabricante.'
      });
    }
    if (modo !== 'firmware' && modo !== 'avancado') {
      return json(res, 400, { ok: false, erro: 'Modo de reinício desconhecido.' });
    }

    if (!(await exigirElevacao(res))) return;

    const segundos = 15;
    const args = modo === 'firmware'
      ? ['/r', '/fw', '/t', String(segundos), '/c', 'A reiniciar para o firmware (UEFI).']
      : ['/r', '/o', '/t', String(segundos), '/c', 'A reiniciar para as opções de arranque avançadas.'];

    const r = await executar('shutdown.exe', args);
    if (r.codigo !== 0) {
      return json(res, 500, { ok: false, erro: descricoes(r), detalhe: recortar(r.stdout + r.stderr) });
    }
    registar(`reinício agendado (${modo})`);
    return json(res, 200, {
      ok: true,
      mensagem: `Reinício agendado para daqui a ${segundos} segundos. Guarda o trabalho em curso.`,
      segundos
    });
  }

  if (escrita && caminho === '/api/elevar') {
    if (!exigirSessao(req, res)) return;
    if (await testarElevacao()) {
      return json(res, 409, { ok: false, erro: 'O helper já está elevado.' });
    }
    const esc = (valor) => String(valor).replace(/'/g, "''");
    const script =
      `Start-Process -FilePath '${esc(process.execPath)}' ` +
      `-ArgumentList '"${esc(path.join(__dirname, 'server.js'))}"' ` +
      `-WorkingDirectory '${esc(RAIZ)}' -Verb RunAs -WindowStyle Hidden`;
    const r = await ps(script, 20000);
    if (r.codigo !== 0) {
      return json(res, 500, {
        ok: false,
        erro: 'Não foi possível pedir a elevação (UAC). ' + descricoes(r),
        detalhe: recortar(r.stdout + r.stderr)
      });
    }
    registar('pedido de elevação enviado (UAC)');
    json(res, 200, {
      ok: true,
      mensagem: 'Aceita o pedido do Windows (UAC). O helper vai reiniciar elevado; recarrega a página.'
    });
    setTimeout(() => {
      registar('a libertar a porta para a instância elevada');
      servidor.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 4000);
    }, 1200);
    return;
  }

  if (escrita && caminho === '/api/terminar') {
    if (!exigirSessao(req, res)) return;
    json(res, 200, { ok: true, mensagem: 'Servidor a terminar.' });
    registar('servidor terminado a pedido do administrador');
    setTimeout(() => {
      servidor.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 3000);
    }, 300);
    return;
  }

  return json(res, 404, { ok: false, erro: 'Rota desconhecida.' });
}

function servirEstatico(req, res, caminho) {
  let rel = caminho === '/' ? '/index.html' : caminho;
  try {
    rel = decodeURIComponent(rel);
  } catch {
    return naoEncontrado(res);
  }
  if (rel.includes('\0') || rel.includes('..') || PROIBIDOS.has(rel) ||
      rel === '/data' || rel.startsWith('/data/')) {
    return naoEncontrado(res);
  }

  const absoluto = path.join(RAIZ, rel);
  if (!absoluto.startsWith(RAIZ + path.sep)) return naoEncontrado(res);

  const extensao = path.extname(absoluto).toLowerCase();
  if (!MIME[extensao]) return naoEncontrado(res);

  fs.readFile(absoluto, (erro, dados) => {
    if (erro) return naoEncontrado(res);
    res.writeHead(200, {
      ...CABECALHOS,
      'Content-Type': MIME[extensao],
      'Cache-Control': 'no-cache'
    });
    res.end(req.method === 'HEAD' ? undefined : dados);
  });
}

const servidor = http.createServer(async (req, res) => {
  let caminho;
  try {
    caminho = new URL(req.url, `http://${HOST}:${PORTA}`).pathname;
  } catch {
    return naoEncontrado(res);
  }

  try {
    if (caminho.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'POST') {
        return json(res, 405, { ok: false, erro: 'Método não permitido.' });
      }
      return await handleApi(req, res, caminho);
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return json(res, 405, { ok: false, erro: 'Método não permitido.' });
    }
    return servirEstatico(req, res, caminho);
  } catch (erro) {
    registar(`erro não tratado: ${erro && erro.message}`);
    try {
      json(res, 500, { ok: false, erro: 'Erro interno do helper.' });
    } catch { /* resposta já enviada */ }
  }
});

let tentativasPorta = 0;
servidor.on('error', (erro) => {
  if (erro.code === 'EADDRINUSE') {
    tentativasPorta += 1;
    if (tentativasPorta <= 30) {
      if (tentativasPorta === 1) registar(`porta ${PORTA} ocupada; à espera da instância anterior`);
      setTimeout(() => servidor.listen(PORTA, HOST), 700);
      return;
    }
    registar(`desisti: porta ${PORTA} continua ocupada`);
    process.exit(1);
  }
  registar(`erro no servidor: ${erro.message}`);
  process.exit(1);
});

servidor.listen(PORTA, HOST, async () => {
  registar(`helper ${VERSAO} em http://${HOST}:${PORTA} (node ${process.version})`);
  confirmarElevacao();
  detetarFirmware().catch(() => {});
  fusoAtual().catch(() => {});
  listarFusos().catch(() => {});
});

for (const sinal of ['SIGINT', 'SIGTERM']) {
  process.on(sinal, () => {
    registar(`sinal ${sinal}; a terminar`);
    servidor.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000);
  });
}
