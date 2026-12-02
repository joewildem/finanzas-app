import { subDays } from 'date-fns'

import { CreditUtilizationBar } from '@/components/accounts/credit-utilization-bar'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { formatCurrency, type Account } from '@/lib/accounts'
import { formatDate, formatDateShort } from '@/lib/dates'
import { computeCurrentStatementCycle, dueDateFor } from '@/lib/statements'
import { cn } from '@/lib/utils'

// Dato secundario del pie: etiqueta chica arriba, valor abajo. Son los datos que se consultan una
// vez cada varios meses —configuración de la tarjeta, saldo de alta— y por eso van todos juntos al
// final y no mezclados con las cifras de arriba.
function Fact({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={cn('text-sm text-card-foreground', mono && 'font-mono')}>{value}</p>
    </div>
  )
}

// Encabezado de la pantalla de detalle: una sola card a todo el ancho que responde las tres
// preguntas de una tarjeta —cuánto debo, cuánto llevo gastado en el ciclo, cuándo y cuánto pago—
// con la configuración de la tarjeta al pie.
//
// Fueron tres cards separadas (Balance, This cycle, Card details) hasta el 2026-12-02. Se
// integraron porque las tres leían la misma cosa desde ángulos distintos y repartirlas en cards
// obligaba a repetir contexto: el día de corte aparecía en dos de ellas y el gasto mínimo en las
// tres. Aquí el ciclo se enuncia una vez, en el subtítulo, y todo lo demás cuelga de él.
//
// RN-236/RN-237 — el gasto del ciclo en curso por fin con presentación. El cálculo existe desde el
// 2026-09-06 (`use-credit-cards-cycle-spend`) y la regla dejó explícitamente pendiente dónde
// mostrarlo: en la cuadrícula del Dashboard no caben, porque la card tenía que medir igual tuviera
// o no `gasto_minimo_mensual` configurado. Aquí eso no aplica — es el detalle de UNA tarjeta.
export function AccountBalanceCard({
  account,
  gastoCiclo,
}: {
  account: Account
  gastoCiclo: number | undefined
}) {
  const isCredito = account.tipo === 'credito'

  // Los días de corte y pago son obligatorios al capturar una tarjeta, pero el tipo los admite
  // nulos porque `accounts` es compartida con débito y efectivo, donde no aplican.
  const ciclo = isCredito && account.dia_corte != null ? computeCurrentStatementCycle(account.dia_corte) : null
  // El ciclo es un intervalo semiabierto: `toExclusive` es el día del corte que lo cierra, y ese día
  // ya pertenece al periodo siguiente. Para mostrarlo como rango se resta un día, o la etiqueta
  // diría que el periodo incluye un día que no le toca.
  const ultimoDia = ciclo ? subDays(ciclo.toExclusive, 1) : null
  const vence = ciclo && account.dia_pago != null ? dueDateFor(ciclo.toExclusive, account.dia_pago) : null

  const minimo = account.gasto_minimo_mensual
  const tieneMinimo = minimo != null && minimo > 0
  const avanceMinimo = tieneMinimo && gastoCiclo != null ? Math.min(gastoCiclo / minimo, 1) : null
  const cumplido = avanceMinimo === 1

  return (
    <Card>
      <CardHeader>
        <CardTitle>Balance</CardTitle>
        {ciclo && ultimoDia && (
          <p className="mt-1 text-xs text-muted-foreground">
            Current cycle · {formatDateShort(ciclo.from)} – {formatDate(ultimoDia)}
          </p>
        )}
      </CardHeader>
      <CardContent>
        {/* Las tres cifras que se leen a diario, lado a lado y separadas por una línea en lugar de
            por los bordes de tres cards: la deuda, lo gastado en el ciclo y lo que toca pagar. */}
        <div className="grid gap-6 lg:grid-cols-3 lg:gap-0 lg:divide-x lg:divide-border">
          <div className="flex flex-col gap-3 lg:pr-6">
            <div>
              <p className="text-xs text-muted-foreground">
                {isCredito ? 'Current debt' : 'Current balance'}
              </p>
              <p className="font-mono text-3xl text-card-foreground">
                {formatCurrency(account.saldo_actual)}
              </p>
            </div>
            {isCredito && (
              <CreditUtilizationBar
                lineaCredito={account.linea_credito ?? 0}
                saldoActual={account.saldo_actual}
                color={account.color}
              />
            )}
          </div>

          {isCredito && (
            <div className="flex flex-col gap-3 lg:px-6">
              <div>
                <p className="text-xs text-muted-foreground">Spent this cycle</p>
                <p className="font-mono text-3xl text-card-foreground">
                  {gastoCiclo != null ? formatCurrency(gastoCiclo) : '—'}
                </p>
              </div>
              {/* El avance del mínimo va aquí y no con los datos del pie: mide exactamente la cifra
                  que tiene encima. Solo cuando la tarjeta trae un mínimo configurado — es el dato
                  que decide si ya se exentó la anualidad, y sin mínimo no hay contra qué medir. */}
              {tieneMinimo && (
                <div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className={cn('h-full rounded-full', cumplido ? 'bg-success' : 'bg-brand')}
                      style={{ width: `${(avanceMinimo ?? 0) * 100}%` }}
                    />
                  </div>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    {cumplido
                      ? `Minimum spend met · ${formatCurrency(minimo)}`
                      : gastoCiclo != null
                        ? `${formatCurrency(minimo - gastoCiclo)} to minimum spend`
                        : `Minimum spend · ${formatCurrency(minimo)}`}
                  </p>
                </div>
              )}
            </div>
          )}

          {isCredito && vence && (
            <div className="flex flex-col gap-3 lg:pl-6">
              <div>
                <p className="text-xs text-muted-foreground">Payment due</p>
                <p className="text-3xl text-card-foreground">{formatDate(vence)}</p>
              </div>
              {ciclo && (
                <p className="text-[11px] text-muted-foreground">
                  Statement closes {formatDate(ciclo.toExclusive)}
                </p>
              )}
            </div>
          )}
        </div>

        {/* Una sola fila de `sm` en adelante, sean cuatro datos o cinco: con un número fijo de
            columnas, la tarjeta que trae gasto mínimo mandaba el saldo inicial a un segundo renglón
            casi vacío. `grid-flow-col` + `auto-cols-fr` reparte el ancho entre los que haya. En
            móvil se queda en dos columnas, donde cinco no caben. */}
        <div className="mt-6 grid grid-cols-2 gap-4 border-t border-border pt-4 sm:grid-flow-col sm:auto-cols-fr sm:grid-cols-none">
          {isCredito && (
            <>
              <Fact label="Credit limit" value={formatCurrency(account.linea_credito ?? 0)} mono />
              <Fact label="Statement day" value={`Day ${account.dia_corte}`} />
              <Fact label="Payment due day" value={`Day ${account.dia_pago}`} />
              {tieneMinimo && (
                <Fact label="Minimum monthly spend" value={formatCurrency(minimo)} mono />
              )}
            </>
          )}
          {/* El saldo inicial es un dato de alta, no de operación: se captura una vez y no vuelve a
              cambiar salvo por un ajuste. Ocupaba el segundo lugar más prominente de la pantalla y
              en una tarjeta de crédito casi siempre vale $0.00. */}
          <Fact label="Initial balance" value={formatCurrency(account.saldo_inicial)} mono />
        </div>
      </CardContent>
    </Card>
  )
}
