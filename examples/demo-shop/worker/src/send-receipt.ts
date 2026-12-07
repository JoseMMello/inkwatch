export async function sendReceipt(job: { orderId: string; email: string }) {
  // demo: pretend to send an email
  console.log(`receipt for order ${job.orderId} sent to ${job.email}`)
}
