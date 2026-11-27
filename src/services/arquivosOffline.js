import { Directory, Filesystem as dispositivo } from '@capacitor/filesystem';
import { perfilOfflineAtivo } from './armazenamentoOffline.js';

export { Directory, Encoding } from '@capacitor/filesystem';

const PASTA_CONTAS = 'ContasFastLeituras';

function caminhoDaConta(perfil, path = '') {
  const partes = path.split('/');
  if (/[\\:\u0000-\u001f]|%(?:2e|2f|5c)/i.test(path) || path.startsWith('/')
    || partes.some(parte => parte === '.' || parte === '..')
    || partes[0].toLowerCase() === PASTA_CONTAS.toLowerCase()) {
    throw new Error('Caminho de arquivo offline inválido.');
  }
  if (perfil.legado) return path;
  const pasta = PASTA_CONTAS + '/' + perfil.userId;
  return path ? pasta + '/' + path : pasta;
}

export function criarArquivosOffline(arquivos = dispositivo, obterPerfil = perfilOfflineAtivo) {
  const perfilAtual = () => {
    const perfil = obterPerfil();
    if (!perfil) throw new Error('Entre na conta que salvou os arquivos offline.');
    return perfil;
  };

  const caminhos = (perfil, opcoes) => {
    if (![Directory.Data, Directory.Cache].includes(opcoes.directory)) {
      throw new Error('Diretório offline inválido.');
    }
    return { ...opcoes, path: caminhoDaConta(perfil, opcoes.path) };
  };

  const executar = (metodo, opcoes) => {
    if (!opcoes.path) throw new Error('Informe o caminho do arquivo offline.');
    return arquivos[metodo](caminhos(perfilAtual(), opcoes));
  };
  const transferir = (metodo, opcoes) => {
    if (!opcoes.from || !opcoes.to) throw new Error('Informe a origem e o destino do arquivo offline.');
    const perfil = perfilAtual();
    const origem = caminhos(perfil, { directory: opcoes.directory, path: opcoes.from });
    const destino = caminhos(perfil, { directory: opcoes.toDirectory ?? opcoes.directory, path: opcoes.to });
    return arquivos[metodo]({ ...opcoes, from: origem.path, to: destino.path });
  };

  return {
    readFile: opcoes => executar('readFile', opcoes),
    writeFile: opcoes => executar('writeFile', { recursive: true, ...opcoes }),
    downloadFile: opcoes => executar('downloadFile', { recursive: true, ...opcoes }),
    getUri: opcoes => executar('getUri', opcoes),
    stat: opcoes => executar('stat', opcoes),
    mkdir: opcoes => executar('mkdir', { recursive: true, ...opcoes }),
    deleteFile: opcoes => executar('deleteFile', opcoes),
    rmdir: opcoes => executar('rmdir', opcoes),
    copy: opcoes => transferir('copy', opcoes),
    rename: opcoes => transferir('rename', opcoes),
    async readdir(opcoes) {
      const perfil = perfilAtual();
      const resultado = await arquivos.readdir(caminhos(perfil, opcoes));
      if (!perfil.legado || opcoes.path) return resultado;
      return { ...resultado, files: resultado.files.filter(arquivo => (arquivo.name ?? arquivo) !== PASTA_CONTAS) };
    },
  };
}

export const Filesystem = criarArquivosOffline();
