// Abas do painel de envios: Agora / Na fila / Histórico.
const ABAS = [
  { id: 'agora', rotulo: () => 'Agora' },
  { id: 'fila', rotulo: n => (n ? `Na fila · ${n}` : 'Na fila') },
  { id: 'historico', rotulo: () => 'Histórico' },
];

export default function AbasEnvios({ aba, onTrocar, totalFila }) {
  return (
    <div className="envios-abas" role="tablist" aria-label="Envios para o uCondo">
      {ABAS.map(({ id, rotulo }) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={aba === id}
          className={`envios-aba ${aba === id ? 'ativa' : ''}`}
          onClick={() => onTrocar(id)}
        >
          {rotulo(totalFila)}
        </button>
      ))}
    </div>
  );
}
