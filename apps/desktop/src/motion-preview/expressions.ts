import { MToonMaterial, type VRMExpressionManager } from "@pixiv/three-vrm"
import { MathUtils } from "three"

export function previewExpressions(manager: VRMExpressionManager | undefined) {
  const expressions = manager?.expressions ?? []
  const names = expressions.filter(expression => expression.binds.length > 0).map(expression => expression.expressionName)
  const materials = new Set<MToonMaterial>()
  for (const expression of expressions) for (const bind of expression.binds) {
    if ("material" in bind && bind.material instanceof MToonMaterial) materials.add(bind.material)
  }
  const saved = new Float64Array(expressions.length)
  let selected: string | null = null, strength = 1, blush = false

  function updateBindings() {
    manager?.update()
    // MToon copies opacity and texture matrices to shader uniforms after expression binds.
    for (const material of materials) material.update(0)
  }

  function applyOverride() {
    if (!manager || (selected === null && !blush)) return
    for (let i = 0; i < expressions.length; i++) {
      const expression = expressions[i]!
      saved[i] = expression.weight
      if (selected !== null) expression.weight = expression.expressionName === selected ? strength : 0
      if (blush && expression.expressionName === "blush") expression.weight = 1
    }
    try {
      updateBindings()
    } finally {
      // Keep the bindings visible but return ownership of the weights to the mixer.
      // Three.js skips unchanged keys, including constant tracks and paused seeks.
      for (let i = 0; i < expressions.length; i++) expressions[i]!.weight = saved[i]!
    }
  }

  return {
    names,
    applyOverride,
    set(name: string | null, amount: number, addBlush: boolean) {
      selected = name !== null && names.includes(name) ? name : null
      strength = Number.isFinite(amount) ? MathUtils.clamp(amount, 0, 1) : 0
      blush = addBlush && names.includes("blush")
      if (selected !== null || blush) applyOverride()
      else updateBindings()
    },
  }
}
