using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.ServiceProcess;
using System.Text;
using System.Windows.Forms;
using Microsoft.Win32;

/// <summary>
/// helper · time.exe  (sem servidor)
/// Motor das ações do helper.html:
///   time.exe                       registra o protocolo helper://, atualiza estado.js, abre a página
///   time.exe --estado              relê o estado do sistema e reescreve estado.js
///   time.exe --definir HH:MM[:SS] [AAAA-MM-DD]
///   time.exe --ntp                 inicia o w32time (se preciso) e faz w32tm /resync
///   time.exe --fuso "GMT Standard Time"
///   time.exe --listar-fusos        escreve fusos.txt e abre-o
///   time.exe --bios                shutdown /r /fw /t 15
///   time.exe --bios-avancado       shutdown /r /o /t 15
///   time.exe --cancelar            shutdown /a
///   time.exe --registar            (re)registra o protocolo helper://
/// O que exige administrador relança-se a si próprio com UAC.
/// </summary>
internal static class Programa
{
    private const string Versao = "2.1.0";
    private const int EsperaReinicio = 15;

    /// <summary>
    /// Pede confirmação antes de executar um pedido que veio de fora da página
    /// (protocolo helper://, ou seja, potencialmente de qualquer site).
    /// Pôr a false devolve o comportamento antigo.
    /// </summary>
    private const bool ConfirmarPedidosExternos = true;

    [STAThread]
    private static int Main(string[] args)
    {
        try
        {
            return Executar(args);
        }
        catch (Exception erro)
        {
            Aviso("Falha do time.exe:\n\n" + erro.Message);
            return 1;
        }
    }

    // ------------------------------------------------------------ arranque

    private static int Executar(string[] args)
    {
        if (args.Length == 0) return Painel();

        string primeiro = args[0];

        if (primeiro.StartsWith("helper:", StringComparison.OrdinalIgnoreCase))
        {
            return Acao(primeiro, args.Length > 1, true);
        }

        switch (primeiro.ToLowerInvariant())
        {
            case "--painel":
            case "/painel":
                return Painel();

            case "--registar":
                return RegistarProtocolo() ? 0 : 7;

            case "--estado":
                return Estado(false);

            case "--definir":
                if (args.Length < 2)
                {
                    Aviso("Falta a hora.\n\n" + Ajuda());
                    return 2;
                }
                return Acao("helper://definir?hora=" + Uri.EscapeDataString(args[1]) +
                            "&data=" + Uri.EscapeDataString(args.Length > 2 ? args[2] : ""), false, false);

            case "--ntp":
                return Acao("helper://ntp", false, false);

            case "--fuso":
                if (args.Length < 2)
                {
                    Aviso("Falta o identificador do fuso.\n\n" + Ajuda());
                    return 2;
                }
                return Acao("helper://fuso?id=" + Uri.EscapeDataString(args[1]), false, false);

            case "--listar-fusos":
                return ListarFusos();

            case "--bios":
                return Acao("helper://bios", false, false);

            case "--bios-avancado":
                return Acao("helper://bios-avancado", false, false);

            case "--cancelar":
                return Acao("helper://cancelar", false, false);

            default:
                Aviso("Argumento desconhecido: " + primeiro + "\n\n" + Ajuda());
                return 2;
        }
    }

    private static string Ajuda()
    {
        return "helper · time.exe " + Versao + "\n\n" +
               "time.exe                        abre o helper.html\n" +
               "time.exe --estado               relê o sistema e reescreve estado.js\n" +
               "time.exe --definir 18:30 [data]  define a hora\n" +
               "time.exe --ntp                  sincroniza com o servidor NTP\n" +
               "time.exe --fuso \"GMT Standard Time\"\n" +
               "time.exe --listar-fusos         lista os fusos do Windows\n" +
               "time.exe --bios                 reinicia para a UEFI\n" +
               "time.exe --bios-avancado        reinicia para as opções avançadas\n" +
               "time.exe --cancelar             cancela um reinício agendado\n" +
               "time.exe --registar             (re)registra o protocolo helper:";
    }

    // -------------------------------------------------------------- ações

