# helper

Utilitário local para duas coisas: **entrar na BIOS/UEFI** e **alterar a hora e o fuso do
Windows**. **Não há servidor**: `helper.html` é uma página estática (abre por `file://`) e quem
executa tudo é o `time.exe`, que a própria página invoca pelo protocolo `helper://`.

## Arranque (primeira vez)

```
time.exe            (duplo clique)
```

O `time.exe` faz, por esta ordem: registra o protocolo `helper://`, escreve `estado.js` e abre o
`helper.html` no browser predefinido. A partir daí os botões da página (Alterar hora,
Sincronizar, Fuso, BIOS) funcionam; quando a ação precisa de administrador, o Windows pede **UAC**.

Depois de mudar qualquer coisa, basta recarregar a página (F5): o `estado.js` novo é lido no
arranque da página.

## Página

Uma só página, `helper.html`, com três vistas em separadores (também acessíveis por `#estado`,
`#tempo` e `#bios`):

| Vista | Para quê |
| --- | --- |
| Estado | Hora, fuso do browser, firmware (UEFI/Legacy), `w32time`, elevação, dados do `time.exe`, botão para reler o estado. |
| Tempo | Definir data/hora (`SetLocalTime`), sincronizar por NTP (`w32tm /resync`), mudar fuso (`tzutil /s`). |
| BIOS | Reiniciar para UEFI (`shutdown /r /fw`), opções avançadas (`shutdown /r /o`), cancelar (`shutdown /a`), teclas por fabricante. |

Cada ação mostra o **comando equivalente** (`time.exe --definir …`) com botão “copiar”, para o
caso de o protocolo estar bloqueado ou de se preferir a linha de comandos.

## Estrutura

```
helper/
  time.exe                 motor + lançador (compilado de time.cs)
  time.cs                  código do motor (C# 5, sem dependências)
  construir-time-exe.ps1   recompila o time.exe (csc do .NET Framework)
  helper.html              página única: estado, tempo e bios (CSS + JS inline)
  estado.js                escrito pelo time.exe; lido pela página via <script src>
  README.md                este ficheiro
```

`estado.js` não é editado à mão: contém `window.HELPER_ESTADO` com versão, data de geração, fuso
do Windows, firmware, elevação, estado do `w32time`, se o protocolo está registado, máquina,
utilizador e a lista completa de fusos (`tzutil /l`, 139 entradas). Se for apagado, a página
mostra “sem dados” e explica como o recriar (abrir o `time.exe`).

## Protocolo `helper://`

Chave: `HKCU\Software\Classes\helper`

```
@                              = "URL:helper"
"URL Protocol"                 = ""
"FriendlyTypeName"             = "helper"
DefaultIcon\(default)          = "<pasta>\time.exe",0
shell\open\command\(default)   = "<pasta>\time.exe" "%1"
```

| Endereço | Ação |
| --- | --- |
| `helper://estado` | Relê o sistema e reescreve `estado.js` |
| `helper://definir?data=AAAA-MM-DD&hora=HH:MM:SS` | Define a hora local |
| `helper://ntp` | Inicia o `w32time` se preciso e faz `w32tm /resync` |
| `helper://fuso?id=GMT%20Standard%20Time` | Muda o fuso com `tzutil /s` |
| `helper://bios` | `shutdown /r /fw /t 15` |
| `helper://bios-avancado` | `shutdown /r /o /t 15` |
| `helper://cancelar` | `shutdown /a` |
| `helper://registar` | Volta a registar o protocolo |

O Chrome e o Edge pedem confirmação antes de abrir um endereço externo a partir de uma página
`file://`; é normal, aceita-se uma vez por ação.

## Pedidos externos

