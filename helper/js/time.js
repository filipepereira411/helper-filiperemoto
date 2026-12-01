'use strict';

/* helper · página do tempo */

(function () {
  const elementos = {};

  function ligar() {
    for (const id of ['hora', 'data', 'quando', 'aplicar', 'agora', 'sincronizar',
      'consultar', 'fusos', 'aplicar-fuso', 'saida', 'aviso', 'w32time', 'estado-fuso']) {
      elementos[id] = document.getElementById(id);
    }

    Helper.relogio(elementos.hora, elementos.data);
    preencherQuando();

    document.addEventListener('helper:estado', function (evento) {
      pintarEstado(evento.detail);
    });
    document.addEventListener('helper:sessao', function () {
      Helper.atualizarEstado().then(pintarEstado).catch(function () { /* ignorar */ });
      carregarFusos();
    });

    if (Helper.estado()) pintarEstado(Helper.estado());
    carregarFusos();

    elementos.agora.addEventListener('click', preencherQuando);

    elementos.aplicar.addEventListener('click', async function () {
      const valor = lerQuando();
      if (!valor) {
        mostrarAviso('Indica uma data e hora válidas.', 'erro');
        return;
      }

      const legivel = new Date(valor.ano, valor.mes - 1, valor.dia, valor.hora,
        valor.minuto, valor.segundo).toLocaleString('pt-PT');
      const quer = await Helper.confirmar(
        'Alterar a hora do sistema',
        'A hora de ' + legivel + ' substitui a hora atual. Aplicações abertas podem ' +
          'estranhar a mudança.',
        'Aplicar'
      );
      if (!quer) return;

      await executar(function () {
        return Helper.api('/api/tempo', { metodo: 'POST', corpo: valor });
      }, 'Hora do sistema alterada.');
    });

    elementos.sincronizar.addEventListener('click', async function () {
      await executar(function () {
        return Helper.api('/api/ntp', { metodo: 'POST', corpo: {} });
      }, 'Sincronização pedida.');
    });

    elementos.consultar.addEventListener('click', async function () {
      await executar(function () {
        return Helper.api('/api/w32tm');
      }, null, true);
    });

    elementos['aplicar-fuso'].addEventListener('click', async function () {
      const id = elementos.fusos.value;
      if (!id) {
        mostrarAviso('Escolhe um fuso horário.', 'erro');
        return;
      }
      await executar(function () {
        return Helper.api('/api/fuso', { metodo: 'POST', corpo: { id: id } });
      }, 'Fuso horário alterado.');
    });
  }

  function preencherQuando() {
    const d = Helper.agora();
    const dois = function (n) { return String(n).padStart(2, '0'); };
    elementos.quando.value =
      d.getFullYear() + '-' + dois(d.getMonth() + 1) + '-' + dois(d.getDate()) +
      'T' + dois(d.getHours()) + ':' + dois(d.getMinutes()) + ':' + dois(d.getSeconds());
  }

  function lerQuando() {
    const bruto = elementos.quando.value || '';
    const partes = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(bruto);
    if (!partes) return null;
    const valor = {
      ano: Number(partes[1]),
      mes: Number(partes[2]),
      dia: Number(partes[3]),
      hora: Number(partes[4]),
      minuto: Number(partes[5]),
      segundo: partes[6] ? Number(partes[6]) : 0
    };
    const teste = new Date(valor.ano, valor.mes - 1, valor.dia, valor.hora,
      valor.minuto, valor.segundo);
    if (teste.getFullYear() !== valor.ano || teste.getMonth() !== valor.mes - 1 ||
        teste.getDate() !== valor.dia) {
      return null;
    }
    return valor;
  }

  async function executar(acao, mensagem, soLeitura) {
    elementos.saida.textContent = '';
    esconderAviso();
    try {
      const resposta = await Helper.comProtecao(acao);
      if (!resposta) return;
      if (resposta.saida) elementos.saida.textContent = resposta.saida;
      const texto = mensagem || resposta.mensagem;
      if (texto) Helper.brinde(texto, 'ok');
      await Helper.atualizarEstado().then(pintarEstado);
      preencherQuando();
      if (!soLeitura) carregarFusos();
    } catch (erro) {
      if (erro.status === 401) return;
      if (erro.estado && erro.estado.detalhe) elementos.saida.textContent = erro.estado.detalhe;
      mostrarAviso(erro.message, 'erro');
    }
  }

  function mostrarAviso(texto, tipo) {
    elementos.aviso.className = 'aviso' + (tipo ? ' ' + tipo : '');
    elementos.aviso.textContent = texto;
  }

  function esconderAviso() {
    elementos.aviso.className = 'aviso oculto';
    elementos.aviso.textContent = '';
  }

  function pintarEstado(estado) {
    if (!estado) return;
    elementos.w32time.textContent = estado.w32time || '—';
    Helper.atualizarEtiqueta('estado-fuso', estado.fuso || '—',
      estado.w32time === 'em execução' ? 'ok' : 'aviso');
    const opcao = Array.prototype.find.call(elementos.fusos.options, function (o) {
      return o.value === estado.fuso;
    });
    if (opcao && !elementos.fusos.matches(':focus')) elementos.fusos.value = estado.fuso;
  }

  async function carregarFusos() {
    try {
      const dados = await Helper.api('/api/fusos');
      const atual = dados.atual;
      elementos.fusos.replaceChildren();
      (dados.fusos || []).forEach(function (fuso) {
        const opcao = document.createElement('option');
        opcao.value = fuso.id;
        opcao.textContent = fuso.nome + ' — ' + fuso.id;
        elementos.fusos.appendChild(opcao);
      });
      if (atual) elementos.fusos.value = atual;
    } catch {
      elementos.fusos.replaceChildren();
      const opcao = document.createElement('option');
      opcao.value = '';
      opcao.textContent = 'Lista indisponível';
      elementos.fusos.appendChild(opcao);
    }
  }

  document.addEventListener('DOMContentLoaded', ligar);
})();