    private static int Acao(string url, bool veioDaPagina, bool externo)
    {
        if (UrlInvalida(url))
        {
            Aviso("Endereço helper:// inválido.\n\n" +
                  "Só são aceites caracteres normais de um endereço (sem aspas nem quebras de linha).");
            return 2;
        }

        string resto = url.Substring("helper:".Length).TrimStart('/');
        int interrogacao = resto.IndexOf('?');
        string nome = (interrogacao >= 0 ? resto.Substring(0, interrogacao) : resto)
            .Trim('/').ToLowerInvariant();
        Dictionary<string, string> parametros = Consulta(
            interrogacao >= 0 ? resto.Substring(interrogacao + 1) : "");

        bool precisaAdmin = nome == "definir" || nome == "ntp" || nome == "fuso" ||
                            nome == "bios" || nome == "bios-avancado" || nome == "cancelar";

        // Qualquer página aberta no browser pode navegar para helper://…: antes de
        // elevar, mostra exatamente o que vai acontecer e exige um "Sim".
        if (externo && precisaAdmin && ConfirmarPedidosExternos && !Confirmar(nome, parametros))
        {
            Aviso("Pedido externo recusado: nada foi alterado.");
            return 6;
        }

        ProtocoloOk = VerificarRegisto();

        if (precisaAdmin && !Elevado)
        {
            if (Elevar(url)) return 0;
            Aviso("Esta ação precisa de administrador e o pedido do Windows (UAC) foi cancelado.");
            return 6;
        }

        switch (nome)
        {
            case "estado":
                return Estado(veioDaPagina);
            case "definir":
                return Definir(parametros);
            case "ntp":
                return Ntp();
            case "fuso":
                return Fuso(parametros);
            case "bios":
                return Reiniciar(true);
            case "bios-avancado":
                return Reiniciar(false);
            case "cancelar":
                return Cancelar();
            case "registar":
                return RegistarProtocolo() ? 0 : 7;
            default:
                Aviso("Ação desconhecida: \"" + nome + "\".");
                return 2;
        }
    }

    /// <summary>Recusa endereços com aspas, controlos ou comprimento absurdo (injeção de argumentos).</summary>
    private static bool UrlInvalida(string url)
    {
        if (string.IsNullOrEmpty(url) || url.Length > 512) return true;
        for (int i = 0; i < url.Length; i++)
        {
            char c = url[i];
            if (c < ' ' || c == '"' || c == '\u007f') return true;
        }
        return false;
    }

    /// <summary>Mostra o efeito exato do pedido e só devolve true com "Sim" explícito.</summary>
    private static bool Confirmar(string nome, Dictionary<string, string> parametros)
    {
        string efeito;
        switch (nome)
        {
            case "definir":
                string quando = Valor(parametros, "data");
                if (quando.Length == 0) quando = "hoje";
                efeito = "mudar a hora do sistema para " + quando + " " + Valor(parametros, "hora");
                break;
            case "ntp":
                efeito = "sincronizar a hora com o servidor NTP (w32time)";
                break;
            case "fuso":
                efeito = "mudar o fuso horário para \"" + Valor(parametros, "id") + "\"";
                break;
            case "bios":
                efeito = "reiniciar o PC para as definições UEFI dentro de " + EsperaReinicio + " segundos";
                break;
            case "bios-avancado":
                efeito = "reiniciar o PC para as opções avançadas dentro de " + EsperaReinicio + " segundos";
                break;
            default:
                efeito = "cancelar um reinício agendado";
                break;
        }

        string texto = "Chegou um pedido externo ao protocolo helper:// — por exemplo, de um site aberto " +
                       "no browser.\n\nVai " + efeito + ".\n\n" +
                       "Aceita só se foste tu que o pediste.";

        return MessageBox.Show(texto, "helper · pedido externo", MessageBoxButtons.YesNo,
            MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) == DialogResult.Yes;
    }

    private static int Painel()
    {
        RegistarProtocolo();
        EscreverEstado();

        if (!File.Exists(Pagina))
        {
            Aviso("Não encontrei o helper.html na pasta:\n" + Pasta);
            return 3;
        }

        Abrir(Pagina);
        return 0;
    }

