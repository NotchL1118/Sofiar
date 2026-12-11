import {
  MToonMaterial, VRMExpression, VRMExpressionManager, VRMExpressionMaterialColorBind,
  VRMExpressionMorphTargetBind, VRMExpressionTextureTransformBind,
} from "@pixiv/three-vrm"
import { VRMAnimation, createVRMAnimationExpressionTracks } from "@pixiv/three-vrm-animation"
import { AnimationClip, AnimationMixer, Color, Mesh, NumberKeyframeTrack, Object3D, Texture, Vector2 } from "three"
import { expect, it } from "vitest"
import { previewExpressions } from "../src/motion-preview/expressions"

it("previews a face on paused and moving clips and restores preset and custom expression tracks", () => {
  const root = new Object3D()
  const manager = new VRMExpressionManager()
  const face = new Mesh()
  face.morphTargetInfluences = [0, 0, 0]
  for (const [index, name] of ["happy", "sad", "blush", "lookUp"].entries()) {
    const expression = new VRMExpression(name)
    if (name !== "lookUp") expression.addBind(new VRMExpressionMorphTargetBind({ primitives: [face], index, weight: 1 }))
    manager.registerExpression(expression)
    root.add(expression)
  }
  const preview = previewExpressions(manager)
  expect(preview.names).toEqual(["happy", "sad", "blush"])

  const motion = new VRMAnimation()
  motion.expressionTracks.preset.set("happy", new NumberKeyframeTrack("happy", [0, 1], [.25, .75]))
  motion.expressionTracks.custom.set("blush", new NumberKeyframeTrack("blush", [0, 1], [.125, .125]))
  const tracks = createVRMAnimationExpressionTracks(motion, manager)
  const clip = new AnimationClip("expression motion", 1, [...tracks.preset.values(), ...tracks.custom.values()])
  const mixer = new AnimationMixer(root)
  const action = mixer.clipAction(clip).play()
  action.paused = true
  function update(delta = 0) {
    mixer.update(delta)
    manager.update()
    preview.applyOverride()
  }
  update()
  expect(face.morphTargetInfluences).toEqual([.25, 0, .125])
  preview.set("sad", .75, true)
  expect(face.morphTargetInfluences).toEqual([0, .75, 1])
  update()
  action.time = .5
  update()
  expect(face.morphTargetInfluences).toEqual([0, .75, 1])
  preview.set(null, 1, true)
  expect(face.morphTargetInfluences).toEqual([.5, 0, 1])
  preview.set(null, 1, false)
  expect(face.morphTargetInfluences).toEqual([.5, 0, .125])

  preview.set("happy", 1, false)
  action.paused = false
  update(.25)
  expect(face.morphTargetInfluences).toEqual([1, 0, 0])
  preview.set(null, 1, false)
  expect(face.morphTargetInfluences).toEqual([.625, 0, .125])
  preview.set("happy", 1, false)
  action.stop()
  mixer.uncacheClip(clip)
  const body = new AnimationClip("body only", 1, [new NumberKeyframeTrack(".position[x]", [0, 1], [0, 1])])
  mixer.clipAction(body).play()
  update()
  expect(face.morphTargetInfluences).toEqual([1, 0, 0])
  preview.set(null, 1, false)
  expect(face.morphTargetInfluences).toEqual([0, 0, 0])
})

it("supports a model without expressions", () => {
  const preview = previewExpressions(undefined)
  expect(preview.names).toEqual([])
  preview.set("happy", 1, true)
  preview.applyOverride()
})

it("updates MToon color, opacity and UV uniforms immediately when adding or removing blush", () => {
  const manager = new VRMExpressionManager()
  const material = new MToonMaterial({ map: new Texture(), opacity: 0 })
  const blush = new VRMExpression("blush")
  blush.addBind(new VRMExpressionMaterialColorBind({ material, type: "color", targetValue: new Color(1, 0, 0), targetAlpha: 1 }))
  blush.addBind(new VRMExpressionTextureTransformBind({ material, scale: new Vector2(1, 1), offset: new Vector2(.5, 0) }))
  manager.registerExpression(blush)
  const preview = previewExpressions(manager)
  manager.setValue("blush", .25)

  preview.set(null, 1, true)
  expect(material.uniforms.litFactor!.value.g).toBe(0)
  expect(material.uniforms.opacity!.value).toBe(1)
  expect(material.uniforms.mapUvTransform!.value.elements[6]).toBe(.5)
  preview.set(null, 1, false)
  expect(material.uniforms.litFactor!.value.g).toBe(.75)
  expect(material.uniforms.opacity!.value).toBe(.25)
  expect(material.uniforms.mapUvTransform!.value.elements[6]).toBe(.125)
})
