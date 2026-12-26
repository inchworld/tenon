declare const tt: { getEnvInfoSync?(): { microapp: { envType: string } } }
export function inspect() {
  return (
    typeof tt !== 'undefined' &&
    ['development', 'preview'].includes(tt.getEnvInfoSync?.().microapp.envType ?? '')
  )
}