    private static int Estado(bool mostrarDialogo)
    {
        ProtocoloOk = VerificarRegisto();
        EscreverEstado();
        if (!mostrarDialogo) return 0;

        Aviso("Estado relido para estado.js.\n\n" +
              "Hora: " + DateTime.Now.ToString("dd/MM/yyyy HH:mm:ss") + "\n" +
              "Fuso: " + FusoAtual() + "\n" +
              "Firmware: " + Firmware() + "\n" +
              "Serviço de hora: " + ServicoHora() + "\n" +
              "Elevado: " + (Elevado ? "sim" : "não") + "\n" +
              "Protocolo helper://: " + (ProtocoloOk ? "registado" : "em falta") + "\n\n" +
              "Recarrega a página (F5) para ver os valores.");
        return 0;
    }

    private static int Definir(Dictionary<string, string> parametros)
    {
        string hora = Valor(parametros, "hora");
        string data = Valor(parametros, "data");
        if (hora.Length == 0)
        {
            Aviso("Não recebi a hora a definir.");
            return 2;
        }
        if (data.Length == 0) data = DateTime.Now.ToString("yyyy-MM-dd");

        string texto = data + " " + hora;
        string[] formatos =
        {
            "yyyy-MM-dd H:mm:ss", "yyyy-MM-dd H:mm",
            "yyyy-MM-dd HH:mm:ss", "yyyy-MM-dd HH:mm"
        };

        DateTime quando;
        if (!DateTime.TryParseExact(texto, formatos, CultureInfo.InvariantCulture,
                DateTimeStyles.None, out quando))
        {
            Aviso("Data/hora inválida: \"" + texto + "\".\nUsa data AAAA-MM-DD e hora HH:MM[:SS].");
            return 2;
        }

        if (quando.Year < 2000 || quando.Year > 2100)
        {
            Aviso("Ano fora do intervalo aceite (2000 a 2100).");
            return 2;
        }

        if (!AtivarPrivilegio("SeSystemtimePrivilege"))
        {
            Aviso("O Windows não deu o privilégio de alterar a hora.\n" +
                  "Executa o time.exe como administrador.");
            return 3;
        }

        var tempo = new SYSTEMTIME();
        tempo.wYear = (ushort)quando.Year;
        tempo.wMonth = (ushort)quando.Month;
        tempo.wDay = (ushort)quando.Day;
        tempo.wDayOfWeek = (ushort)quando.DayOfWeek;
        tempo.wHour = (ushort)quando.Hour;
        tempo.wMinute = (ushort)quando.Minute;
        tempo.wSecond = (ushort)quando.Second;
        tempo.wMilliseconds = 0;

        if (!SetLocalTime(ref tempo))
        {
            Aviso("O Windows recusou a alteração da hora (erro " + Marshal.GetLastWin32Error() + ").");
            return 4;
        }

        EscreverEstado();
        Aviso("Hora do sistema definida para " + DateTime.Now.ToString("dd/MM/yyyy HH:mm:ss") + ".");
        return 0;
    }

    private static int Ntp()
    {
        string nota = "";

        try
        {
            var servico = new ServiceController("w32time");
            if (servico.Status != ServiceControllerStatus.Running)
            {
                servico.Start();
                servico.WaitForStatus(ServiceControllerStatus.Running, TimeSpan.FromSeconds(20));
                nota = "Serviço de hora (w32time) iniciado.\n\n";
            }
        }
        catch (Exception erro)
        {
            nota = "Não consegui iniciar o serviço de hora: " + erro.Message + "\n\n";
        }

        int codigo;
        string saida = Executar(FerramentaDoSistema("w32tm.exe"), "/resync", out codigo);
        EscreverEstado();

        Aviso(nota + "w32tm /resync — código " + codigo + "\n\n" + (saida.Length > 0 ? saida : "(sem saída)"));
        return codigo == 0 ? 0 : 5;
    }

    private static int Fuso(Dictionary<string, string> parametros)
    {
        string id = Valor(parametros, "id");
        if (id.Length == 0)
        {
            Aviso("Não recebi o identificador do fuso horário.");
            return 2;
        }

        // O id vem de fora: só aceita um identificador que o próprio Windows lista.
        bool conhecido = false;
        foreach (string[] par in LerFusos())
        {
            if (string.Equals(par[0], id, StringComparison.Ordinal)) { conhecido = true; break; }
        }
        if (!conhecido)
        {
            Aviso("Fuso horário desconhecido: \"" + id + "\".\n" +
                  "Usa time.exe --listar-fusos para ver os identificadores.");
            return 2;
        }

        int codigo;
        string saida = Executar(FerramentaDoSistema("tzutil.exe"), "/s " + Citar(id), out codigo);
        EscreverEstado();

        if (codigo != 0)
        {
            Aviso("tzutil falhou (código " + codigo + "):\n" + saida);
            return 5;
        }

        Aviso("Fuso horário alterado para:\n" + id);
        return 0;
    }

