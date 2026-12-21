import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const bundled=await build({stdin:{contents:"export * from './src/services/ucondoTransferService.js'; export { ativarArmazenamentoOffline } from './src/services/armazenamentoOffline.js';",resolveDir:process.cwd()},bundle:true,write:false,platform:'node',format:'esm',plugins:[{
  name:'transfer-fixture',setup(plugin){
    plugin.onResolve({filter:/supabase$|syncService$|offlineQueueStorage$|networkQualityService$/},args=>({path:args.path,namespace:'fixture'}));
    plugin.onLoad({filter:/.*/,namespace:'fixture'},args=>{
      const f='const f=globalThis.__transferFixture;';
      return {contents:f+(/supabase$/.test(args.path)?'export const supabase=f.supabase;export const criarClienteParaToken=()=>f.client;'
        :/syncService$/.test(args.path)?'export const salvarLeituraOffline=async i=>{f.uploads.push(i);return true};export const sincronizarFilaEmBackground=async()=>{};export const readFilaSync=()=>f.pendentes;'
        :/offlineQueueStorage$/.test(args.path)?'export const exigirContaOffline=id=>{id ??= f.user;if(id!==f.user)throw new Error("conta mudou");return id};export const capturarContextoSync=async()=>({client:f.client,assertActive:()=>{}});'
        :'export const temConexaoInternetUtil=async()=>f.online;')};
    });
  },
}]});
async function fixture(){
  const storage=new Map([['fastleituras_offline_owner_v1', 'A']]); globalThis.localStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)};
  globalThis.window={dispatchEvent(){}};
  const f={user:'A',online:false,uploads:[],calls:[],records:[],pendentes:[]};
  f.supabase={auth:{getSession:async()=>({data:{session:{user:{id:f.user},access_token:'fixture'}}})}};
  f.client={from(){const q={select(){return q},eq(){return q},in(){return Promise.resolve({data:f.records})}};return q},rpc:async(name,args)=>{f.calls.push({name,args});return {data:{id:'server-id'}}}};
  globalThis.__transferFixture=f;
  const api=await import('data:text/javascript;base64,'+Buffer.from(bundled.outputFiles[0].text+'\n// '+Math.random()).toString('base64'));
  api.ativarArmazenamentoOffline('A');
  const item={db_id:'reading',leiturista_id:'A',condominio_id:'condo',mes_referencia:'2026-10',unidade_id:'101',servico:'AGUA',condominio_nome:'Condo',leitura_atual:10,photoPath:'backup/photo.jpg'};
  f.input={userId:'A',condominioId:'condo',nome:'Condo',periodo:'2026-10',servicos:['AGUA'],itens:[item]};
  return {f,api,item};
}
test('offline click is durable; AWS is requested only after the photo and exact reading reach the server',async()=>{
  const {f,api,item}=await fixture();api.registrarEnvioUcondo(f.input);
  await api.processarEnviosUcondo('A');assert.equal(f.uploads.length,0);assert.equal(f.calls.length,0);
  f.online=true;await api.processarEnviosUcondo('A');assert.equal(f.uploads.length,1);assert.equal(f.calls.length,0);
  f.records=[{...item,id:item.db_id,foto_url:'https://fixture.test/foto'}];
  f.pendentes=[item];
  await api.processarEnviosUcondo('A');assert.equal(f.calls.length,0,'foto antiga no banco não confirma uma nova captura ainda pendente');
  f.pendentes=[{db_id:'outro-condominio'}];
  await api.processarEnviosUcondo('A');assert.equal(f.calls.length,1);assert.equal(f.calls[0].args.p_condominio_id,'condo');
  await api.processarEnviosUcondo('A');assert.equal(f.calls.length,1);
});
test('a confirmação envia somente a decisão para o trabalho e o aviso exibidos', async () => {
  const { f, api } = await fixture();
  const pedido = { transferencia_id: 'envio-gas', trabalho_id: 'trabalho-gas', criado_em: '2026-12-18T22:00:00Z' };
  await api.responderSubstituicaoUcondo('A', pedido, true);
  assert.deepEqual(f.calls, [{
    name: 'responder_substituicao_app_ucondo',
    args: { p_transferencia_id: pedido.transferencia_id, p_trabalho_id: pedido.trabalho_id,
      p_criado_em: pedido.criado_em, p_aceitar: true },
  }]);
  f.user = 'B';
  await assert.rejects(api.responderSubstituicaoUcondo('A', pedido, true), /Entre novamente/);
  assert.equal(f.calls.length, 1);
});

