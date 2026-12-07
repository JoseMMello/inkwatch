import type { IncomingMessage, ServerResponse } from 'node:http'

const orders = new Map<string, { id: string; totalCents: number; status: 'paid' | 'pending' }>()

export async function createOrder(_req: IncomingMessage, res: ServerResponse) {
  const id = String(orders.size + 1)
  orders.set(id, { id, totalCents: 0, status: 'pending' })
  res.writeHead(201, { 'Content-Type': 'application/json' }).end(JSON.stringify({ id }))
}

export async function getOrder(req: IncomingMessage, res: ServerResponse) {
  const order = orders.get(String(req.url).split('/').pop() || '')
  if (!order) return res.writeHead(404).end(JSON.stringify({ error: { code: 'order_not_found' } }))
  res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(order))
}
