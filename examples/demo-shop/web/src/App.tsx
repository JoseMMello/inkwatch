import { cartTotal, formatPrice, type CartItem } from './cart'

const demoCart: CartItem[] = [
  { sku: 'MUG-01', name: 'Enamel mug', amountCents: 1800, qty: 2 },
  { sku: 'TEE-07', name: 'Sketchbook tee', amountCents: 2500, qty: 1 },
]

export function App() {
  return (
    <main>
      <h1>demo-shop</h1>
      <p>Cart total: {formatPrice(cartTotal(demoCart))}</p>
    </main>
  )
}
