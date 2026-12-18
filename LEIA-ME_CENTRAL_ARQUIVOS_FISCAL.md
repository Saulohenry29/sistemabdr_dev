# BDR Gestão — Central de Arquivos / Expedição RP

## O que foi entregue

Atualização local da Fase 2, sobre o ZIP atualizado de 18/12/2026. Nenhuma alteração no Git remoto, servidor ou Supabase foi realizada. Nenhum arquivo do módulo Relatórios foi modificado.

- `centralArquivos.js`: motor de objetos imutáveis, SHA-256, gzip quando vantajoso, deduplicação por conteúdo, fsync, reserva de 10% e proteção do HD. Na API Linux, cada operação mantém o descritor do HD aberto para evitar gravação no SSD se houver desmontagem. Dados ficam em `/srv/sathdata/atlas/arquivos/dev/expedicao/empresa-17/objetos/<prefixo-hash>/`. O piloto anterior OWNER permanece compatível, sem migração ou exclusão de arquivos.
- `atlasFiscalArquivos.js`: regras fiscais, parser XML estrito, validação da chave/número/série, rotas autenticadas, registro de intenção, confirmação pós-releitura e auditoria. PDF obrigatório (10 MiB), XML opcional (2 MiB). Não envia conteúdo ou Base64 ao Supabase no novo fluxo.
- `server.js`: instala as rotas fiscais usando a autenticação e o cliente de serviço existentes; elas ficam desativadas por padrão.
- `JS/AtlasRomaneio.js`: prévia/impressão pelo visualizador PDF do navegador, conferência manual ou preenchimento do XML, confirmação explícita, download autorizado, documentos disponíveis após recebimento. Notas antigas continuam usando sua RPC original.
- `JS/expedicao/expedicaoBoot.js`, `expedicao.html`: atualizam referências de cache da tela.
- `service-worker.js`: proteção específica para que documentos fiscais autenticados jamais sejam armazenados no Cache Storage. O frontend exige a confirmação dessa proteção se houver um SW ativo. Não foi publicado no OFICIAL.
- `vendor/sax/`: sax-js 1.6.1, código original e licença, sem dependências nem necessidade de npm install no servidor para este parser.
- `sql/central_arquivos_fiscal.sql`: script separado de instalação, NÃO executado. Não publicar este SQL no repositório público.
- `tests/`: novos testes isolados de API, interface e consulta SQL pós-instalação. O teste HTTP anterior foi ajustado para evitar o aviso de Promise de outro contexto VM sem alterar a autorização do piloto.

## 1. Testar primeiro no VS Code (agora)

1. Faça uma cópia dos arquivos locais que serão substituídos. Extraia o ZIP na raiz do projeto respeitando as pastas. SQL e testes podem permanecer fora de qualquer commit público.
2. Abra PowerShell no terminal do VS Code, na raiz do projeto. Não é necessário executar nenhum SQL ou iniciar servidor remoto.
3. Execute:

```powershell
node --check centralArquivos.js
node --check atlasFiscalArquivos.js
node --check server.js
node --check JS/AtlasRomaneio.js
node --check JS/expedicao/expedicaoBoot.js
node --check service-worker.js
node --test centralArquivos.test.js centralArquivos.http.test.js tests/centralArquivosFiscal.test.js tests/centralArquivosFiscal.frontend.test.js
```

Resultado obtido na preparação: **32 testes aprovados, 0 falhas**. Testes usam Node 24 neste ambiente, Express 5.2.1 e pastas temporárias; o código usa APIs disponíveis no Node 22. Os testes HTTP simulam a autenticação e o comportamento das RPCs, e verificam bytes, deduplicação e falhas reais de I/O no diretório temporário. A raiz de HD ausente também retornou indisponível. Não foi utilizado documento fiscal real.

4. Abra o Live Server na porta 5501 e recarregue (se houver uma atualização do PWA, confirme-a; o DEV/local não deve utilizar um SW antigo quando consultar arquivos). Ainda não será possível liberar NF-e via nova Central no sistema conectado ao banco atual: o banco não possui as novas funções e o servidor não recebeu a atualização. A interface deve bloquear anexos novos quando a Central não estiver habilitada, em vez de recorrer ao armazenamento antigo. A visualização de documentos legados, as regras de dispensa e as demais funções existentes continuam disponíveis.

## 2. Somente após aprovar os testes locais

⚠️ RISCO — O Supabase atual é compartilhado. Não execute SQL agora, não envie ao Git, não reinicie o serviço e não habilite a funcionalidade sem autorização explícita.

