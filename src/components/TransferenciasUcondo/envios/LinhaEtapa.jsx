// Uma linha de etapa do envio: ícone, nome e "x de y".
export default function LinhaEtapa({ Icone, rotulo, valor, estado = 'normal' }) {
  return (
    <div className={`envios-etapa envios-etapa--${estado}`}>
      <Icone size={20} aria-hidden="true" className="envios-etapa-icone" />
      <span className="envios-etapa-rotulo">{rotulo}</span>
      <span className="envios-etapa-valor">{valor}</span>
    </div>
  );
}
