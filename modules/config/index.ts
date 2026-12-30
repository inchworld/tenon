/**
 * @summary 校验并深度冻结 JSON 配置。
 * @keywords 配置 JSON
 * @limit 只接受 JSON 往返后仍有效的数据；失败抛错不返回部分配置。
 * @example examples/start.ts
 * @verify 校验、冻结、失败。
 */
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
