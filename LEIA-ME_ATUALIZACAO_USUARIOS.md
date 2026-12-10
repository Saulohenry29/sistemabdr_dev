# BDR Gestão — Usuários e múltiplas obras

Base: atlas_shell_reinicio_limpo(20261208-015552).zip. Pacote incremental; não contém o projeto inteiro nem a pasta .git.

## Instalação segura

**⚠️ RISCO:** a alteração depende do arquivo `sql/atlas_usuarios_multiplas_obras.sql`. O DEV e o oficial consultam o mesmo Supabase. Executar o SQL nesse banco afeta os dois ambientes. Não execute diretamente no oficial sem backup e homologação. Nenhuma alteração foi aplicada ao banco ou ao Git durante a preparação deste pacote.

1. Faça backup do código e das definições/dados do banco. Use uma cópia de homologação do Supabase com acesso seguro configurado, sem usar dados reais desnecessários.
2. Execute o SQL no SQL Editor dessa cópia. O script usa uma transação e interrompe a instalação se os trechos esperados das funções existentes forem diferentes. Se houver erro, não prossiga com os arquivos até revisar a causa.
3. Extraia o ZIP na raiz do projeto local (preservando as subpastas JS, CSS e sql); substitua os arquivos correspondentes. Configure o projeto de homologação para usar o banco de teste. Não teste mutações em produção por engano.
4. Encerre a sessão, entre novamente e atualize a página (Ctrl+F5). O cache foi atualizado. O novo módulo depende das RPCs do SQL; sem elas, as operações afetadas ficam indisponíveis.
5. Valide o checklist antes de publicar no Git ou aplicar a migração no banco oficial.

## Alterações

- Usuários: abas de Dados, Obras de atuação, Permissões, Notificações, Segurança e Histórico; edição em painel, pesquisa e filtros, resumo, alertas de alterações não salvas, cópia controlada de permissões e layout responsivo.
- Obras de atuação: não há escolha de base principal. Os vínculos `usuario_obras` são a referência operacional. `obra_id` e `atlas_usuario_obras` permanecem no banco por compatibilidade. Na criação de usuário, um ID de obra válida é enviado automaticamente para a Edge Function antiga, sem escolha de base na interface; esse ID não define as novas regras de recebimento.
- Expedição: obras extras de consulta não autorizam recebimento nem operação na origem; autorização/separação exigem permissões correspondentes; a solicitação escolhe o destino no carrinho. Confirmação de PED valida a sessão, o vínculo e a permissão no banco; RP preserva o recebimento seguro já existente, inclusive a restrição da própria remessa.
- Notificações: novas remessas em trânsito geram avisos de recebimento no banco para os usuários elegíveis da obra de destino. Não há detecção física de chegada: conferir e confirmar só quando chegar. O encerramento marca avisos de pendência como lidos, sem apagar o histórico. A lógica fiscal de análise e liberação continua existente.
- Histórico: registra alterações futuras de dados, permissões e vínculos, sem senhas nem tokens. Não reconstrói eventos antigos. Alterações de serviço sem identidade de usuário são identificadas como sistema/serviço.
- Cópia de permissões: soma permissões operacionais autorizadas; não copia automaticamente privilégios de administração, fiscal, notificações, obras ou recebimento da própria remessa. A edição continua usando as validações existentes do servidor.
- Não altera senhas, registros atuais de usuários, patrimônios ou agendamentos de relatórios. As permissões e políticas legadas de outros módulos não foram reformuladas; este pacote não é uma auditoria de segurança integral do sistema.

## Testes executados durante a preparação

- Sintaxe dos sete arquivos JavaScript modificados: aprovada (`node --check`).
- Chromium com respostas simuladas do Supabase: cadastro existente, quatro vínculos, inclusão de quinto vínculo e payload, filtro de permissões, cópia controlada, edição de dados, abas Segurança e Histórico, layout móvel.
- Teste local de funções reais da Expedição com dados simulados: quatro destinos válidos; obra extra somente consulta; autorização na origem; rejeição sem permissão ou sem confirmação do banco; origem/destino iguais; remessa patrimonial autorizada e não autorizada; bloqueio sem contexto validado.
- Banco compartilhado consultado somente para conferir estruturas e vínculos. O SQL novo não foi executado. Não houve envio ou recebimento real, teste de concorrência no banco ou validação do fluxo fiscal ponta a ponta.

## Checklist de homologação

- [ ] Abrir cadastro de funcionária com quatro obras, manter e editar vínculos, sem escolher base.
- [ ] Criar usuário com uma obra e com várias obras; testar restrição de delegação e redefinição de senha.
- [ ] Criar PED e RP de teste para cada obra vinculada; conferir lista de recebimento e aviso interno.
- [ ] Confirmar recebimento somente após chegada; conferir ator, data, status, saldo e histórico.
- [ ] Segundo usuário na mesma obra: confirmar que a pendência é encerrada e não há recebimento duplicado.
- [ ] Obra não vinculada e obra extra de consulta: bloquear operação indevida; testar retirada da permissão e vínculo.
- [ ] Testar fiscal, romaneio, NF-e, liberação e solicitante; testar relatórios automáticos existentes.
- [ ] Testar celular, cache, sessão, histórico e permissões de administração.
