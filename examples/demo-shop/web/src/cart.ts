export type CartItem = { sku: string; name: string; amountCents: number; qty: number }

export function cartTotal(items: CartItem[]): number {
  return items.reduce((sum, item) => sum + item.amountCents * item.qty, 0)
}

export function formatPrice(amountCents: number): string {
  return `$${(amountCents / 100).toFixed(2)}`
}