    private static int ListarFusos()
    {
        var linhas = new List<string>();
        foreach (string[] par in LerFusos())
        {
            linhas.Add(par[0] + "\t" + par[1]);
        }

        if (linhas.Count == 0)
        {
            Aviso("Não consegui ler a lista de fusos (tzutil /l).");
            return 5;
        }

        string ficheiro = Path.Combine(Pasta, "fusos.txt");
        linhas.Insert(0, "Identificador\tDescrição");
        try
        {
            File.WriteAllLines(ficheiro, linhas.ToArray(), new UTF8Encoding(true));
            Abrir(ficheiro);
            return 0;
        }
        catch (Exception erro)
        {
            Aviso("Não consegui escrever fusos.txt: " + erro.Message);
            return 5;
        }
    }

    private static int Reiniciar(bool firmware)
    {
        int codigo;
        string saida = Executar(FerramentaDoSistema("shutdown.exe"),
            firmware ? "/r /fw /t " + EsperaReinicio : "/r /o /t " + EsperaReinicio, out codigo);

        if (codigo != 0)
        {
            Aviso((firmware
                    ? "O Windows não conseguiu reiniciar para o firmware (UEFI).\n" +
                      "Em modo Legacy isso é normal: usa as opções avançadas ou a tecla do fabricante.\n\n"
                    : "O Windows não conseguiu agendar o reinício.\n\n") +
                  (saida.Length > 0 ? saida : "código " + codigo));
            return 5;
        }

        Aviso("Reinício agendado para daqui a " + EsperaReinicio + " segundos.\n\n" +
              "Guarda o trabalho em curso. Para cancelar: time.exe --cancelar");
        return 0;
    }

    private static int Cancelar()
    {
        int codigo;
        string saida = Executar(FerramentaDoSistema("shutdown.exe"), "/a", out codigo);

        if (codigo != 0)
        {
            Aviso("Não há nenhum reinício agendado para cancelar.\n\n" +
                  (saida.Length > 0 ? saida : "código " + codigo));
            return 5;
        }

        Aviso("Reinício cancelado.");
        return 0;
    }

    // ------------------------------------------------------ estado / dados

    private static void EscreverEstado()
    {
        var texto = new StringBuilder();
        texto.AppendLine("/* gerado pelo time.exe — este ficheiro pode ser apagado */");
        texto.AppendLine("window.HELPER_ESTADO = {");
        texto.AppendLine("  versao: " + Json(Versao) + ",");
        texto.AppendLine("  gerado: " + Json(DateTime.Now.ToString("yyyy-MM-ddTHH:mm:ss")) + ",");
        texto.AppendLine("  horaLocal: " + Json(DateTime.Now.ToString("yyyy-MM-ddTHH:mm:ss")) + ",");
        texto.AppendLine("  fuso: " + Json(FusoAtual()) + ",");
        texto.AppendLine("  firmware: " + Json(Firmware()) + ",");
        texto.AppendLine("  elevado: " + (Elevado ? "true" : "false") + ",");
        texto.AppendLine("  protocolo: " + (ProtocoloOk ? "true" : "false") + ",");
        texto.AppendLine("  w32time: " + Json(ServicoHora()) + ",");
        texto.AppendLine("  maquina: " + Json(Environment.MachineName) + ",");
        texto.AppendLine("  utilizador: " + Json(Environment.UserName) + ",");

        var fusos = new List<string>();
        foreach (string[] par in LerFusos())
        {
            fusos.Add("{ id: " + Json(par[0]) + ", nome: " + Json(par[1]) + " }");
        }
        texto.AppendLine("  fusos: [" + string.Join(",", fusos.ToArray()) + "]");
        texto.AppendLine("};");

        try
        {
            EscreverSeguro(EstadoJs, texto.ToString(), new UTF8Encoding(false));
        }
        catch { /* pasta só de leitura: a página mostra "sem dados" */ }
    }