A versão do backend no ZIP contém `require('./patrimonioFotos')`, mas o arquivo correspondente não está no ZIP base. Ele existe no servidor segundo o contexto informado. Por isso, a API completa instalada não pôde ser iniciada neste ambiente; foram testadas as rotas fiscais e piloto em Express isolado. Antes de copiar arquivos, comparar o `server.js` real em `/home/saulo/Atlas/files-api` com a versão local e preservar todas as rotas e dependências do serviço. Não copie o frontend, SQL, .git ou node_modules para o servidor. O servidor precisa somente dos arquivos backend correspondentes, incluindo vendor/sax.

A sequência de implantação a aprovar é:
1. Comparar e fazer backup dos arquivos da API e das definições fiscais; preparar um ambiente isolado de teste para o SQL, garantindo a revisão na versão PostgreSQL vigente.
2. Validar o script SQL e as permissões em um banco de teste. O script é transacional, tem lock_timeout e mantém o conteúdo histórico. A consulta `tests/central_arquivos_fiscal_check.sql` é somente leitura e pode ser usada depois da instalação autorizada. Não usar a base conectada para experimentos de DDL.
3. Após autorização e validação, instalar os componentes no serviço DEV com o HD montado em ext4 e a conta do serviço como única escritora. Conferir HTTPS, proxy (limite de corpo superior a 12 MiB e tempo suficiente), proteção de diretórios e backup. A API deve usar o cliente de serviço existente (`SUPABASE_SECRET_KEY`/service role somente no servidor). Não divulgar valor de chave.
4. Após aprovação explícita, a variável de servidor `BDR_ARQUIVOS_FISCAIS_DEV=1` habilita as rotas, e a configuração privada `atlas_private.rp_arquivos_config.habilitado` habilita a vinculação somente no escopo de teste. O SQL de instalação cria o registro desligado; o comando de ativação está comentado ao final. Deixe o piloto genérico OWNER desligado, salvo se for necessário testá-lo.
5. Testar com dados fictícios exclusivamente entre obras 22 e 33, empresa 17: PDF de teste, PDF sem XML com chave estrutural coerente (não usar NF-e real para simulação), PDF mais XML, consulta do destinatário, negação de usuários sem acesso, recebimento e falhas de I/O. Validar as notificações e a saída com os perfis reais autorizados.
6. Só depois estudar e autorizar ampliação para obras reais e produção, com ambiente de armazenamento separado e frontend compatível. Nesta entrega não existe chave de configuração para liberar obras reais. O fluxo legado de obras fora do escopo continua intacto no banco; o novo frontend não envia binários para a RPC antiga.

## 3. Segurança, recuperação e limitações

- O upload usa envelope binário com cabeçalho JSON pequeno e PDF/XML em bytes. Não há base64 no novo fluxo. O XML é validado exclusivamente no Node; o Supabase recebe metadados, chave/numeração e referências.
- O servidor valida usuário e consulta a remessa antes do upload, registra intenção no banco antes da escrita e verifica os documentos antes de pedir a confirmação. A RPC de confirmação é exclusiva do papel service_role e revalida fiscal, empresa, obra, estado e hash do romaneio. O navegador não tem permissão para confirmar referências.
- A operação pendente no banco rastreia referências que poderiam ficar sem vínculo se houver falha após gravação física. Reenviar o mesmo conteúdo/identidade/estado permite reutilizar bytes; um conflito não sobrescreve o documento já vinculado. Intenções pendentes não são removidas automaticamente: precisam de reconciliação antes de qualquer limpeza. Arquivos antigos não são removidos.
- O PDF é verificado por cabeçalho, marcador de fim, tamanho e integridade. Isso não é inspeção integral ou antivírus. O XML processado é conferido estruturalmente (namespace, chave, identificação, número, série e código de protocolo). Não há validação de assinatura digital, correspondência automática PDF↔XML nem consulta oficial à SEFAZ. A confirmação autenticada do fiscal é obrigatória; não substitui conferência fiscal.
- O novo cache não guarda documentos autenticados. Não servir o diretório físico por express.static, proxy ou URL pública. A auditoria registra autorização da entrega, não garante que o usuário concluiu o download. Falhas de banco/HD impedem a entrega/ligação segura. As permissões de leitura e escrita ainda precisam ser provadas com perfis reais e o serviço real.
- Antes de liberar dados empresariais para servidor residencial: aprovação formal, backup externo criptografado (arquivos + metadados, com teste de restauração), política de retenção, antivírus/quarentena, proteção da conta de serviço, atualização de dependências, monitoramento e continuidade de operação. Desativar a criação de novos vínculos não elimina documentos já existentes; manter as rotas de leitura disponíveis se houver vínculos externos.
- O SQL foi revisado contra as funções, constraints, colunas e ACLs consultadas em leitura no Supabase. Não foi executado/compilado num PostgreSQL neste ambiente (sem servidor local). A aplicação real, migração e os testes de autorização/regras do banco são a próxima etapa; 32 testes isolados não equivalem a homologação full-stack.