test('leaving a condo and collecting another does not cancel or replace the first request',async()=>{
  const {f,api}=await fixture();const first=api.registrarEnvioUcondo(f.input);
  const second=api.registrarEnvioUcondo({...f.input,condominioId:'next',itens:[{...f.input.itens[0],db_id:'next',condominio_id:'next'}]});
  assert.notEqual(first.id,second.id);assert.equal(api.registrarEnvioUcondo(f.input).id,first.id);
  f.user='B';f.online=true;await assert.rejects(api.processarEnviosUcondo('A'));assert.equal(f.calls.length,0);
});

test('unidade explicitamente sem medidor envia zero sem foto e mantém a confirmação do servidor', async()=>{
  const {f,api,item}=await fixture();
  const dispensada={...item,sem_medidor:true,leitura_atual:0,photoPath:null};
  f.input.itens=[dispensada];
  api.registrarEnvioUcondo(f.input);
  f.online=true;
  f.records=[{...dispensada,id:dispensada.db_id,foto_url:''}];
  await api.processarEnviosUcondo('A');
  assert.equal(f.uploads[0].sem_medidor,true);
  assert.equal(f.calls.length,1);
  assert.equal(f.calls[0].name,'solicitar_transferencia_ucondo');
});

test('nome original pendente sincroniza no cadastro antes de solicitar a transferência', async()=>{
  const {f,api,item}=await fixture();
  api.registrarEnvioUcondo(f.input);
  globalThis.localStorage.setItem('nome_ucondo_planilha_A_condo','Hamburgo*');
  f.client.from=table=>{
    const q={update(patch){f.nome=patch;return q},select(){return q},eq(){return q},
      in(){return Promise.resolve({data:f.records})},
      then(resolve,reject){return Promise.resolve({data:[{id:'condo'}]}).then(resolve,reject)}};
    return q;
  };
  f.online=true;f.records=[{...item,id:item.db_id,foto_url:'https://fixture.test/foto'}];
  await api.processarEnviosUcondo('A');
  assert.deepEqual(f.nome,{nome_ucondo:'Hamburgo*'});
  assert.equal(globalThis.localStorage.getItem('nome_ucondo_planilha_A_condo'),null);
  assert.equal(f.calls.length,1);
});

test('serviço ENERGIA segue o mesmo fluxo de envio para o robô uCondo sem bloqueio', async()=>{
  const {f,api,item}=await fixture();
  const itemEnergia={...item,db_id:'reading-energia',servico:'ENERGIA'};
  api.registrarEnvioUcondo({...f.input,servicos:['ENERGIA'],itens:[itemEnergia]});
  f.online=true;
  f.records=[{...itemEnergia,id:itemEnergia.db_id,foto_url:'https://fixture.test/foto-energia'}];
  await api.processarEnviosUcondo('A');
  assert.equal(f.calls.length,1);
  assert.equal(f.calls[0].name,'solicitar_transferencia_ucondo');
  assert.deepEqual(f.calls[0].args.p_servicos,['ENERGIA']);
  assert.deepEqual(f.calls[0].args.p_leituras_ids,['reading-energia']);
});

test('condomínio da equipe é enviado pela conta gestora com as leituras do convidado', async()=>{
  const {f,api,item}=await fixture();
  api.registrarEnvioUcondo({...f.input,compartilhado:true});
  // Um nome de planilha pendente no aparelho não pode travar o envio da equipe:
  // o cadastro oficial é da conta gestora.
  globalThis.localStorage.setItem('nome_ucondo_planilha_A_condo','Hamburgo*');
  f.online=true;f.records=[{...item,id:item.db_id,foto_url:'https://fixture.test/foto'}];
  await api.processarEnviosUcondo('A');
  assert.equal(f.calls.length,1);
  assert.equal(f.calls[0].name,'equipe_solicitar_transferencia_ucondo');
  assert.deepEqual(f.calls[0].args.p_leituras_ids,['reading']);
  assert.equal(globalThis.localStorage.getItem('nome_ucondo_planilha_A_condo'),'Hamburgo*');
});

test('condomínio próprio continua usando o envio da própria conta', async()=>{
  const {f,api,item}=await fixture();
  api.registrarEnvioUcondo({...f.input,compartilhado:false});
  f.online=true;f.records=[{...item,id:item.db_id,foto_url:'https://fixture.test/foto'}];
  await api.processarEnviosUcondo('A');
  assert.deepEqual(f.calls.map(c=>c.name),['solicitar_transferencia_ucondo']);
});