    private static string FusoAtual()
    {
        try { return TimeZoneInfo.Local.Id; }
        catch { return "desconhecido"; }
    }

    private static string Firmware()
    {
        string bruto = (Environment.GetEnvironmentVariable("firmware_type") ?? "").Trim();
        if (bruto.Equals("UEFI", StringComparison.OrdinalIgnoreCase)) return "UEFI";
        if (bruto.Equals("Legacy", StringComparison.OrdinalIgnoreCase) ||
            bruto.Equals("Bios", StringComparison.OrdinalIgnoreCase)) return "Legacy";
        return "desconhecido";
    }

    private static string ServicoHora()
    {
        try
        {
            var servico = new ServiceController("w32time");
            switch (servico.Status)
            {
                case ServiceControllerStatus.Running: return "em execução";
                case ServiceControllerStatus.Stopped: return "parado";
                case ServiceControllerStatus.StartPending: return "arranque pendente";
                case ServiceControllerStatus.StopPending: return "paragem pendente";
                case ServiceControllerStatus.Paused: return "em pausa";
                case ServiceControllerStatus.PausePending: return "pausa pendente";
                case ServiceControllerStatus.ContinuePending: return "retoma pendente";
                default: return servico.Status.ToString();
            }
        }
        catch
        {
            return "desconhecido";
        }
    }

    private static List<string[]> LerFusos()
    {
        var resultado = new List<string[]>();
        int codigo;
        string saida = Executar(FerramentaDoSistema("tzutil.exe"), "/l", out codigo);
        if (codigo != 0) return resultado;

        string[] linhas = saida.Replace("\r", "").Split('\n');
        for (int i = 0; i < linhas.Length; i++)
        {
            string atual = linhas[i].Trim().TrimStart('\uFEFF');
            if (atual.Length == 0 || atual[0] != '(') continue;

            int j = i + 1;
            while (j < linhas.Length && linhas[j].Trim().Length == 0) j++;
            if (j >= linhas.Length) break;

            string id = linhas[j].Trim().TrimStart('\uFEFF');
            if (id.Length == 0 || id[0] == '(') continue;

            resultado.Add(new[] { id, atual });
            i = j;
        }
        return resultado;
    }

    private static string Json(string texto)
    {
        if (texto == null) return "null";
        var texto2 = new StringBuilder("\"");
        foreach (char c in texto)
        {
            switch (c)
            {
                case '"': texto2.Append("\\\""); break;
                case '\\': texto2.Append("\\\\"); break;
                case '\n': texto2.Append("\\n"); break;
                case '\r': texto2.Append("\\r"); break;
                case '\t': texto2.Append("\\t"); break;
                default:
                    if (c < ' ') texto2.Append("\\u" + ((int)c).ToString("x4"));
                    else texto2.Append(c);
                    break;
            }
        }
        return texto2.Append('"').ToString();
    }

    /// <summary>
    /// Escreve num temporário e troca o nome no fim, para não seguir links. O time.exe
    /// também corre elevado e a pasta é escrita pelo utilizador: sem isto, um estado.js
    /// deixado como hardlink/symlink levava a uma escrita com privilégios de administrador.
    /// </summary>
    private static void EscreverSeguro(string destino, string conteudo, Encoding codificacao)
    {
        string temporario = Path.Combine(Path.GetDirectoryName(destino),
            Path.GetFileName(destino) + "." + Guid.NewGuid().ToString("N") + ".tmp");

        try
        {
            File.WriteAllText(temporario, conteudo, codificacao);
            try { File.Delete(destino); } catch { }
            File.Move(temporario, destino);
        }
        catch
        {
            try { if (File.Exists(temporario)) File.Delete(temporario); } catch { }
            throw;
        }
    }

    // ------------------------------------------------------------ sistema

