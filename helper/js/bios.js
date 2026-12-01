'use strict';

/* helper · página de acesso à BIOS (só administrador) */

(function () {
  const elementos = {};

  function ligar() {
    for (const id of ['firmware', 'firmware-nota', 'elevacao', 'aviso-sessao',
      'conteudo-admin', 'reiniciar-uefi', 'reiniciar-avancado', 'cancelar-reinicio',
      'estado-reinicio', 'saida']) {
      elementos[id] = document.getElementById(id);
    }

    document.addEventListener('helper:estado', function (evento) {
      pintarEstado(evento.detail);
    });
    document.addEventListener('helper:sessao', atualizarBloqueio);

    if (Helper.estado()) pintarEstado(Helper.estado());
    atualizarBloqueio();

    elementos['reiniciar-uefi'].addEventListener('click', async function () {
      const quer = await Helper.confirmar(
        'Reiniciar para o firmware (UEFI)',
        'O computador vai reiniciar daqui a 15 segundos e entrar nas definições UEFI. ' +
          'Guarda todo o trabalho antes de continuar.',
        'Reiniciar',
        true
      );
      if (!quer) return;
      await pedirReinicio('firmware', 'Reinício para o firmware agendado.');
    });

    elementos['reiniciar-avancado'].addEventListener('click', async function () {
      const quer = await Helper.confirmar(
        'Reiniciar para as opções avançadas',
        'O computador vai reiniciar daqui a 15 segundos e mostrar o menu de arranque ' +
          'avançado do Windows.',
        'Reiniciar',
        true
      );
      if (!quer) return;
      await pedirReinicio('avancado', 'Reinício para as opções avançadas agendado.');
    });

    elementos['cancelar-reinicio'].addEventListener('click', async function () {
      elementos.saida.textContent = '';
      try {
        const r = await Helper.comProtecao(function () {
          return Helper.api('/api/bios/cancelar', { metodo: 'POST', corpo: {} });
        });
        if (r) {
          elementos['estado-reinicio'].textContent = 'Reinício cancelado.';
          Helper.brinde('Reinício cancelado.', 'ok');
        }
      } catch (erro) {
        if (erro.status === 401) return;
        if (erro.estado && erro.estado.detalhe) elementos.saida.textContent = erro.estado.detalhe;
        Helper.brinde(erro.message, 'erro');
      }
    });
  }

  async function pedirReinicio(modo, mensagem) {
    elementos.saida.textContent = '';
    try {
      const r = await Helper.comProtecao(function () {
        return Helper.api('/api/bios', { metodo: 'POST', corpo: { modo: modo } });
      });
      if (!r) return;
      elementos['estado-reinicio'].textContent = r.mensagem || mensagem;
      Helper.brinde(mensagem, 'ok');
    } catch (erro) {
      if (erro.status === 401) return;
      if (erro.estado && erro.estado.detalhe) elementos.saida.textContent = erro.estado.detalhe;
      Helper.brinde(erro.message, 'erro');
    }
  }

  async function atualizarBloqueio() {
    let auth;
    try {
      auth = await Helper.carregarAuth();
    } catch {
      return;
    }

    const caixa = elementos['conteudo-admin'];
    caixa.inert = !auth.sessao;
    caixa.classList.toggle('bloqueado', !auth.sessao);

    const aviso = elementos['aviso-sessao'];
    aviso.replaceChildren();
    if (auth.sessao) {
      aviso.className = 'aviso oculto';
      return;
    }

    aviso.className = 'aviso alerta';
    const texto = document.createElement('span');
    texto.textContent = auth.configurado
      ? 'Esta área exige a palavra-passe de administrador. '
      : 'Ainda não há palavra-passe: define uma para desbloquear esta área. ';
    aviso.appendChild(texto);

    const botao = document.createElement('button');
    botao.className = 'botao primario';
    botao.type = 'button';
    botao.textContent = auth.configurado ? 'Entrar' : 'Definir palavra-passe';
    botao.addEventListener('click', async function () {
      botao.disabled = true;
      try {
        const entrou = await Helper.pedirSessao();
        if (entrou) {
          await atualizarBloqueio();
          Helper.brinde('Área de administrador desbloqueada.', 'ok');
        }
      } finally {
        botao.disabled = false;
      }
    });
    aviso.appendChild(document.createTextNode(' '));
    aviso.appendChild(botao);
  }

  function pintarEstado(estado) {
    if (!estado) return;

    const uefi = estado.firmware === 'UEFI';
    Helper.atualizarEtiqueta('firmware', estado.firmware || 'desconhecido', uefi ? 'ok' : 'aviso');
    elementos['firmware-nota'].textContent = uefi
      ? 'O Windows consegue reiniciar diretamente para as definições UEFI.'
      : 'Modo Legacy: usa a tecla do fabricante depois do reinício.';
    elementos.firmware.title = '';

    Helper.atualizarEtiqueta('elevacao',
      estado.elevado === null || estado.elevado === undefined
        ? 'a verificar'
        : (estado.elevado ? 'elevado' : 'sem elevação'),
      estado.elevado === null || estado.elevado === undefined
        ? ''
        : (estado.elevado ? 'ok' : 'aviso'));

    elementos['reiniciar-uefi'].disabled = !uefi;
    elementos['reiniciar-uefi'].title = uefi
      ? ''
      : 'Indisponível em modo Legacy (BIOS).';
  }

  document.addEventListener('DOMContentLoaded', ligar);
})();
