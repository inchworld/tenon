export const check = async () => false
export async function navigate(): Promise<void> {
  throw Error('unsupported')
}
