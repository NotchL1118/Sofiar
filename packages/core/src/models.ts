import type { Models } from "@earendil-works/pi-ai"
import type { ModelRuntime, ResolvedModel } from "./types.ts"

export function createModelRuntime(
  models: Pick<Models, "getModel" | "streamSimple" | "completeSimple">,
  defaultModel: ResolvedModel,
): ModelRuntime {
  return {
    resolve(ref) {
      if (ref === undefined) return defaultModel
      const model = models.getModel(ref.provider, ref.id)
      if (!model) throw new Error(`provider "${ref.provider}" has no model "${ref.id}"`)
      return { model, thinking: ref.thinking }
    },
    stream: (model, context, options) => models.streamSimple(model, context, options),
    complete: (model, context, options) => models.completeSimple(model, context, options),
  }
}
