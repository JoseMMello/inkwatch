import http from 'node:http'
import { createOrder, getOrder } from './orders'

http.createServer(async (req, res) => {
  if (req.method === 'POST' && req.url === '/orders') return createOrder(req, res)
  if (req.method === 'GET' && req.url?.startsWith('/orders/')) return getOrder(req, res)
  res.writeHead(404).end()
}).listen(5181)
