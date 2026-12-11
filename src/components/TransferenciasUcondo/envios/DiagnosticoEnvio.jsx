const decimal = valor => valor.toLocaleString('pt-BR', {
  minimumFractionDigits: 4, maximumFractionDigits: 4,
});

export default function DiagnosticoEnvio({ diagnostico, resolvidaPor }) {
  if (!diagnostico) return null;
  const { original, atual, erros } = diagnostico;
  const local = [original.unidade, original.linha && `Linha ${original.linha} do relatório`].filter(Boolean).join(' · ');
  return (
    <div className="envios-pausa">
      <p><strong>{original.titulo}</strong></p>
      {local && <p>{local}</p>}
      {original.consumo !== null && <p>Consumo rejeitado {decimal(original.consumo)}</p>}
      {original.leituraEnviada !== null && <p>Leitura enviada {decimal(original.leituraEnviada)}</p>}
      {original.leituraAnterior !== null && (
        <p>Leitura anterior {original.leituraAnteriorEstimada ? 'estimada' : 'confirmada'} {decimal(original.leituraAnterior)}</p>
      )}
      {!resolvidaPor && atual.codigo !== original.codigo && <p>{atual.titulo}</p>}
      {!resolvidaPor && <p>{original.orientacao} {atual.codigo !== original.codigo && atual.orientacao}</p>}
      <details className="envios-detalhe-tecnico">
        <summary>Detalhes das tentativas</summary>
        <p>{atual.original}</p>
        {erros.length > 0 && (
          <ol>
            {erros.map((evento, indice) => <li key={indice}>{evento.instante &&
              new Date(evento.instante).toLocaleString('pt-BR') + ' · '}{evento.original}</li>)}
          </ol>
        )}
      </details>
    </div>
  );
}
