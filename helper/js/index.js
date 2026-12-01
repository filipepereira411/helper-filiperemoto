'use strict';

/* helper · página de estado */

(function () {
  function ligar() {
    const hora = document.getElementById('hora');
    const data = document.getElementById('data');
    Helper.relogio(hora, data);

    document.addEventListener('helper:estado', function (evento) {
      pintar(evento.detail);
    });
    document.addEventListener('helper:sessao', function () {
      Helper.atualizarEstado().then(pintar).catch(function () { /* sem servidor */ });
    });
    if (Helper.estado()) pintar(Helper.estado());

    const elevar = document.getElementById('elevar');
    elevar.addEventListener('click', async function () {
      elevar.disabled = true;
      try {
        await Helper.comProtecao(function () {
          return Helper.api('/api/elevar', { metodo: 'POST', corpo: {} });
        }).then(function (r) {
          if (r && r.ok) Helper.brinde(r.mensagem, 'ok');
        });
      } catch (erro) {
        if (erro.status !== 401) Helper.brinde(erro.message, 'erro');
      } finally {
        elevar.disabled = false;
      }
    });

    const terminar = document.getElementById('terminar');
    terminar.addEventListener('click', async function () {
      const quer = await Helper.confirmar(
        'Terminar o servidor do helper',
        'As páginas deixam de funcionar até voltares a abrir o time.exe.',
        'Terminar'
      );
      if (!quer) return;
      try {
        await Helper.comProtecao(function () {
          return Helper.api('/api/terminar', { metodo: 'POST', corpo: {} });
        });
        Helper.brinde('Servidor terminado. Podes fechar esta janela.', 'ok');
      } catch (erro) {
        Helper.brinde(erro.message, 'erro');
      }
    });
  }

  function pintar(estado) {
    if (!estado) return;

    document.getElementById('maquina').textContent = estado.maquina || '—';
    document.getElementById('utilizador').textContent = estado.utilizador || '—';
    document.getElementById('fuso').textContent = estado.fuso || '—';
    document.getElementById('fuso-iana').textContent = estado.fusoIANA || '—';
    document.getElementById('node').textContent = estado.node || '—';
    document.getElementById('versao').textContent = estado.versao
      ? 'helper ' + estado.versao
      : '—';
    document.getElementById('endereco').textContent = 'http://127.0.0.1:' + estado.porta;
    document.getElementById('w32time').textContent = estado.w32time || '—';

    const uefi = estado.firmware === 'UEFI';
    Helper.atualizarEtiqueta('firmware', estado.firmware || 'desconhecido',
      uefi ? 'ok' : 'aviso');
    document.getElementById('firmware-nota').textContent = uefi
      ? 'O Windows pode reiniciar diretamente para as definições UEFI.'
      : 'Arranque em modo Legacy: a BIOS abre-se com a tecla do fabricante.';

    const elevado = estado.elevado === true;
    const desconhecido = estado.elevado === null || estado.elevado === undefined;
    Helper.atualizarEtiqueta('elevacao',
      desconhecido ? 'a verificar' : (elevado ? 'elevado' : 'sem elevação'),
      desconhecido ? '' : (elevado ? 'ok' : 'aviso'));
    document.getElementById('elevacao-nota').textContent = desconhecido
      ? 'A confirmar com o Windows…'
      : (elevado
        ? 'Pode alterar a hora e reiniciar para o firmware.'
        : 'Alterações ao sistema vão pedir confirmação do UAC.');

    document.getElementById('elevar').disabled = elevado;
    document.getElementById('elevar').textContent = elevado ? 'Já elevado' : 'Elevar agora';

    const avisoFirmware = document.getElementById('aviso-firmware');
    if (uefi) {
      avisoFirmware.classList.add('oculto');
    } else {
      avisoFirmware.classList.remove('oculto');
      avisoFirmware.textContent =
        'Este computador arranca em modo Legacy (BIOS). O botão “reiniciar para UEFI” ' +
        'não existe neste modo: reinicia o PC e prime a tecla do fabricante ' +
        '(ver a página BIOS).';
    }

    const avisoElevacao = document.getElementById('aviso-elevacao');
    if (estado.elevado !== false) {
      avisoElevacao.classList.add('oculto');
    } else {
      avisoElevacao.classList.remove('oculto');
      avisoElevacao.textContent =
        'O servidor do helper está a correr sem privilégios de administrador. ' +
        'A alteração da hora e o reinício para a BIOS pedem elevação (UAC).';
    }

    const avisoServico = document.getElementById('aviso-servico');
    if (estado.w32time === 'em execução') {
      avisoServico.classList.add('oculto');
    } else {
      avisoServico.classList.remove('oculto');
      avisoServico.textContent =
        'O serviço de hora do Windows (w32time) está ' + (estado.w32time || 'desconhecido') +
        '. A sincronização por NTP vai tentar iniciá-lo.';
    }
  }

  document.addEventListener('DOMContentLoaded', ligar);
})();