Qualquer site aberto no browser pode navegar para `helper://…`. Por isso, quando uma ação que
precisa de administrador chega por esse caminho, o `time.exe` mostra primeiro um diálogo que diz
exatamente o que vai acontecer ("mudar o fuso para …", "reiniciar para a UEFI dentro de 15
segundos") e só continua com **Sim**. Os comandos da linha de comandos não passam por esse
diálogo. Para voltar ao comportamento antigo: `ConfirmarPedidosExternos = false` em `time.cs`.

## Endurecimento (2.1.0)

- `tzutil`, `w32tm`, `shutdown` e `regedit` são chamados por **caminho absoluto** em
  `%WINDIR%\System32`. Sem isto o Windows procurava primeiro na pasta do helper — e essa pasta é
  escrita pelo utilizador, pelo que um `tzutil.exe` falso lá largado corria elevado.
- `estado.js` é escrito num ficheiro temporário e só no fim troca o nome: um `estado.js` deixado
  como hardlink/ligação simbólica não é seguido (evita escrita arbitrária como administrador).
- O `.reg` do fallback do `regedit` é criado em `%TEMP%`, não na pasta do helper.
- `helper://fuso` só aceita identificadores que o próprio Windows lista (`tzutil /l`).
- Endereços com aspas, caracteres de controlo ou mais de 512 caracteres são recusados antes de
  qualquer elevação; os argumentos são citados pelas regras de `CommandLineToArgvW`.
- `Executar` lê a saída em paralelo e mata o processo aos 60 s (antes, um `ReadToEnd` podia ficar
  preso para sempre) e descodifica a página de código OEM, pelo que "Pacífico" aparece com acento.


## Linha de comandos

```
time.exe                          abre a página (e registra o protocolo)
time.exe --estado                 relê o sistema e reescreve estado.js
time.exe --definir 18:30 [data]   define a hora (data por omissão: hoje)
time.exe --ntp                    sincroniza com o servidor NTP
time.exe --fuso "GMT Standard Time"
time.exe --listar-fusos           escreve fusos.txt (139 fusos) e abre-o
time.exe --bios                   reinicia para a UEFI
time.exe --bios-avancado          reinicia para as opções avançadas
time.exe --cancelar               cancela um reinício agendado
time.exe --registar               (re)registra o protocolo helper://
```

Códigos de saída: `0` ok · `2` argumentos inválidos · `3` página em falta ou privilégio de hora
recusado · `4` `SetLocalTime` falhou · `5` comando do sistema falhou · `6` UAC cancelado ·
`7` registo do protocolo falhou.

## Elevação (UAC)

Não há palavra-passe: a proteção é o **UAC** do Windows. Toda a ação que mexe no sistema
(`definir`, `ntp`, `fuso`, `bios`, `bios-avancado`, `cancelar`) relança o `time.exe` com
`Verb = "runas"` e o mesmo endereço `helper://…`, e é essa instância elevada que executa.

## Antivírus e o registo do protocolo

O registo do `helper://` é escrita em `HKCU\Software\Classes`, uma zona que os antivírus
protegem. Neste computador o **360 Total Security** recusa a escrita direta (mesmo elevado) mas
deixa o `regedit` escrever. Por isso o `time.exe` tenta por duas vias e confirma sempre no fim:

1. escrita direta com a API do registo;
2. se falhar, gera `helper-registo.reg` na pasta e importa-o com `regedit.exe /s` (silencioso,
   sem UAC); o ficheiro é apagado depois;
3. lê a chave e confirma `URL Protocol` + `shell\open\command`.

Se as duas vias falharem, aparece um aviso com os passos (permitir o `time.exe` no antivírus) e
todos os comandos continuam disponíveis na linha de comandos. O campo `protocolo` do `estado.js`
diz se o registo está bom.

## Recompilar

```
powershell -ExecutionPolicy Bypass -File construir-time-exe.ps1
```

Usa o `csc.exe` do .NET Framework 4 (`%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe`),
linguagem **C# 5** (sem interpolação de strings, `nameof` nem membros com corpo de expressão) e
liga `System.dll`, `System.Windows.Forms.dll` e `System.ServiceProcess.dll`.

## Notas sobre este computador

- Arranque em **Legacy (BIOS)**: `shutdown /r /fw` não existe neste modo. Usa as “Opções
  avançadas” (ecrã azul → Resolução de problemas → Opções avançadas → Definições de firmware
  UEFI) ou reinicia e prime a tecla do fabricante (Del/F2 na maioria).
- O serviço `w32time` estava parado; “Sincronizar agora” tenta iniciá-lo (precisa de admin).
- Mudar a hora do sistema afeta certificados, ficheiros e aplicações abertas: confirma sempre.
- Se o disco estiver cifrado com BitLocker, o firmware pode pedir a chave de recuperação ao
  arrancar — tem-na à mão antes de reiniciar.
