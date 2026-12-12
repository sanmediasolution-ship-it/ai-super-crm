import { useState } from 'react';
import { api } from '../../lib/api';
import { fmtDateTime, inr2 } from '../../lib/format';
import { Button, Card, Empty, ErrorNote, PageLoader, Pager, StatusChip, errText, useAsync, useToast } from '../../components/ui';
import { ConfirmButton, PageHead, Table, Td, useCan } from './kit';
import { METHODS, PayForm } from './Invoices';

export default function Payments() {
  const can = useCan(); const toast = useToast(); const [page, setPage] = useState(1); const [method, setMethod] = useState(''); const [adv, setAdv] = useState(false);
  const list = useAsync(() => api.get<any>(`/payments?page=${page}&limit=20${method ? `&method=${method}` : ''}`), [page, method]);
  return (
    <div className="space-y-4 pb-6">
      <PageHead title="Payments" sub={list.data ? `Net collected (filtered): ${inr2(list.data.netPaise)}` : ' '} action={can('payments.manage') && <Button onClick={() => setAdv(true)}>Record advance</Button>} />
      <Card className="rise !p-0">
        <div className="border-b hairline p-4"><select aria-label="Method filter" className="input !w-auto" value={method} onChange={(e) => { setMethod(e.target.value); setPage(1); }}><option value="">All methods</option>{METHODS.map((m) => <option key={m} value={m}>{m.toUpperCase()}</option>)}</select></div>
        {list.loading && !list.data ? <PageLoader /> : list.error ? <div className="p-4"><ErrorNote error={list.error} /></div> : list.data!.items.length === 0 ? <Empty title="No payments yet" text="Payments appear here when you collect money on an invoice." /> : (<>
          <Table head={['Date', 'Customer', 'Invoice', 'Method', 'Type', 'Amount', '']}>
            {list.data!.items.map((p: any) => <tr key={p.id} className="hover:bg-white/5"><Td>{fmtDateTime(p.paidAt)}</Td><Td>{p.customer}</Td><Td>{p.invoiceNumber ?? <span className="muted">Unapplied</span>}</Td><Td>{p.method.toUpperCase()}</Td>
              <Td><StatusChip status={p.kind === 'refund' ? 'lost' : 'paid'} label={p.kind} /></Td><Td className="font-medium">{p.kind === 'refund' ? '−' : ''}{inr2(p.amountPaise)}</Td>
              <Td className="text-right">{can('payments.manage') && <ConfirmButton label="Void" onConfirm={async () => { try { await api.post(`/payments/${p.id}/void`); toast('ok', 'Payment voided'); list.reload(); } catch (e) { toast('err', errText(e)); } }} />}</Td></tr>)}
          </Table><Pager page={page} pageSize={20} total={list.data!.total} onPage={setPage} /></>)}
      </Card>
      {adv && <PayForm onClose={() => setAdv(false)} onSaved={() => { setAdv(false); list.reload(); toast('ok', 'Advance recorded'); }} />}
    </div>
  );
}
