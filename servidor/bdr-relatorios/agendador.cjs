'use strict';

const { createClient } = require(
  '/home/saulo/Atlas/files-api/node_modules/@supabase/supabase-js'
);

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SECRET_KEY;

if (!url || !key) {
  throw new Error('Configuracao Supabase ausente.');
}

const db = createClient(url, key, {
  auth: {
    persistSession: false,
    autoRefreshToken: false
  }
});

const teste = process.argv.includes('--teste');
const intervalo = 300000;

async function consultar(executar) {
  const { data, error } = await db
    .rpc('bdr_relatorios_agendador_externo', {
      p_executar: executar
    })
    .abortSignal(AbortSignal.timeout(60000));

  if (error) {
    throw new Error(error.message);
  }

  return data;
}

async function iniciar() {
  try {
    const dados = await consultar(!teste);

    if (teste) {
      console.log('CONEXAO OK');
      console.log('Modo teste: nenhum envio realizado.');
      console.log('Proximo agendamento:', dados.proximo);
      return;
    }

    if (dados.processados > 0) {
      console.log('Relatorios processados:', dados.processados);
    }

    const espera = dados.proximo
      ? Math.min(
          intervalo,
          Math.max(
            1000,
            Date.parse(dados.proximo) - Date.parse(dados.agora)
          )
        )
      : intervalo;

    setTimeout(iniciar, espera);

  } catch (erro) {
    console.error('Falha no agendador:', erro.message);

    if (teste) {
      process.exitCode = 1;
      return;
    }

    setTimeout(iniciar, 60000);
  }
}

iniciar();
