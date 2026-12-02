import { useState } from 'react'
import { HugeiconsIcon } from '@hugeicons/react'
import { ArrowLeft01Icon, ArrowRight01Icon } from '@hugeicons/core-free-icons'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { formatCurrency, type Account, type AccountTransaction } from '@/lib/accounts'
import { currentMonthKey, monthKeyLabel } from '@/lib/budgets'
import { computeInstallmentForMonth, computeInstallmentSchedule, type MsiPlan } from '@/lib/msi'
import { parseDate } from '@/lib/dates'
import { paymentAppliesToMonth, paymentMonthOf } from '@/lib/statements'
import { cn } from '@/lib/utils'

function monthOf(fecha: string): string {
  return fecha.slice(0, 7)
}

// Un cero se escribe como raya, no como "$0.00". En una tabla de doce meses por seis columnas la
// mayoría de las celdas son ceros, y escritos completos pesan lo mismo que las cifras que sí
// importan: la vista se va a los renglones con números, no a los que tienen algo que decir.
function Amount({ valor, className }: { valor: number; className?: string }) {
  if (valor === 0) return <span className="text-muted-foreground/40">—</span>
  return <span className={className}>{formatCurrency(valor)}</span>
}

// Lo que hay que pagarle a la tarjeta en un mes: las compras del periodo (excluyendo las compras a
// MSI, cuyo monto completo no se paga ese mes) más las mensualidades de los planes que corren ese
// mes. Es el mismo desglose que el usuario llevaba a mano en su hoja de cálculo, y cuadra con
// Presupuesto por construcción: ambos parten de la misma exclusión.
//
// El mes de una compra es aquel en que SE PAGA, no aquel en que se hizo (RN-348): con corte el 16 y
// pago el 6, lo gastado del 16 de agosto al 15 de septiembre cierra el 16 de septiembre y se paga el
// 6 de octubre, así que pertenece a octubre. Antes se agrupaba por mes calendario y el usuario veía
// en septiembre un gasto que no le tocaba pagar hasta octubre, que es justo cuando lo paga.
function buildMonthlyStatement(
  movements: AccountTransaction[],
  plans: MsiPlan[],
  mes: string,
  ciclo: { diaCorte: number; diaPago: number } | null,
) {
  // Sin día de corte configurado no hay ciclo que respetar y se cae al mes calendario, que es como
  // funcionaba antes — una tarjeta a medio capturar sigue mostrando algo razonable.
  const mesDeCargo = (fecha: string) =>
    ciclo ? paymentMonthOf(parseDate(fecha), ciclo.diaCorte, ciclo.diaPago) : monthOf(fecha)
  const mesDeAbono = (fecha: string) =>
    ciclo ? paymentAppliesToMonth(parseDate(fecha), ciclo.diaCorte, ciclo.diaPago) : monthOf(fecha)

  // Gastos corrientes y movimientos sin categoría (RN-355): ambos son dinero cargado a la tarjeta
  // que hay que pagar en su corte, y lo único que los distingue es si se clasificó o no. Una
  // `compra_msi` es su propio tipo, así que este filtro ya la deja fuera — su monto no se paga en
  // el mes de la compra, se paga en parcialidades.
  //
  // `-monto` y no `Math.abs`: un movimiento sin categoría puede ir en cualquier dirección, y en
  // valor absoluto una corrección a la baja sumaría deuda en vez de restarla.
  const compras = movements
    .filter((m) => (m.tipo === 'gasto' || m.tipo === 'ajuste') && mesDeCargo(m.fecha) === mes)
    .reduce((sum, m) => sum - m.monto, 0)

  // Lo ya abonado a ese corte. No se captura a mano: un pago a la tarjeta ya se registra como
  // `pago_tarjeta` y no hay ambigüedad sobre a qué corte corresponde (a diferencia de un plan MSI,
  // donde sí la hay y por eso existe `msi_payments`).
  const pagado = movements
    .filter((m) => m.tipo === 'pago_tarjeta' && mesDeAbono(m.fecha) === mes)
    .reduce((sum, m) => sum + Math.abs(m.monto), 0)

  // Se conserva el desglose por plan, no solo la suma: es lo que se muestra al pasar el cursor sobre
  // el total de mensualidades del mes.
  const desglose = plans.flatMap((plan) => {
    const monto = computeInstallmentForMonth(plan, mes) ?? 0
    return monto > 0 ? [{ concepto: plan.concepto, monto }] : []
  })
  const mensualidades = desglose.reduce((sum, entry) => sum + entry.monto, 0)

  const total = compras + mensualidades
  return {
    mes,
    compras,
    mensualidades,
    desglose,
    total,
    pagado,
    // Un sobrepago no deja el pendiente en negativo: se muestra saldado y ya.
    pendiente: Math.max(0, total - pagado),
  }
}

