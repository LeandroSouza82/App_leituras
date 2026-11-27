import assert from 'node:assert/strict';
import test from 'node:test';
import { criarArquivosOffline, Directory } from '../src/services/arquivosOffline.js';

test('duas contas salvam e recuperam arquivos de mesmo nome em espaços separados', async () => {
  const disco = new Map();
  let perfil = { userId: 'conta-A', legado: true };
  const chave = (directory, path) => directory + ':' + path;
  const arquivos = criarArquivosOffline({
    async writeFile({ directory, path, data, recursive }) {
      assert.equal(recursive, true);
      disco.set(chave(directory, path), data);
    },
    async readFile({ directory, path }) {
      return { data: disco.get(chave(directory, path)) };
    },
    async copy({ directory, from, toDirectory, to }) {
      disco.set(chave(toDirectory, to), disco.get(chave(directory, from)));
    },
    async readdir({ path }) {
      assert.equal(path, '');
      return { files: [{ name: 'Backups' }, { name: 'ContasFastLeituras' }] };
    },
  }, () => perfil);

  const foto = { path: 'Backups/Condominio/Apto101_AGUA.jpg', directory: Directory.Data };
  await arquivos.writeFile({ ...foto, data: 'foto antiga A' });
  perfil = { userId: 'conta-B', legado: false };
  assert.equal((await arquivos.readFile(foto)).data, undefined);
  await arquivos.writeFile({ ...foto, data: 'foto B' });
  await arquivos.copy({ from: foto.path, directory: Directory.Data, to: 'exportacao.jpg', toDirectory: Directory.Cache });
  assert.equal(disco.get(chave(Directory.Cache, 'ContasFastLeituras/conta-B/exportacao.jpg')), 'foto B');
  assert.equal(disco.get(chave(Directory.Data, foto.path)), 'foto antiga A');
  perfil = { userId: 'conta-A', legado: true };
  assert.equal((await arquivos.readFile(foto)).data, 'foto antiga A');
  assert.deepEqual((await arquivos.readdir({ path: '', directory: Directory.Data })).files, [{ name: 'Backups' }]);
  assert.throws(() => arquivos.readFile({ ...foto, path: 'ContasFastLeituras/conta-B/' + foto.path }), /inválido/);
  perfil = { userId: 'conta-B', legado: false };
  assert.equal((await arquivos.readFile(foto)).data, 'foto B');
});

test('arquivos offline exigem conta, diretório do app e caminhos internos relativos', () => {
  let perfil = null;
  const arquivos = criarArquivosOffline({
    readFile: () => assert.fail('O disco não deve ser acessado'),
    rmdir: () => assert.fail('O disco não deve ser alterado'),
  }, () => perfil);
  const opcoes = { path: 'foto.jpg', directory: Directory.Data };
  assert.throws(() => arquivos.readFile(opcoes), /Entre na conta/);
  perfil = { userId: 'conta-B', legado: false };
  for (const path of ['/foto.jpg', '../foto.jpg', 'Backups/../../foto.jpg', '%2e%2e/foto.jpg', 'file:///foto.jpg', 'Backups\\foto.jpg']) {
    assert.throws(() => arquivos.readFile({ ...opcoes, path }), /inválido/);
  }
  assert.throws(() => arquivos.readFile({ path: 'foto.jpg' }), /Diretório offline inválido/);
  assert.throws(() => arquivos.rmdir({ ...opcoes, path: '', recursive: true }), /Informe o caminho/);
});
