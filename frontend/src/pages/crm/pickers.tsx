import { api } from '../../lib/api';
import { SelectField } from '../../components/ui';
import { useAsync } from '../../components/ui';

/** Loads up to 100 customers; for larger books the search box on the Customers page is the way in. */
export function CustomerSelect({ value, onChange, label = 'Customer', error }: { value: string; onChange: (v: string) => void; label?: string; error?: string }) {
  const c = useAsync(() => api.get<any>('/customers?limit=100'), []);
  return <SelectField label={label} value={value} error={error} onChange={(e) => onChange(e.target.value)}>
    <option value="">{c.loading ? 'Loading…' : 'Select…'}</option>{c.data?.items.map((x: any) => <option key={x.id} value={x.id}>{x.name} · {x.mobile}</option>)}</SelectField>;
}
