import { computeAvailableCredit, formatCurrency } from '@/lib/accounts'
import { cn } from '@/lib/utils'

// El color de la barra responde a qué tanto de la línea se lleva usado, para que el nivel se lea
// sin tener que fijarse en el número. Los cortes son los de la propia tarjeta, no los del buró:
// hasta 40% va holgado; de ahí al 80% conviene mirarlo; arriba de 80% queda poco margen y es
// donde una compra grande ya no entra. Se usan tokens del tema y no colores sueltos, para que
// sigan al modo claro/oscuro como el resto de la app. El rojo es `--color-alert` y no
// `--destructive`: ese último se aclara en modo oscuro hasta verse coral, además de significar
// "acción destructiva" y no "métrica en riesgo" (RN-352).
const UTILIZACION_MEDIA = 0.4
const UTILIZACION_ALTA = 0.8

function utilizationBarClass(porcentajeUtilizado: number): string {
  if (porcentajeUtilizado >= UTILIZACION_ALTA) return 'bg-alert'
  if (porcentajeUtilizado >= UTILIZACION_MEDIA) return 'bg-warning'
  return 'bg-brand'
}

function computeUtilization(lineaCredito: number, saldoActual: number): number {
  return lineaCredito > 0 ? Math.abs(saldoActual) / lineaCredito : 0
}

// Barra + renglón de "% usado / disponible", compartida entre la card del Dashboard (CreditBalanceCard,
// sobre imagen o degradado) y el detalle de la tarjeta (sobre el fondo de una Card). Lo único que
// cambia entre ambos contextos es el contraste del texto y de la pista, de ahí `tone`: el color de
// la barra y los cortes son los mismos, que es justo lo que no debe divergir entre pantallas.
export function CreditUtilizationBar({
  lineaCredito,
  saldoActual,
  tone = 'surface',
  color,
  className,
}: {
  lineaCredito: number
  saldoActual: number
  tone?: 'surface' | 'overlay'
  /** Color propio de la cuenta. Sustituye al color por nivel de uso; ver la nota de abajo. */
  color?: string
  className?: string
}) {
  const porcentajeUtilizado = computeUtilization(lineaCredito, saldoActual)
  const disponible = computeAvailableCredit(lineaCredito, saldoActual)
  const isOverlay = tone === 'overlay'
  const enRiesgo = porcentajeUtilizado >= UTILIZACION_ALTA

  return (
    <div className={className}>
      <div className={cn('h-1.5 w-full overflow-hidden rounded-full', isOverlay ? 'bg-white/20' : 'bg-muted')}>
        {/* Con `color`, la barra toma el color de la cuenta y deja de señalar el nivel de uso: en el
            detalle de UNA tarjeta la identidad pesa más que la alerta, y el nivel sigue estando en
            el porcentaje, que se pinta de rojo arriba del 80%. En el Dashboard, donde se comparan
            varias tarjetas de un vistazo y ninguna lleva su porcentaje en grande, la barra conserva
            los cortes de color (RN-352). */}
        <div
          className={cn('h-full rounded-full', !color && utilizationBarClass(porcentajeUtilizado))}
          style={{
            width: `${Math.min(porcentajeUtilizado, 1) * 100}%`,
            backgroundColor: color,
          }}
        />
      </div>
      {/* Porcentaje sin decimales, a diferencia del resto del sistema (`formatPercent`, un decimal):
          el dato es de vistazo —"voy como en la mitad"— y el decimal solo alarga el renglón, que
          además comparte con el disponible. Donde el porcentaje se compara contra un objetivo, como
          en Inversiones, se conserva la precisión (RN-352). */}
      <div
        className={cn(
          'mt-1 flex items-center justify-between text-[11px]',
          isOverlay ? 'text-white/70' : 'text-muted-foreground',
        )}
      >
        <span className={cn(color && enRiesgo && 'font-medium text-alert')}>
          {Math.round(porcentajeUtilizado * 100)}% used
        </span>
        <span>{formatCurrency(disponible)} available</span>
      </div>
    </div>
  )
}
