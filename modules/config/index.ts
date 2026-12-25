export type ReadonlyConfig<T> = { readonly [K in keyof T]: ReadonlyConfig<T[K]> }
function freeze(value: unknown): void {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    Object.values(value).forEach(freeze)
  }
}
/** Load JSON data. Define defaults and validation in the game. */
export async function loadConfig<T>(
  load: () => Promise<unknown>,
  valid: (v: unknown) => v is T,
): Promise<ReadonlyConfig<T>> {
  const data: unknown = JSON.parse(JSON.stringify(await load()))
  if (!valid(data)) throw Error('Invalid config')
  freeze(data)
  return data
}