// Calendario de pagos de la tarjeta: doce meses del año elegido, con lo que se debe y lo abonado.
//
// No depende de que haya planes a meses sin intereses. Vivió dentro de la misma sección que los
// planes hasta el 2026-12-02 y dejaba de montarse en una tarjeta sin un solo plan, que era un efecto
// colateral de dónde estaba el corte del componente y no una decisión: una tarjeta sin MSI igual
// tiene compras que vencen en algún corte. Hoy son dos cards hermanas y cada una vive en su columna.
export function CreditCardPaymentScheduleCard({
  account,
  plans,
  movements,
}: {
  account: Account
  plans: MsiPlan[]
  movements: AccountTransaction[]
}) {
  // Ambos días son obligatorios al capturar una tarjeta, pero el tipo los admite nulos porque la
  // tabla `accounts` es compartida con débito y efectivo, donde no aplican.
  const ciclo =
    account.dia_corte != null && account.dia_pago != null
      ? { diaCorte: account.dia_corte, diaPago: account.dia_pago }
      : null
  const mesActual = currentMonthKey()
  const anioActual = Number(mesActual.slice(0, 4))
  const [anio, setAnio] = useState(anioActual)

  // Años navegables: desde el primero con movimientos o parcialidades hasta el último con una
  // parcialidad pendiente — mismo criterio que la gráfica de balance mensual, que solo deja moverse
  // por años que tienen algo que mostrar (RN-232/RN-240).
  const mesesConDatos = [
    ...movements.map((m) =>
      ciclo ? paymentMonthOf(parseDate(m.fecha), ciclo.diaCorte, ciclo.diaPago) : monthOf(m.fecha),
    ),
    ...plans.flatMap((plan) => computeInstallmentSchedule(plan).map((cuota) => cuota.mes)),
  ]
  const anios = mesesConDatos.map((mes) => Number(mes.slice(0, 4)))
  const anioMinimo = Math.min(anioActual, ...anios)
  const anioMaximo = Math.max(anioActual, ...anios)

  // Los doce meses del año elegido, siempre completos — que un mes salga en ceros también es
  // información (ese mes no debes nada).
  const mesesDelAnio = Array.from({ length: 12 }, (_, i) =>
    buildMonthlyStatement(movements, plans, `${anio}-${String(i + 1).padStart(2, '0')}`, ciclo),
  )

  const totalAnual = mesesDelAnio.reduce(
    (acc, entry) => ({
      compras: acc.compras + entry.compras,
      mensualidades: acc.mensualidades + entry.mensualidades,
      total: acc.total + entry.total,
      pagado: acc.pagado + entry.pagado,
      pendiente: acc.pendiente + entry.pendiente,
    }),
    { compras: 0, mensualidades: 0, total: 0, pagado: 0, pendiente: 0 },
  )

  return (
    <TooltipProvider>
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0">
          <CardTitle>Payment schedule</CardTitle>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              variant="outline"
              size="icon-sm"
              disabled={anio <= anioMinimo}
              onClick={() => setAnio(anio - 1)}
              aria-label="Previous year"
            >
              <HugeiconsIcon icon={ArrowLeft01Icon} />
            </Button>
            <span className="text-sm font-medium text-foreground">{anio}</span>
            <Button
              variant="outline"
              size="icon-sm"
              disabled={anio >= anioMaximo}
              onClick={() => setAnio(anio + 1)}
              aria-label="Next year"
            >
              <HugeiconsIcon icon={ArrowRight01Icon} />
            </Button>
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                {/* Encabezado en versalitas y más chico que los datos: es rótulo, no contenido, y
                    antes competía en peso con las cifras de la primera fila. */}
                <tr className="border-b border-border text-[11px] uppercase tracking-wide text-muted-foreground">
                  <th className="py-2 pl-3 text-left font-normal">Month</th>
                  <th className="py-2 text-right font-normal">Purchases</th>
                  <th className="py-2 text-right font-normal">Installments</th>
                  <th className="py-2 text-right font-normal">Total</th>
                  <th className="py-2 text-right font-normal">Paid</th>
                  <th className="py-2 text-right font-normal">Pending</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {mesesDelAnio.map((entry) => {
                  // Tres estados, y cada uno se lee distinto porque se pregunta otra cosa: en un mes
                  // pasado, lo que importa es si quedó algo sin pagar; en el actual, cuánto falta; en
                  // uno futuro, cuánto viene. Antes los doce meses se veían igual salvo por la
                  // opacidad de los vacíos.
                  const isCurrent = entry.mes === mesActual
                  const isPast = entry.mes < mesActual
                  const vacio = entry.total === 0 && entry.pagado === 0
                  // Un mes ya cerrado con pendiente es un adeudo vencido, no un pendiente más.
                  const vencido = isPast && entry.pendiente > 0
                  // Solo el mes en curso se lee en blanco: es el renglón que se está consultando.
                  // Lo cerrado y lo que viene son contexto y van en gris, y de ahí solo se salen dos
                  // cifras — un corte vencido y lo abonado del mes.
                  const cifra = isCurrent ? 'text-foreground' : 'text-muted-foreground'

                  return (
                    <tr
                      key={entry.mes}
                      className={cn('transition-colors hover:bg-muted/40', isCurrent && 'bg-brand/5')}
                    >
                      <td
                        className={cn(
                          // La barra lateral marca el mes actual sin teñir el renglón entero: el
                          // fondo tenue solo no alcanza a verse en una tabla de doce renglones.
                          'border-l-2 py-2.5 pl-3 whitespace-nowrap',
                          isCurrent ? 'border-brand' : 'border-transparent',
                          isCurrent
                            ? 'font-medium text-foreground'
                            : vacio
                              ? 'text-muted-foreground/60'
                              : isPast
                                ? 'text-muted-foreground'
                                : 'text-card-foreground',
                        )}
                      >
                        {monthKeyLabel(entry.mes)}
                      </td>
                      <td className={cn('py-2.5 text-right font-mono', cifra)}>
                        <Amount valor={entry.compras} />
                      </td>
                      <td className={cn('py-2.5 text-right font-mono', cifra)}>
                        {entry.desglose.length === 0 ? (
                          <Amount valor={entry.mensualidades} />
                        ) : (
                          <Tooltip>
                            {/* `underline decoration-dotted` como única señal de que hay algo que
                                  ver: el monto sigue leyéndose igual, pero se distingue de los meses
                                  sin planes, donde no hay nada que desglosar. */}
                            <TooltipTrigger
                              render={
                                <span className="cursor-default underline decoration-dotted underline-offset-4" />
                              }
                            >
                              {formatCurrency(entry.mensualidades)}
                            </TooltipTrigger>
                            <TooltipContent>
                              <div className="flex flex-col gap-1">
                                {entry.desglose.map((linea) => (
                                  <div
                                    key={linea.concepto}
                                    className="flex items-baseline justify-between gap-4"
                                  >
                                    <span className="text-muted-foreground">{linea.concepto}</span>
                                    <span className="font-mono text-popover-foreground">
                                      {formatCurrency(linea.monto)}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            </TooltipContent>
                          </Tooltip>
                        )}
                      </td>
                      {/* Total y Pending son las dos columnas que se consultan; Purchases e
                          Installments son su desglose y van en gris. */}
                      <td className="py-2.5 text-right font-mono">
                        <Amount
                          valor={entry.total}
                          className={cn(isCurrent ? 'font-semibold text-foreground' : cifra)}
                        />
                      </td>
                      {/* Lo abonado sale de los propios movimientos de pago a la tarjeta, no de una
                          captura aparte. En verde solo en el mes en curso: ahí el abono es una
                          acción reciente del usuario y es el dato que va a buscar. En los demás
                          meses es historia y se queda en gris con el resto del renglón. */}
                      <td className="py-2.5 text-right font-mono">
                        <Amount
                          valor={entry.pagado}
                          className={cn(cifra, isCurrent && 'text-success')}
                        />
                      </td>
                      {/* El pendiente es lo único que rompe el gris de un mes cerrado, y solo si
                          quedó algo: un corte vencido. En el mes en curso va en ámbar — no es una
                          falla, es lo que toca pagar. */}
                      <td className="py-2.5 pr-1 text-right font-mono">
                        <Amount
                          valor={entry.pendiente}
                          className={cn(
                            vencido && 'font-medium text-alert',
                            !vencido && isCurrent && 'text-warning',
                            !vencido && !isCurrent && cifra,
                          )}
                        />
                      </td>
                    </tr>
                  )
                })}
              </tbody>
              {/* El año completo al pie, como cualquier tabla con doce renglones de lo mismo: hasta
                  ahora había que sumarlos a mano para saber cuánto cargó la tarjeta en el año. */}
              <tfoot>
                <tr className="border-t-2 border-border">
                  <td className="py-2.5 pl-3 text-xs tracking-wide text-muted-foreground uppercase">
                    {anio} total
                  </td>
                  <td className="py-2.5 text-right font-mono text-muted-foreground">
                    <Amount valor={totalAnual.compras} />
                  </td>
                  <td className="py-2.5 text-right font-mono text-muted-foreground">
                    <Amount valor={totalAnual.mensualidades} />
                  </td>
                  <td className="py-2.5 text-right font-mono">
                    <Amount valor={totalAnual.total} className="font-medium text-card-foreground" />
                  </td>
                  <td className="py-2.5 text-right font-mono">
                    <Amount valor={totalAnual.pagado} className="text-muted-foreground" />
                  </td>
                  <td className="py-2.5 pr-1 text-right font-mono">
                    <Amount valor={totalAnual.pendiente} className="font-medium text-card-foreground" />
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
          <p className="text-xs text-muted-foreground">
            Purchases exclude the full amount of installment purchases — those are counted month by month in
            the Installments column.
          </p>
        </CardContent>
      </Card>
    </TooltipProvider>
  )
}
