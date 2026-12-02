import { Fragment, useState } from 'react'
import { HugeiconsIcon } from '@hugeicons/react'
import { ChevronRightIcon, Tick01Icon } from '@hugeicons/core-free-icons'

import { AddMsiPurchaseDialog } from '@/components/accounts/add-msi-purchase-dialog'
import { DeleteMsiPurchaseDialog } from '@/components/accounts/delete-msi-purchase-dialog'
import { SettleMsiPlanDialog } from '@/components/accounts/settle-msi-plan-dialog'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { formatCurrency } from '@/lib/accounts'
import { currentMonthKey, monthKeyLabel } from '@/lib/budgets'
import { computeChargedThrough, computeInstallmentSchedule, type MsiPlan } from '@/lib/msi'
import { cn } from '@/lib/utils'

// Planes a meses sin intereses de una tarjeta (`docs/pdr/msi.md`), con su avance a la fecha de hoy.
// Hermana de CreditCardPaymentScheduleCard: eran un solo componente hasta el 2026-12-02, y se
// separaron porque viven en columnas distintas del detalle — el calendario es una tabla ancha, los
// planes una lista angosta.
export function CreditCardPlansCard({
  accountId,
  plans,
  onChanged,
}: {
  accountId: string
  plans: MsiPlan[]
  onChanged: () => void
}) {
  const [openPlanId, setOpenPlanId] = useState<string | null>(null)
  const mesActual = currentMonthKey()

  const totalComprometido = plans.reduce((sum, plan) => {
    const { monto } = computeChargedThrough(plan, mesActual)
    return sum + (Math.abs(plan.monto) - monto)
  }, 0)

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
        <div>
          <CardTitle>Installment plans (MSI)</CardTitle>
          {/* Lo que queda por cargar de todos los planes. Acompañaba al título del calendario de
              pagos, pero es una medida de los planes y no del calendario; al separarse las cards se
              fue con los suyos. Solo con planes: "Still owed on plans: $0.00" en una tarjeta que
              nunca ha tenido un plan no informa nada. */}
          {plans.length > 0 && (
            <p className="mt-1 text-xs text-muted-foreground">
              Still owed: <span className="font-mono">{formatCurrency(totalComprometido)}</span>
            </p>
          )}
        </div>
        <AddMsiPurchaseDialog accountId={accountId} onCreated={onChanged} />
      </CardHeader>
      <CardContent>
        {plans.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">No installment plans yet.</p>
        ) : (
          <div className="flex flex-col divide-y divide-border">
            {plans.map((plan) => {
              const schedule = computeInstallmentSchedule(plan)
              const { monto: pagado, mensualidades } = computeChargedThrough(plan, mesActual)
              const total = Math.abs(plan.monto)
              const isOpen = openPlanId === plan.id
              const avance = total > 0 ? Math.min(pagado / total, 1) : 0

              return (
                <Fragment key={plan.id}>
                  <div className="flex flex-col gap-2 py-3">
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setOpenPlanId(isOpen ? null : plan.id)}
                        className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      >
                        <HugeiconsIcon
                          icon={ChevronRightIcon}
                          className={cn(
                            'size-4 shrink-0 text-muted-foreground transition-transform',
                            isOpen && 'rotate-90',
                          )}
                        />
                        <span className="truncate text-sm text-card-foreground">{plan.concepto}</span>
                      </button>
                      <div className="flex shrink-0 items-center gap-1">
                        <span className="font-mono text-sm text-card-foreground">
                          {formatCurrency(total)}
                        </span>
                        <SettleMsiPlanDialog plan={plan} onSettled={onChanged} />
                        <AddMsiPurchaseDialog accountId={accountId} plan={plan} onCreated={onChanged} />
                        <DeleteMsiPurchaseDialog
                          transactionId={plan.id}
                          concepto={plan.concepto}
                          monto={total}
                          onDeleted={onChanged}
                        />
                      </div>
                    </div>

                    <div className="flex items-center gap-3 pl-6">
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                        <div
                          className="h-full rounded-full bg-brand"
                          style={{ width: `${avance * 100}%` }}
                        />
                      </div>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {mensualidades} of {plan.meses} · {formatCurrency(pagado)} charged
                      </span>
                    </div>
                  </div>

                  {isOpen && (
                    <div className="pb-3 pl-6">
                      <table className="w-full text-sm">
                        <tbody className="divide-y divide-border">
                          {schedule.map((cuota) => {
                            const isSettled = cuota.status === 'settled'
                            const isCharged = !isSettled && cuota.mes <= mesActual
                            const isCurrent = cuota.mes === mesActual
                            return (
                              <tr key={cuota.index}>
                                <td className="w-8 py-1.5 font-mono text-xs text-muted-foreground">
                                  {cuota.index}
                                </td>
                                <td className="py-1.5 text-xs text-muted-foreground">
                                  {monthKeyLabel(cuota.mes)}
                                </td>
                                <td
                                  className={cn(
                                    'py-1.5 text-right font-mono text-xs',
                                    isCharged ? 'text-card-foreground' : 'text-muted-foreground',
                                  )}
                                >
                                  {formatCurrency(cuota.monto)}
                                </td>
                                <td className="w-24 py-1.5 text-right text-xs">
                                  {isCharged ? (
                                    <span
                                      className={cn(
                                        'inline-flex items-center gap-1',
                                        isCurrent ? 'text-brand' : 'text-muted-foreground',
                                      )}
                                    >
                                      <HugeiconsIcon icon={Tick01Icon} className="size-3.5" />
                                      charged
                                    </span>
                                  ) : isSettled ? (
                                    <span className="text-muted-foreground/60">settled</span>
                                  ) : (
                                    <span className="text-muted-foreground/60">pending</span>
                                  )}
                                </td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </Fragment>
              )
            })}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
