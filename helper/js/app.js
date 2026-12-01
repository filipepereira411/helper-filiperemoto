'use strict';

/* helper · código comum às três páginas (estado, tempo, bios) */

window.Helper = (function () {
  const cache = { estado: null, auth: null, desvio: 0 };

  // ------------------------------------------------------------- pedidos

  async function api(rota, opcoes) {
    const op = opcoes || {};
    const cabecalhos = Object.assign({ 'X-Helper': '1' }, op.cabecalhos || {});
    if (op.corpo !== undefined) cabecalhos['Content-Type'] = 'application/json';

    const resposta = await fetch(rota, {
      method: op.metodo || 'GET',
      headers: cabecalhos,
      body: op.corpo === undefined ? undefined : JSON.stringify(op.corpo),
      credentials: 'same-origin',
      cache: 'no-store'
    });

    let dados = null;
    try { dados = await resposta.json(); } catch { /* sem corpo */ }

    if (!resposta.ok) {
      const erro = new Error((dados && dados.erro) || ('Erro ' + resposta.status));
      erro.status = resposta.status;
      erro.estado = dados || {};
      throw erro;
    }
    return dados;
  }

  // ------------------------------------------------------------- brindes

  function brinde(mensagem, tipo) {
    let caixa = document.querySelector('.brindes');
    if (!caixa) {
      caixa = document.createElement('div');
      caixa.className = 'brindes';
      document.body.appendChild(caixa);
    }
    const item = document.createElement('div');
    item.className = 'brinde' + (tipo ? ' ' + tipo : '');
    item.textContent = mensagem;
    caixa.appendChild(item);
    setTimeout(function () {
      item.style.opacity = '0';
      item.style.transition = 'opacity .35s';
      setTimeout(function () { item.remove(); }, 400);
    }, tipo === 'erro' ? 8000 : 4500);
  }

  // ------------------------------------------------------------- janela

  function modal(opcoes) {
    return new Promise(function (resolve) {
      const fundo = document.createElement('div');
      fundo.className = 'modal-fundo';

      const caixa = document.createElement('form');
      caixa.className = 'modal';
      caixa.setAttribute('autocomplete', 'off');

      const titulo = document.createElement('h2');
      titulo.textContent = opcoes.titulo;
      caixa.appendChild(titulo);

      if (opcoes.texto) {
        const descricao = document.createElement('p');
        descricao.className = 'sub';
        descricao.textContent = opcoes.texto;
        caixa.appendChild(descricao);
      }

      const entradas = [];
      (opcoes.campos || []).forEach(function (campo) {
        const bloco = document.createElement('div');
        bloco.className = 'campo';
        const rotulo = document.createElement('label');
        rotulo.textContent = campo.rotulo;
        const entrada = document.createElement('input');
        entrada.type = campo.tipo || 'text';
        entrada.autocomplete = campo.tipo === 'password' ? 'current-password' : 'off';
        if (campo.valor) entrada.value = campo.valor;
        bloco.appendChild(rotulo);
        bloco.appendChild(entrada);
        caixa.appendChild(bloco);
        entradas.push(entrada);
      });

      const aviso = document.createElement('div');
      aviso.className = 'erro-login';
      caixa.appendChild(aviso);

      const botoes = document.createElement('div');
      botoes.className = 'botoes';

      const cancelar = document.createElement('button');
      cancelar.type = 'button';
      cancelar.className = 'botao';
      cancelar.textContent = opcoes.cancelar || 'Cancelar';

      const confirmar = document.createElement('button');
      confirmar.type = 'submit';
      confirmar.className = 'botao ' + (opcoes.perigo ? 'perigo' : 'primario');
      confirmar.textContent = opcoes.ok || 'Confirmar';

      botoes.appendChild(cancelar);
      botoes.appendChild(confirmar);
      caixa.appendChild(botoes);
      fundo.appendChild(caixa);
      document.body.appendChild(fundo);

      function fechar(valor) {
        fundo.remove();
        document.removeEventListener('keydown', tecla);
        resolve(valor);
      }

      function tecla(evento) {
        if (evento.key === 'Escape') fechar(null);
      }
      document.addEventListener('keydown', tecla);

      cancelar.addEventListener('click', function () { fechar(null); });
      fundo.addEventListener('click', function (evento) {
        if (evento.target === fundo) fechar(null);
      });

      caixa.addEventListener('submit', async function (evento) {
        evento.preventDefault();
        aviso.textContent = '';
        const valores = entradas.map(function (entrada) { return entrada.value; });
        confirmar.disabled = true;
        try {
          await opcoes.aoSubmeter(valores);
          fechar(valores);
        } catch (erro) {
          aviso.textContent = erro.message || 'Não foi possível concluir.';
          confirmar.disabled = false;
          if (entradas[0]) entradas[0].focus();
        }
      });

      if (entradas[0]) entradas[0].focus();
    });
  }

  function confirmar(titulo, texto, rotuloOk, perigo) {
    return modal({
      titulo: titulo,
      texto: texto,
      ok: rotuloOk || 'Confirmar',
      perigo: perigo,
      aoSubmeter: async function () { /* nada a validar */ }
    }).then(function (valores) { return Boolean(valores); });
  }

  // ------------------------------------------------------------- sessão

  async function carregarAuth() {
    cache.auth = await api('/api/auth');
    desenharSessao();
    return cache.auth;
  }

  function desenharSessao() {
    const alvo = document.getElementById('sessao');
    if (!alvo) return;
    alvo.replaceChildren();

    const auth = cache.auth || { configurado: false, sessao: false };

    const ponto = document.createElement('span');
    ponto.className = 'ponto ' + (auth.sessao ? 'sim' : 'nao');
    alvo.appendChild(ponto);

    const texto = document.createElement('span');
    texto.textContent = auth.sessao ? 'admin' : (auth.configurado ? 'só leitura' : 'sem palavra-passe');
    alvo.appendChild(texto);

    const botao = document.createElement('button');
    botao.className = 'botao';
    botao.type = 'button';
    botao.textContent = auth.sessao ? 'Sair' : (auth.configurado ? 'Entrar' : 'Definir');
    botao.addEventListener('click', async function () {
      botao.disabled = true;
      try {
        if (auth.sessao) {
          await api('/api/auth/logout', { metodo: 'POST', corpo: {} });
          await carregarAuth();
          await atualizarEstado();
          document.dispatchEvent(new CustomEvent('helper:sessao'));
          brinde('Sessão terminada.');
        } else {
          const entrada = await pedirSessao();
          if (entrada) {
            document.dispatchEvent(new CustomEvent('helper:sessao'));
            brinde('Sessão de administrador iniciada.', 'ok');
          }
        }
      } catch (erro) {
        brinde(erro.message, 'erro');
      } finally {
        botao.disabled = false;
      }
    });
    alvo.appendChild(botao);
  }

  async function pedirSessao() {
    const auth = await carregarAuth();
    if (auth.sessao) return true;

    const criar = !auth.configurado;
    const campos = criar
      ? [
          { rotulo: 'Nova palavra-passe (mínimo 8 caracteres)', tipo: 'password' },
          { rotulo: 'Repetir a palavra-passe', tipo: 'password' }
        ]
      : [{ rotulo: 'Palavra-passe de administrador', tipo: 'password' }];

    const valores = await modal({
      titulo: criar ? 'Proteger o helper' : 'Entrar como administrador',
      texto: criar
        ? 'Define a palavra-passe que protege a alteração da hora e o reinício para a BIOS. ' +
          'Fica guardada neste computador, apenas como resumo criptográfico.'
        : 'As operações de escrita exigem esta palavra-passe.',
      campos: campos,
      ok: criar ? 'Definir' : 'Entrar',
      aoSubmeter: async function (v) {
        if (criar) {
          if (v[0] !== v[1]) throw new Error('As palavras-passe não coincidem.');
          await api('/api/auth/criar', { metodo: 'POST', corpo: { palavra: v[0] } });
        } else {
          await api('/api/auth/login', { metodo: 'POST', corpo: { palavra: v[0] } });
        }
        await carregarAuth();
        await atualizarEstado();
      }
    });

    return Boolean(valores);
  }

  // --------------------------------------------------------- elevação

  async function oferecerElevacao() {
    const quer = await confirmar(
      'Elevar o helper',
      'Esta ação precisa de privilégios de administrador do Windows. ' +
        'Ao continuar, aparece o pedido de controlo de conta de utilizador (UAC).',
      'Elevar agora'
    );
    if (!quer) return false;

    try {
      const r = await api('/api/elevar', { metodo: 'POST', corpo: {} });
      brinde(r.mensagem || 'Aceita o UAC.', 'ok');
      esperarElevacao();
      return true;
    } catch (erro) {
      brinde(erro.message, 'erro');
      return false;
    }
  }

  async function esperarElevacao() {
    for (let i = 0; i < 40; i++) {
      await new Promise(function (r) { setTimeout(r, 1000); });
      try {
        const auth = await api('/api/auth');
        if (auth.elevado) {
          brinde('O helper está elevado. A recarregar…', 'ok');
          setTimeout(function () { location.reload(); }, 800);
          return;
        }
      } catch { /* servidor a reiniciar */ }
    }
    brinde('O helper não ficou elevado. Fecha a janela do UAC e tenta de novo.', 'erro');
  }

  // --------------------------------------------------------- proteção

  async function comProtecao(acao) {
    for (let tentativa = 0; tentativa < 2; tentativa++) {
      try {
        return await acao();
      } catch (erro) {
        if (erro.status === 401) {
          const entrou = await pedirSessao();
          if (entrou) continue;
          throw erro;
        }
        if (erro.estado && erro.estado.precisaAdmin) {
          brinde(erro.message, 'erro');
          await oferecerElevacao();
          throw erro;
        }
        throw erro;
      }
    }
    return null;
  }

  // --------------------------------------------------------- estado

  async function atualizarEstado() {
    const dados = await api('/api/estado');
    cache.estado = dados.estado;
    cache.desvio = cache.estado.agora - Date.now();
    return cache.estado;
  }

  function agora() { return new Date(Date.now() + cache.desvio); }

  function doisDigitos(n) { return String(n).padStart(2, '0'); }

  // A elevação é detetada por PowerShell (pode demorar no primeiro arranque);
  // enquanto for desconhecida, a página vai perguntando.
  function sondarElevacao() {
    let tentativas = 0;
    const temporizador = setInterval(async function () {
      tentativas += 1;
      try {
        const atualizado = await atualizarEstado();
        document.dispatchEvent(new CustomEvent('helper:estado', { detail: atualizado }));
        if (atualizado.elevado !== null || tentativas >= 30) clearInterval(temporizador);
      } catch {
        if (tentativas >= 30) clearInterval(temporizador);
      }
    }, 2000);
  }

  function relogio(elementoHora, elementoData) {
    function pintar() {
      const d = agora();
      if (elementoHora) {
        elementoHora.replaceChildren();
        const principal = document.createTextNode(
          doisDigitos(d.getHours()) + ':' + doisDigitos(d.getMinutes()) + ':'
        );
        const segundos = document.createElement('span');
        segundos.className = 'seg';
        segundos.textContent = doisDigitos(d.getSeconds());
        elementoHora.appendChild(principal);
        elementoHora.appendChild(segundos);
      }
      if (elementoData) {
        elementoData.textContent = d.toLocaleDateString('pt-PT', {
          weekday: 'long', day: '2-digit', month: 'long', year: 'numeric'
        });
      }
    }
    pintar();
    setInterval(pintar, 250);
  }

  function atualizarEtiqueta(id, texto, classe) {
    const alvo = document.getElementById(id);
    if (!alvo) return;
    alvo.textContent = texto;
    alvo.className = 'etiqueta' + (classe ? ' ' + classe : '');
  }

  // --------------------------------------------------------- arranque

  document.addEventListener('DOMContentLoaded', async function () {
    try {
      const auth = await carregarAuth();
      await atualizarEstado();
      document.dispatchEvent(new CustomEvent('helper:estado', { detail: cache.estado }));
      if (!auth.configurado) {
        brinde('Ainda não há palavra-passe de administrador. Define-a em “Entrar”.');
      }
      if (auth.elevado === false) {
        brinde('O helper não está elevado: alterações ao sistema vão pedir UAC.');
      }
      if (cache.estado && cache.estado.elevado === null) sondarElevacao();
    } catch (erro) {
      brinde('Não foi possível falar com o servidor do helper: ' + erro.message, 'erro');
    }
  });

  return {
    api: api,
    brinde: brinde,
    modal: modal,
    confirmar: confirmar,
    carregarAuth: carregarAuth,
    pedirSessao: pedirSessao,
    comProtecao: comProtecao,
    atualizarEstado: atualizarEstado,
    sondarElevacao: sondarElevacao,
    estado: function () { return cache.estado; },
    agora: agora,
    relogio: relogio,
    atualizarEtiqueta: atualizarEtiqueta,
    oferecerElevacao: oferecerElevacao
  };
})();
