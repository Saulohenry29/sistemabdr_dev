# Atualização cumulativa — usuários, obras e permissões fiscais

Arquivos incrementais para a raiz do projeto Atlas. Este ZIP substitui o pacote de múltiplas obras anterior; não contém o projeto inteiro.

## ⚠️ RISCO: banco compartilhado entre DEV e oficial
Nenhum SQL foi aplicado e nenhum Git foi alterado. Faça backup e teste em banco de homologação isolado. Se o SQL de múltiplas obras ainda não foi instalado, execute `sql/atlas_usuarios_multiplas_obras.sql` primeiro. Depois execute `sql/atlas_permissoes_fiscal_delegacao.sql`. Cada script usa transação; se falhar, pare e revise o erro. O novo fluxo depende das RPCs e triggers, portanto instale o SQL antes dos arquivos JS/HTML. Ao extrair, preserve os diretórios. Saia da sessão, entre novamente e atualize (Ctrl+F5).

## O que muda
- MASTER/ADMIN não têm autorização automática por perfil. A edição de permissões só exibe as que o administrador pode conceder, com exceção do OWNER.
- Permissões já existentes de um terceiro fora do alcance do administrador permanecem intactas, ainda que invisíveis. Perfil rápido e seleção em massa respeitam o mesmo limite. O banco já valida concessões; a migração também impede remoções fora do alcance.
- PED: aprovação operacional inicia análise fiscal independente. Fiscal autorizado para a obra decide necessidade de NF-e, registra a nota e libera o transporte após separação. Sem autorização, não há edição fiscal ou tarefa na fila. O sistema mantém o documento de transporte para operação autorizada.
- RP: fila fiscal e sininho respeitam o escopo fiscal do banco; após liberação, o transporte pode continuar na sua fila operacional.
- Avisos fiscais anteriores sem autorização ficam invisíveis, sem apagar históricos. A fila fiscal nova é distribuída no banco. A notificação de chegada continua sendo a pendência em trânsito, não uma confirmação automática de chegada física.
- Múltiplas obras: ver LEIA-ME_ATUALIZACAO_USUARIOS.md. Nenhum ajuste adicional em cadastro de empresa ou relatórios.

## Validação
Sintaxe JS verificada com Node. Estruturas e assinaturas SQL conferidas por leitura no banco atual. Não houve execução da migração, teste real em produção ou homologação ponta a ponta; não é uma auditoria integral de todas as políticas legadas.

## Teste com contas de homologação
1. MASTER sem EXPEDICAO_FISCAL: verificar que a permissão não existe no formulário de criação e edição, nem após selecionar um perfil rápido ou marcar tudo. Confirmar que alterações diretas sem autorização são rejeitadas.
2. OWNER: verificar que continua visualizando e configurando permissões e responsabilidade fiscal.
3. Separador sem fiscal: aprovar e separar pedido; sem pergunta fiscal e sem aviso fiscal para ele. Conferir se a equipe fiscal recebeu o alerta no sino.
4. Fiscal autorizado: abrir aviso, decidir necessidade de NF-e, conferir itens, registrar a nota ou dispensá-la. Confirmar liberação somente após separação.
5. Transportador autorizado, sem fiscal: receber a tarefa operacional após liberação, sem poder alterar decisão ou NF-e. Testar PED e RP.
6. Repetir recebimento em quatro obras vinculadas com a mesma conta, conforme checklist do pacote de múltiplas obras.
7. Verificar relatórios automáticos e demais fluxos existentes antes de publicar.