test('pedido guardado antes da atualização segue pela conta gestora quando o condomínio é da equipe', async()=>{
  const {f,api,item}=await fixture();
  const pedido=api.registrarEnvioUcondo(f.input);
  // Simula o pedido salvo pela versão anterior, sem a marcação.
  const chave='fastleituras_envios_ucondo_v1_A';
  const antigo=JSON.parse(globalThis.localStorage.getItem(chave)).map(p=>{const {compartilhado,...resto}=p;return resto;});
  globalThis.localStorage.setItem(chave,JSON.stringify(antigo));
  f.client.rpc=async(name,args)=>{f.calls.push({name,args});
    return name==='solicitar_transferencia_ucondo'
      ? {error:{code:'42501',message:'Condomínio não disponível nesta conta.'}}
      : {data:{id:'server-id'}};};
  f.online=true;f.records=[{...item,id:item.db_id,foto_url:'https://fixture.test/foto'}];
  await api.processarEnviosUcondo('A');
  assert.deepEqual(f.calls.map(c=>c.name),['solicitar_transferencia_ucondo','equipe_solicitar_transferencia_ucondo']);
  const salvo=JSON.parse(globalThis.localStorage.getItem(chave)).find(p=>p.id===pedido.id);
  assert.equal(salvo.serverId,'server-id');
  assert.equal(salvo.compartilhado,true);
  assert.equal(salvo.erro,undefined);
});

test('recusa do servidor em condomínio próprio não tenta o envio da equipe', async()=>{
  const {f,api,item}=await fixture();
  api.registrarEnvioUcondo({...f.input,compartilhado:false});
  f.client.rpc=async(name,args)=>{f.calls.push({name,args});return {error:{code:'42501',message:'Condomínio não disponível nesta conta.'}};};
  f.online=true;f.records=[{...item,id:item.db_id,foto_url:'https://fixture.test/foto'}];
  await api.processarEnviosUcondo('A');
  assert.deepEqual(f.calls.map(c=>c.name),['solicitar_transferencia_ucondo']);
});

test('consulta mais de 40 transferências sem esconder um envio ativo antigo', async () => {
  const { f, api } = await fixture();
  const historico = Array.from({ length: 51 }, (_, indice) => ({
    id: 'envio-' + (51 - indice), user_id: 'A',
    created_at: new Date(Date.UTC(2026, 11, 20) - indice * 1000).toISOString(),
    trabalhos_ids: [], status: 'despachada',
  }));
  const ativo = historico.at(-1);
  const consultas = [];
  f.client.rpc = async (name, args) => {
    consultas.push({ name, args });
    if (name === 'central_envios_ucondo') return { data: { ativos: [ativo.id], servidor: { estado: 'ocupado' } } };
    return { data: [] };
  };
  f.client.from = table => {
    const pesquisa = {
      select: () => pesquisa, order: () => pesquisa, eq: () => pesquisa, limit: () => pesquisa,
      or(filtro) { const data = filtro.match(/^created_at\.lt\.([^,]+)/)[1]; pesquisa.data = data; return pesquisa; },
      in(_campo, ids) { pesquisa.ids = ids; return pesquisa; },
      then(resolve, reject) {
        const pagina = pesquisa.ids
          ? table === 'transferencias_ucondo' ? historico.filter(p => pesquisa.ids.includes(p.id)) : []
          : historico.filter(p => !pesquisa.data || p.created_at < pesquisa.data).slice(0, 26);
        return Promise.resolve({ data: pagina }).then(resolve, reject);
      },
    };
    return pesquisa;
  };

  const primeira = await api.consultarEnviosUcondo('A');
  assert.equal(primeira.pedidos.length, 26);
  assert.equal(primeira.pedidos.at(-1).id, ativo.id);
  const segunda = await api.consultarEnviosUcondo('A', { cursor: primeira.cursor });
  assert.equal(segunda.pedidos.length, 25);
  const terceira = await api.consultarEnviosUcondo('A', { cursor: segunda.cursor });
  assert.equal(terceira.pedidos[0].id, ativo.id);
  assert.equal(terceira.cursor, null);
  assert.equal(new Set([...primeira.pedidos, ...segunda.pedidos, ...terceira.pedidos].map(p => p.id)).size, 51);
  assert.equal(consultas.filter(c => c.name === 'central_envios_ucondo').length, 1);
  assert(consultas.every(c => !c.name.includes('retomar') && !c.name.includes('solicitar')));
});