    private static string Pasta
    {
        get { return AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\'); }
    }

    /// <summary>
    /// Caminho absoluto de uma ferramenta do Windows. Sem isto, Process.Start procuraria
    /// primeiro na pasta do time.exe, que é escrita pelo utilizador: largar lá um
    /// tzutil.exe (ou shutdown.exe) falso dava execução arbitrária elevada.
    /// </summary>
    private static string FerramentaDoSistema(string nome)
    {
        string windows = Environment.GetFolderPath(Environment.SpecialFolder.Windows);
        string[] candidatos =
        {
            Path.Combine(Environment.SystemDirectory, nome),
            Path.Combine(windows, "System32", nome),
            Path.Combine(windows, "Sysnative", nome),
            Path.Combine(windows, "SysWOW64", nome)
        };

        foreach (string candidato in candidatos)
        {
            if (File.Exists(candidato)) return candidato;
        }
        return Path.Combine(windows, "System32", nome);
    }

    /// <summary>Escapa um argumento segundo as regras de CommandLineToArgvW.</summary>
    private static string Citar(string valor)
    {
        var texto = new StringBuilder("\"");
        int barras = 0;
        foreach (char c in valor)
        {
            if (c == '\\')
            {
                texto.Append('\\');
                barras++;
                continue;
            }
            if (c == '"')
            {
                texto.Append('\\', barras * 2 + 1).Append('"');
                barras = 0;
                continue;
            }
            texto.Append(c);
            barras = 0;
        }
        return texto.Append('\\', barras * 2).Append('"').ToString();
    }

    private static string Pagina
    {
        get { return Path.Combine(Pasta, "helper.html"); }
    }

    private static string EstadoJs
    {
        get { return Path.Combine(Pasta, "estado.js"); }
    }

    private static string CaminhoExe
    {
        get
        {
            try { return Process.GetCurrentProcess().MainModule.FileName; }
            catch { return Path.Combine(Pasta, "time.exe"); }
        }
    }

    private static bool Elevado
    {
        get
        {
            try
            {
                using (var identidade = WindowsIdentity.GetCurrent())
                {
                    return new WindowsPrincipal(identidade).IsInRole(WindowsBuiltInRole.Administrator);
                }
            }
            catch
            {
                return false;
            }
        }
    }

    private static bool Elevar(string url)
    {
        try
        {
            var informacao = new ProcessStartInfo(CaminhoExe, Citar(url));
            informacao.UseShellExecute = true;
            informacao.Verb = "runas";
            informacao.WorkingDirectory = Pasta;
            Process.Start(informacao);
            return true;
        }
        catch
        {
            return false;
        }
    }

    // ------------------------------------------------------- registo helper://

    private static bool ProtocoloOk;

    /// <summary>
    /// Regista o protocolo helper:// em HKCU\Software\Classes\helper.
    /// Muitos antivírus (360 Total Security, por exemplo) bloqueiam a escrita direta
    /// deste valor por processos desconhecidos, mas permitem ao regedit. Por isso:
    /// 1) tenta escrever diretamente; 2) se falhar, importa um .reg com regedit /s;
    /// 3) confirma sempre lendo a chave.
    /// </summary>
    private static bool RegistarProtocolo()
    {
        ProtocoloOk = VerificarRegisto();
        if (ProtocoloOk) return true;

        if (RegistarDireto())
        {
            ProtocoloOk = VerificarRegisto();
            if (ProtocoloOk) return true;
        }

        if (RegistarComRegedit())
        {
            ProtocoloOk = VerificarRegisto();
            if (ProtocoloOk) return true;
        }

        ProtocoloOk = false;
        Aviso("O Windows (ou o antivírus) não deixou registar o protocolo helper://.\n\n" +
              "Se tiveres o 360 Total Security ou outro antivírus:\n" +
              "  1. abre as definições de proteção;\n" +
              "  2. permite este programa (time.exe) ou adiciona a pasta às exceções;\n" +
              "  3. volta a executar o time.exe.\n\n" +
              "Enquanto isso, todas as ações continuam disponíveis pelos comandos:\n" +
              "  time.exe --estado\n" +
              "  time.exe --definir 18:30\n" +
              "  time.exe --ntp\n" +
              "  time.exe --fuso \"GMT Standard Time\"");
        return false;
    }

    private static string ComandoRegisto
    {
        get { return "\"" + CaminhoExe + "\" \"%1\""; }
    }

    private static bool VerificarRegisto()
    {
        try
        {
            using (RegistryKey chave = Registry.CurrentUser.OpenSubKey(@"Software\Classes\helper"))
            {
                if (chave == null) return false;
                string marcar = chave.GetValue("URL Protocol") as string;
                if (marcar == null) return false;

                using (RegistryKey comando = chave.OpenSubKey(@"shell\open\command"))
                {
                    if (comando == null) return false;
                    return string.Equals(comando.GetValue(null) as string, ComandoRegisto,
                        StringComparison.OrdinalIgnoreCase);
                }
            }
        }
        catch
        {
            return false;
        }
    }

    private static bool RegistarDireto()
    {
        try
        {
            using (RegistryKey chave = Registry.CurrentUser.CreateSubKey(@"Software\Classes\helper"))
            {
                if (chave == null) return false;
                chave.SetValue(null, "URL:helper");
                chave.SetValue("URL Protocol", "");
                chave.SetValue("FriendlyTypeName", "helper");

                using (RegistryKey icone = chave.CreateSubKey("DefaultIcon"))
                {
                    if (icone != null) icone.SetValue(null, "\"" + CaminhoExe + "\",0");
                }

                using (RegistryKey comando = chave.CreateSubKey(@"shell\open\command"))
                {
                    if (comando == null) return false;
                    comando.SetValue(null, ComandoRegisto);
                }
            }
            return true;
        }
        catch
        {
            return false;
        }
    }

    /// <summary>Escreve um .reg e importa-o com regedit /s (silencioso, sem UAC).</summary>
    private static bool RegistarComRegedit()
    {
        string ficheiro = Path.Combine(Path.GetTempPath(),
            "helper-registo-" + Guid.NewGuid().ToString("N") + ".reg");
        try
        {
            var texto = new StringBuilder();
            texto.AppendLine("Windows Registry Editor Version 5.00");
            texto.AppendLine();
            texto.AppendLine(@"[HKEY_CURRENT_USER\Software\Classes\helper]");
            texto.AppendLine("@=" + RegValor("URL:helper"));
            texto.AppendLine("\"URL Protocol\"=" + RegValor(""));
            texto.AppendLine("\"FriendlyTypeName\"=" + RegValor("helper"));
            texto.AppendLine();
            texto.AppendLine(@"[HKEY_CURRENT_USER\Software\Classes\helper\DefaultIcon]");
            texto.AppendLine("@=" + RegValor("\"" + CaminhoExe + "\",0"));
            texto.AppendLine();
            texto.AppendLine(@"[HKEY_CURRENT_USER\Software\Classes\helper\shell\open\command]");
            texto.AppendLine("@=" + RegValor(ComandoRegisto));
            texto.AppendLine();

            File.WriteAllText(ficheiro, texto.ToString(), Encoding.Unicode);

            int codigo;
            Executar(FerramentaDoSistema("regedit.exe"), "/s " + Citar(ficheiro), out codigo);
            return codigo == 0;
        }
        catch
        {
            return false;
        }
        finally
        {
            try { if (File.Exists(ficheiro)) File.Delete(ficheiro); } catch { }
        }
    }

    /// <summary>Valor REG_SZ tal como aparece num ficheiro .reg.</summary>
    private static string RegValor(string bruto)
    {
        return "\"" + bruto.Replace("\\", "\\\\").Replace("\"", "\\\"") + "\"";
    }

    private static void Abrir(string caminho)
    {
        try
        {
            Process.Start(new ProcessStartInfo(caminho) { UseShellExecute = true });
        }
        catch (Exception erro)
        {
            Aviso("Não consegui abrir:\n" + caminho + "\n\n" + erro.Message);
        }
    }

    private static string Executar(string ficheiro, string argumentos, out int codigo)
    {
        codigo = -1;
        try
        {
            var informacao = new ProcessStartInfo(ficheiro, argumentos)
            {
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                WorkingDirectory = Environment.SystemDirectory,
                // tzutil/shutdown escrevem na página de código OEM (sem isto, "Pacífico" saía "Pac¡fico")
                StandardOutputEncoding = Encoding.GetEncoding(CultureInfo.CurrentCulture.TextInfo.OEMCodePage),
                StandardErrorEncoding = Encoding.GetEncoding(CultureInfo.CurrentCulture.TextInfo.OEMCodePage)
            };

            using (Process processo = Process.Start(informacao))
            {
                // Ler em paralelo: ReadToEnd() síncrono bloqueava para sempre se a
                // ferramenta ficasse presa (o tempo limite nunca chegava a correr).
                var saida = new StringBuilder();
                var erro = new StringBuilder();
                processo.OutputDataReceived += delegate(object remetente, DataReceivedEventArgs linha)
                {
                    if (linha.Data != null) saida.AppendLine(linha.Data);
                };
                processo.ErrorDataReceived += delegate(object remetente, DataReceivedEventArgs linha)
                {
                    if (linha.Data != null) erro.AppendLine(linha.Data);
                };
                processo.BeginOutputReadLine();
                processo.BeginErrorReadLine();

                if (!processo.WaitForExit(60000))
                {
                    try { processo.Kill(); } catch { }
                    return "tempo esgotado";
                }
                processo.WaitForExit(); // espera pelo fim dos leitores assíncronos

                codigo = processo.ExitCode;
                return (saida.ToString() + erro.ToString()).Trim();
            }
        }
        catch (Exception erro2)
        {
            return erro2.Message;
        }
    }

    private static Dictionary<string, string> Consulta(string bruto)
    {
        var dicionario = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        if (string.IsNullOrEmpty(bruto)) return dicionario;

        foreach (string parte in bruto.Split('&'))
        {
            if (parte.Length == 0) continue;
            int igual = parte.IndexOf('=');
            string chave = igual >= 0 ? parte.Substring(0, igual) : parte;
            string valor = igual >= 0 ? parte.Substring(igual + 1) : "";
            try
            {
                chave = Uri.UnescapeDataString(chave.Replace('+', ' '));
                valor = Uri.UnescapeDataString(valor.Replace('+', ' '));
            }
            catch { }
            dicionario[chave] = valor;
        }
        return dicionario;
    }

    private static string Valor(Dictionary<string, string> dicionario, string chave)
    {
        string valor;
        return dicionario.TryGetValue(chave, out valor) ? valor.Trim() : "";
    }

    private static void Aviso(string texto)
    {
        MessageBox.Show(texto, "helper · time.exe", MessageBoxButtons.OK, MessageBoxIcon.Information);
    }

    // ------------------------------------------------------- interop Win32

    [StructLayout(LayoutKind.Sequential)]
    private struct SYSTEMTIME
    {
        public ushort wYear;
        public ushort wMonth;
        public ushort wDayOfWeek;
        public ushort wDay;
        public ushort wHour;
        public ushort wMinute;
        public ushort wSecond;
        public ushort wMilliseconds;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct LUID
    {
        public uint LowPart;
        public int HighPart;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct LUID_AND_ATTRIBUTES
    {
        public LUID Luid;
        public uint Attributes;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct TOKEN_PRIVILEGES
    {
        public uint PrivilegeCount;
        public LUID_AND_ATTRIBUTES Privilege;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool SetLocalTime(ref SYSTEMTIME tempo);

    [DllImport("kernel32.dll")]
    private static extern IntPtr GetCurrentProcess();

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CloseHandle(IntPtr identificador);

    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern bool OpenProcessToken(IntPtr processo, uint desejado, out IntPtr token);

    [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern bool LookupPrivilegeValue(string sistema, string nome, out LUID luid);

    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern bool AdjustTokenPrivileges(IntPtr token, bool desativarTodos,
        ref TOKEN_PRIVILEGES novo, int tamanho, IntPtr anterior, IntPtr devolvido);

    private static bool AtivarPrivilegio(string nome)
    {
        const uint TOKEN_ADJUST_PRIVILEGES = 0x0020;
        const uint TOKEN_QUERY = 0x0008;
        const uint SE_PRIVILEGE_ENABLED = 0x0002;

        IntPtr token;
        if (!OpenProcessToken(GetCurrentProcess(), TOKEN_ADJUST_PRIVILEGES | TOKEN_QUERY, out token))
        {
            return false;
        }

        try
        {
            LUID luid;
            if (!LookupPrivilegeValue(null, nome, out luid)) return false;

            var novo = new TOKEN_PRIVILEGES();
            novo.PrivilegeCount = 1;
            novo.Privilege = new LUID_AND_ATTRIBUTES();
            novo.Privilege.Luid = luid;
            novo.Privilege.Attributes = SE_PRIVILEGE_ENABLED;

            bool ok = AdjustTokenPrivileges(token, false, ref novo, 0, IntPtr.Zero, IntPtr.Zero);
            return ok && Marshal.GetLastWin32Error() == 0;
        }
        finally
        {
            CloseHandle(token);
        }
    }
}
