# helper

Utilitário local para duas coisas: **entrar na BIOS/UEFI** e **alterar a hora e o fuso do Windows**.
Corre só em `127.0.0.1`, sem dependências (só Node.js para o servidor).

## Arranque

```
time.exe            (duplo clique)  -> arranca o servidor e abre http://127.0.0.1:8760/
time.exe --parar    -> termina o servidor arrancado pelo time.exe
time.exe --reiniciar-> ignora a instância que já responde e arranca outra
time.exe --verificar-> escreve data\verificacao.txt (node, servidor, porta, resposta)
```

Alternativa sem exe: `iniciar.cmd` (ou `node js\server.js`).

- Porta: 8760; muda com `set PORT=9000` antes de arrancar.
- O `time.exe` é um lançador nativo compilado de `time.cs`. Depois de alterar `time.cs`:
  `powershell -ExecutionPolicy Bypass -File construir-time-exe.ps1`.

## Páginas

| Página | Para quê |
| --- | --- |
| `index.html` | Estado: hora, fuso, firmware (UEFI/Legacy), elevação, serviço `w32time`. |
| `time.html` | Definir data/hora, sincronizar por NTP (`w32tm /resync`), mudar fuso (`tzutil`). |
| `bios.html` | Área **admin**: reiniciar para UEFI (`shutdown /r /fw`), opções avançadas (`shutdown /r /o`), cancelar, teclas por fabricante. |

## Estrutura

```
helper/
  time.exe                 lançador (compilado de time.cs)
  time.cs                  código do lançador
  construir-time-exe.ps1   recompila o time.exe (csc do .NET Framework)
  iniciar.cmd              arranque alternativo sem exe
  index.html               estado
  time.html                tempo
  bios.html                acesso à BIOS (admin)
  css/helper.css           estilos (única folha)
  js/server.js             servidor HTTP + API (sem dependências)
  js/app.js                código comum (sessão, relógio, avisos)
  js/index.js              lógica da página de estado
  js/time.js               lógica da página do tempo
  js/bios.js               lógica da página da BIOS
  data/                    criado no arranque: admin.json, helper.log, servidor.pid
```

## Segurança

- Palavra-passe de administrador definida no primeiro uso, guardada como `scrypt`
  (sal + resumo) em `data/admin.json`. Nunca é enviada de volta ao browser.
- Sessão em memória (45 min), cookie `HttpOnly` + `SameSite=Strict`.
- Toda a escrita (`POST`) exige cabeçalho `X-Helper: 1` e origem local.
- 6 tentativas de entrada falhadas bloqueiam o IP durante 5 minutos.
- Alterar hora, fuso e reiniciar exigem ainda **elevação** (UAC): a página pede e o
  `time.exe` pode ser reiniciado elevado pelo botão “Elevar agora”.
- `data/`, `js/server.js` e os ficheiros de suporte nunca são servidos ao browser.
- CSP restritiva: sem scripts inline, `onclick=` ou recursos externos.

Repor a palavra-passe: apagar `data/admin.json` e recarregar a página (volta ao ecrã “Definir”).
Terminar sessões todas: reiniciar o servidor (as sessões vivem em memória).

## Notas sobre este computador

- Arranque em **Legacy (BIOS)**, por isso `shutdown /r /fw` não está disponível: usa
  “Opções avançadas” ou a tecla do fabricante.
- O serviço `w32time` estava parado; “Sincronizar agora” tenta iniciá-lo (precisa de admin).
- Mudar a hora do sistema afeta certificados, ficheiros e aplicações abertas: confirma sempre.
