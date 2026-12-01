using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using System.Windows.Forms;

/// <summary>
/// helper · time.exe
/// Lançador do servidor local do helper (js\server.js).
/// - sem argumentos: arranca o Node em segundo plano (se ainda não estiver a correr)
///   e abre o browser em http://127.0.0.1:PORTA/
/// - --parar: termina o servidor que este lançador arrancou (data\servidor.pid)
/// - --reiniciar: ignora o servidor que já esteja a responder e arranca outro
/// </summary>
internal static class Programa
{
    private const int PortaPadrao = 8760;

    [STAThread]
    private static int Main(string[] args)
    {
        try
        {
            string pasta = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
            string servidor = Path.Combine(pasta, "js", "server.js");
            int porta = Porta();
            string url = "http://127.0.0.1:" + porta + "/";
            string modo = args.Length > 0 ? args[0].ToLowerInvariant() : "";

            if (modo == "--parar" || modo == "/parar" || modo == "parar")
            {
                return Parar(pasta);
            }

            if (modo == "--verificar" || modo == "/verificar")
            {
                return Verificar(pasta, servidor, url);
            }

            bool forcar = modo == "--reiniciar" || modo == "/reiniciar";

            if (!forcar && Responde(url))
            {
                Abrir(url);
                return 0;
            }

            if (!File.Exists(servidor))
            {
                Aviso("Não encontrei o servidor do helper:\n" + servidor);
                return 3;
            }

            string node = EncontrarNode();
            if (node == null)
            {
                Aviso("Node.js não encontrado.\n\nInstala o Node.js (>= 18) em nodejs.org " +
                      "ou arranca o helper com iniciar.cmd.");
                return 2;
            }

            var servico = Arrancar(node, pasta, servidor, porta);
            if (servico == null) return 4;

            if (Esperar(url, 30000))
            {
                Abrir(url);
                return 0;
            }

            Aviso("O servidor não respondeu em 30 segundos.\n\nConsola:\n" +
                  LerRegisto(pasta));
            return 5;
        }
        catch (Exception erro)
        {
            Aviso("Falha do time.exe:\n" + erro.Message);
            return 1;
        }
    }

    private static int Porta()
    {
        string env = Environment.GetEnvironmentVariable("PORT");
        int porta;
        if (!string.IsNullOrEmpty(env) && int.TryParse(env, out porta) && porta > 0 && porta < 65536)
        {
            return porta;
        }
        return PortaPadrao;
    }

    private static string EncontrarNode()
    {
        string caminho = Environment.GetEnvironmentVariable("PATH");
        if (!string.IsNullOrEmpty(caminho))
        {
            foreach (string pasta in caminho.Split(';'))
            {
                if (pasta.Trim().Length == 0) continue;
                try
                {
                    string candidato = Path.Combine(pasta.Trim(), "node.exe");
                    if (File.Exists(candidato)) return candidato;
                }
                catch { }
            }
        }

        string[] fixos =
        {
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                         @"Programs\nodejs\node.exe")
        };

