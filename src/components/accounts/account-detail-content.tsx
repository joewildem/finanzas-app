import { useState } from 'react'
import { SearchRemoveIcon } from '@hugeicons/core-free-icons'

import { AccountAvatar } from '@/components/accounts/account-avatar'
import { AccountBalanceCard } from '@/components/accounts/account-balance-card'
import { AccountFormDialog } from '@/components/accounts/account-form-dialog'
import { AdjustBalanceDialog } from '@/components/accounts/adjust-balance-dialog'
import { ArchiveAccountDialog } from '@/components/accounts/archive-account-dialog'
import { EmptyState } from '@/components/empty-state'
import { Badge } from '@/components/ui/badge'
import { Button, buttonVariants } from '@/components/ui/button'
import { CreditCardPaymentScheduleCard } from '@/components/accounts/credit-card-payment-schedule-card'
import { CreditCardPlansCard } from '@/components/accounts/credit-card-plans-card'
import { MovementAmount } from '@/components/movement-amount'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { useAccount } from '@/hooks/use-account'
import { useCreditCardsCycleSpend } from '@/hooks/use-credit-cards-cycle-spend'
import { useMsiPlans } from '@/hooks/use-msi-plans'
import { ACCOUNT_TYPE_LABELS, type AccountTransaction } from '@/lib/accounts'
import { formatDate } from '@/lib/dates'
import { supabase } from '@/lib/supabase'

function MovementHistoryCard({ movements }: { movements: AccountTransaction[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Movement history</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col">
        {movements.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">No movements yet.</p>
        ) : (
          <div className="flex flex-col divide-y divide-border">
            {movements.map((movement) => (
              <div key={movement.id} className="flex items-center gap-3 py-3">
                {/* Columna de fecha de ancho fijo, como el listado de Transacciones: antes la fecha
                    iba debajo del concepto y no se podía recorrer la lista por fecha sin leer
                    renglón por renglón. */}
                <p className="w-24 shrink-0 text-xs text-muted-foreground">
                  {formatDate(movement.fecha)}
                </p>
                <p className="min-w-0 flex-1 truncate text-sm text-card-foreground">
                  {movement.concepto}
                </p>
                <MovementAmount monto={movement.monto} className="w-28 shrink-0 text-right" />
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

// Contenido de detalle de cuenta (CU-003) — compartido entre la página de Settings
// (settings-layout.tsx, con el menú lateral) y la vista de solo-detalle enlazada desde las cards del
// Dashboard (dashboard/account-detail-page.tsx, sin ese menú, con botón "Back" propio). Cada página
// solo aporta su propio "chrome" alrededor de este componente.
export function AccountDetailContent({ accountId }: { accountId: string | undefined }) {
  const { account, movements, refetch } = useAccount(accountId)
  // Incluye las de tarjetas archivadas (RN-359): esta pantalla está acotada a una cuenta, y si el
  // usuario navegó a una archivada es justamente para ver lo que tiene. Donde se esconden es en las
  // vistas que agregan varias tarjetas — Presupuesto y el indicador de pago del Dashboard.
  const { plans: msiPlans, refetch: refetchMsiPlans } = useMsiPlans({ includeArchivedAccounts: true })
  // RN-237: el gasto del ciclo en curso. El hook recibe un arreglo porque en el Dashboard sirve a
  // varias tarjetas a la vez; aquí se le pasa esta sola. Va antes de los returns tempranos porque un
  // hook no puede quedar detrás de una condición.
  const creditAccountsForCycle = account?.tipo === 'credito' ? [account] : []
  const { spendByAccount } = useCreditCardsCycleSpend(creditAccountsForCycle)
  const [editOpen, setEditOpen] = useState(false)

  if (account === undefined) {
    return <p className="text-sm text-muted-foreground">Loading…</p>
  }

  if (account === null) {
    return <EmptyState icon={SearchRemoveIcon} title="Account not found" />
  }

  async function handleReactivate() {
    if (!accountId) return
    await supabase.from('accounts').update({ status: 'active' }).eq('id', accountId).eq('status', 'archived')
    refetch()
  }

  const isCredito = account.tipo === 'credito'
  const gastoCiclo = spendByAccount?.[account.id]?.gasto_ciclo_actual

  // MSI (`docs/pdr/msi.md`) — planes de esta tarjeta, recientes primero (useMsiPlans ya ordena por
  // fecha desc), con su estatus a la fecha de hoy.
  const accountMsiPlans = (msiPlans ?? []).filter((plan) => plan.accountId === account.id)

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <AccountAvatar account={account} className="h-12" />
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-2xl font-medium text-foreground">{account.nombre}</h1>
              {account.excluir_de_stats && <Badge variant="secondary">Excluded from stats</Badge>}
              {account.status === 'archived' && <Badge variant="secondary">Archived</Badge>}
            </div>
            <p className="text-sm text-muted-foreground">{ACCOUNT_TYPE_LABELS[account.tipo]}</p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={() => setEditOpen(true)}>
            Edit
          </Button>
          {account.status === 'active' ? (
            <>
              <AdjustBalanceDialog
                accountId={account.id}
                currentBalance={account.saldo_actual}
                onAdjusted={refetch}
              />
              <ArchiveAccountDialog accountId={account.id} onArchived={refetch} />
            </>
          ) : (
            <button onClick={handleReactivate} className={buttonVariants({ variant: 'outline' })}>
              Reactivate
            </button>
          )}
        </div>
      </div>

      {/* El estado de la cuenta primero y a todo el ancho; debajo, lo que se consulta renglón por
          renglón. El calendario de pagos lleva seis columnas y necesita el ancho; los planes son una
          lista angosta y caben en el tercio de al lado. `items-start` evita que la card corta se
          estire para igualar a la otra. */}
      <AccountBalanceCard account={account} gastoCiclo={gastoCiclo} />

      {isCredito && (
        <div className="grid items-start gap-4 lg:grid-cols-3">
          <div className="lg:col-span-2">
            <CreditCardPaymentScheduleCard
              account={account}
              plans={accountMsiPlans}
              movements={movements}
            />
          </div>
          <CreditCardPlansCard
            accountId={account.id}
            plans={accountMsiPlans}
            onChanged={() => {
              refetch()
              refetchMsiPlans()
            }}
          />
        </div>
      )}

      <MovementHistoryCard movements={movements} />

      <AccountFormDialog
        mode="edit"
        account={account}
        open={editOpen}
        onOpenChange={setEditOpen}
        onSuccess={() => refetch()}
      />
    </div>
  )
}
