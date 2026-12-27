// In a game import both names from assets/tenon-api.ts.
import { createGameSave } from '../modules/save/index'
import { platform } from '../modules/platform/index'

type Progress = { level: number; hints: number; sound: boolean }

/** Pass public environment IDs for enabled targets. Omit them for local play. */
export async function openProgress(
  gameId: string,
  profile: string,
  environments: { wechat?: string; douyin?: string } = {},
  onError: (error: unknown) => void = console.warn,
) {
  const env = platform.target === 'web' ? undefined : environments[platform.target]
  const save = createGameSave<Progress>({
    gameId,
    profile,
    defaults: { level: 1, hints: 0, sound: true },
    valid(value): value is Progress {
      const v = value as Progress
      return (
        Number.isSafeInteger(v?.level) &&
        v.level >= 1 &&
        Number.isSafeInteger(v.hints) &&
        v.hints >= 0 &&
        typeof v.sound === 'boolean'
      )
    },
    // Build each transport's configuration separately when switching modes.
    cloud: env ? { mode: 'database', env, collection: 'saves' } : undefined,
    onError,
  })
  await save.load()
  return {
    save,
    setSound(sound: boolean) {
      save.update({ sound })
    },
    async completeLevel() {
      save.update({ level: save.data.level + 1 })
      save.flush()
      // A failed upload stays pending. Never apply the same win a second time.
      try {
        await save.sync()
      } catch (error) {
        onError(error)
      }
    },
    // Call once after a confirmed full view. On a write error retry save.flush(), never grant twice.
    grantHints() {
      save.update({ hints: save.data.hints + 3 })
      save.flush()
    },
    dispose: save.dispose,
  }
}