        foreach (string fixo in fixos)
        {
            if (File.Exists(fixo)) return fixo;
        }
        return null;
    }

    private static Process Arrancar(string node, string pasta, string servidor, int porta)
    {
        try
        {
            Directory.CreateDirectory(Path.Combine(pasta, "data"));
        }
        catch { }

        var info = new ProcessStartInfo(node, "\"" + servidor + "\"")
        {
            WorkingDirectory = pasta,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8,
            StandardErrorEncoding = Encoding.UTF8
        };
        info.EnvironmentVariables["PORT"] = porta.ToString();
        info.EnvironmentVariables["NODE_OPTIONS"] = "";

        try
        {
            var processo = Process.Start(info);
            if (processo == null) return null;

            try
            {
                File.WriteAllText(Path.Combine(pasta, "data", "servidor.pid"), processo.Id.ToString());
            }
            catch { }

            string registo = Path.Combine(pasta, "data", "servidor.log");
            var escritor = new object();
            DataReceivedEventHandler escrever = (remetente, evento) =>
            {
                if (evento.Data == null) return;
                try
                {
                    lock (escritor)
                    {
                        File.AppendAllText(registo, evento.Data + Environment.NewLine, Encoding.UTF8);
                    }
                }
                catch { }
            };
            processo.OutputDataReceived += escrever;
            processo.ErrorDataReceived += escrever;
            processo.BeginOutputReadLine();
            processo.BeginErrorReadLine();

            return processo;
        }
        catch (Exception erro)
        {
            Aviso("Não foi possível arrancar o Node.js:\n" + erro.Message);
            return null;
        }
    }

    private static bool Responde(string url)
    {
        try
        {
            var pedido = (HttpWebRequest)WebRequest.Create(url + "api/estado");
            pedido.Timeout = 1200;
            pedido.ReadWriteTimeout = 1200;
            pedido.Proxy = null;
            using (var resposta = (HttpWebResponse)pedido.GetResponse())
            using (var leitor = new StreamReader(resposta.GetResponseStream()))
            {
                string corpo = leitor.ReadToEnd();
                return corpo.Contains("\"app\":\"helper\"");
            }
        }
        catch
        {
            return false;
        }
    }

    private static bool Esperar(string url, int limiteMs)
    {
        var relogio = Stopwatch.StartNew();
        while (relogio.ElapsedMilliseconds < limiteMs)
        {
            if (Responde(url)) return true;
            Thread.Sleep(350);
        }
        return false;
    }

    private static void Abrir(string url)
    {
        try
        {
            Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
        }
        catch (Exception erro)
        {
            Aviso("Abre manualmente " + url + "\n\n" + erro.Message);
        }
    }

    private static int Verificar(string pasta, string servidor, string url)
    {
        var texto = new StringBuilder();
        texto.AppendLine("pasta: " + pasta);
        texto.AppendLine("servidor: " + servidor + (File.Exists(servidor) ? "  (existe)" : "  (FALTA)"));
        texto.AppendLine("node: " + (EncontrarNode() ?? "(não encontrado)"));
        texto.AppendLine("url: " + url);
        texto.AppendLine("a responder: " + Responde(url));
        try
        {
            Directory.CreateDirectory(Path.Combine(pasta, "data"));
            File.WriteAllText(Path.Combine(pasta, "data", "verificacao.txt"), texto.ToString(), Encoding.UTF8);
        }
        catch { }
        return 0;
    }

    private static int Parar(string pasta)
    {
        string ficheiro = Path.Combine(pasta, "data", "servidor.pid");
        try
        {
            if (!File.Exists(ficheiro))
            {
                return 0;
            }

            int pid;
            if (!int.TryParse(File.ReadAllText(ficheiro).Trim(), out pid))
            {
                Aviso("O ficheiro data\\servidor.pid está inválido.");
                return 6;
            }

            using (var processo = Process.GetProcessById(pid))
            {
                if (processo.ProcessName.ToLowerInvariant() != "node")
                {
                    Aviso("O processo " + pid + " já não é o Node.js do helper. Nada foi terminado.");
                    return 6;
                }
                processo.Kill();
                processo.WaitForExit(5000);
            }

            File.Delete(ficheiro);
            return 0;
        }
        catch (Exception erro)
        {
            Aviso("Não consegui terminar o servidor:\n" + erro.Message);
            return 6;
        }
    }

    private static string LerRegisto(string pasta)
    {
        try
        {
            string registo = Path.Combine(pasta, "data", "servidor.log");
            if (!File.Exists(registo)) return "(sem registo)";
            string[] linhas = File.ReadAllLines(registo);
            int inicio = Math.Max(0, linhas.Length - 15);
            return string.Join(Environment.NewLine, linhas, inicio, linhas.Length - inicio);
        }
        catch
        {
            return "(sem registo)";
        }
    }

    private static void Aviso(string texto)
    {
        MessageBox.Show(texto, "helper · time.exe", MessageBoxButtons.OK, MessageBoxIcon.Warning);
    }
}
