import { expect, it } from "vitest"
import { Mesh, MeshBasicMaterial, Object3D, PerspectiveCamera, PlaneGeometry, Scene, Texture } from "three"
import type { VRM } from "@pixiv/three-vrm"
import { createAvatarPicker } from "../src/avatar/picking"

it("lets a transparent texel through while its opaque neighbor still intercepts the pointer", () => {
  const texture = new Texture()
  texture.image = { width: 2, height: 1 }
  const card = new Mesh(new PlaneGeometry(1, 1), new MeshBasicMaterial({ map: texture, alphaTest: .4 }))
  const head = new Object3D()
  head.position.y = 1
  const scene = new Scene()
  scene.add(head, card)
  scene.updateMatrixWorld(true)
  const vrm = { scene, humanoid: { humanBones: { head: { node: head } }, getRawBoneNode: (name: string) => name === "head" ? head : null } } as unknown as VRM
  const camera = new PerspectiveCamera(45, 1, .01, 10)
  camera.position.z = 2
  camera.updateMatrixWorld()
  const sampleAlpha = (_source: CanvasImageSource, x: number) => x === 0 ? 0 : 1
  const pick = createAvatarPicker(vrm, camera, 1, sampleAlpha)
  expect(pick(-.3, 0)).toBeNull()
  expect(pick(.3, 0)).toBe("torso")
  const shirt = new Mesh(card.geometry, new MeshBasicMaterial())
  shirt.position.z = -.1
  scene.add(shirt)
  scene.updateMatrixWorld(true)
  expect(createAvatarPicker(vrm, camera, 1, sampleAlpha)(-.3, 0)).toBe("torso")
})
