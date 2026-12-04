import { useEffect, useState } from 'react';
import type { PaperOrder } from '../../server/domain/orderLifecycle';
import { apiFetch } from '../services/apiClient';

export function RecentPaperOrders({ accountNames }: { accountNames: Map<string, string> }) {
  const [orders, setOrders] = useState<Pick<PaperOrder, 'id' | 'accountId' | 'side' | 'quantity' | 'symbol' | 'state' | 'createdAt' | 'rejectionReason' | 'cancellationReason'>[]>([]);
  const [status, setStatus] = useState('Loading paper orders…');

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const response = await apiFetch('/api/v2/paper-orders', { signal: controller.signal });
        if (!response.ok) throw new Error('Order history request failed.');
        const body = await response.json();
        if (!controller.signal.aborted) {
          setOrders(body.orders);
          setStatus(body.orders.length ? '' : 'No paper orders yet.');
        }
      } catch {
        if (!controller.signal.aborted) setStatus('Order history could not be refreshed.');
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(refresh, 10000);
      }
    }
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, []);

  return (
    <section className="space-y-2 border-t pt-3 text-xs">
      <h3 className="font-semibold">Recent paper orders</h3>
      {status && <p>{status}</p>}
      {orders.map((order) => (
        <div key={order.id} className="flex flex-wrap justify-between gap-2">
          <span>{accountNames.get(order.accountId) || order.accountId} · {order.side} {order.quantity} {order.symbol}</span>
          <span>{order.state.replaceAll('_', ' ')} · {new Date(order.createdAt).toLocaleString()}</span>
          {(order.rejectionReason || order.cancellationReason) && <span>{order.rejectionReason || order.cancellationReason}</span>}
        </div>
      ))}
    </section>
  );
}
