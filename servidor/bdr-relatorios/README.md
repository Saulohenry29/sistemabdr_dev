# Agendador BDR Gestao

Servico: bdr-relatorios.service
Intervalo maximo de consulta: 5 minutos.
Fuso horario: America/Cuiaba.
Configuracao privada: /etc/bdr-relatorios.env

Variaveis necessarias:
SUPABASE_URL
SUPABASE_SECRET_KEY

Instalar primeiro o SQL do agendador.
Validar a conexao e um envio automatico.
Somente depois desativar o cron anterior.

Desativacao do cron:
SELECT cron.alter_job(job_id := 1, active := false);

Reativacao em caso de contingencia:
SELECT cron.alter_job(job_id := 1, active := true);

Confirmar o ID do cron antes de executar.
Parar o servico externo antes da reativacao.

Validado em 18/12/2026:
Envio automatico as 17:00:01.
9 patrimonios, 1 destinatario, sem duplicidade.

Nunca versionar credenciais ou arquivos .env.
