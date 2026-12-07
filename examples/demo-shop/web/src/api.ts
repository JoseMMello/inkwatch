import type { CartItem } from './cart'

export async function placeOrder(items: CartItem[]) {
  const res = await fetch('/api/orders', { method: 'POST', body: JSON.stringify({ items }) })
  if (!res.ok) throw new Error(`order failed: ${res.status}`)
  return res.json() as Promise<{ id: string; totalCents: number }>
}
