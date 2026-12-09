import { MathUtils, Mesh, Quaternion, Raycaster, Vector2, Vector3, type Intersection, type Material, type PerspectiveCamera, type Texture } from "three"
import type { VRM, VRMHumanBoneName } from "@pixiv/three-vrm"
import type { TouchZone } from "../protocol"

type PickMaterial = Material & { isOutline?: boolean; map?: Texture }
type PixelSource = CanvasImageSource & { width: number; height: number }
export type SampleAlpha = (source: PixelSource, x: number, y: number) => number

function canvasAlpha(): SampleAlpha {
  const pixels = new WeakMap<PixelSource, Uint8ClampedArray>()
  return (source, x, y) => {
    let rgba = pixels.get(source)
    if (!rgba) {
      const canvas = document.createElement("canvas")
      canvas.width = source.width
      canvas.height = source.height
      const ctx = canvas.getContext("2d", { willReadFrequently: true })!
      ctx.drawImage(source, 0, 0)
      rgba = ctx.getImageData(0, 0, source.width, source.height).data
      pixels.set(source, rgba)
    }
    return rgba[(y * source.width + x) * 4 + 3]! / 255
  }
}

function visibleHit(hit: Intersection<Mesh>, sampleAlpha: SampleAlpha) {
  const materials = hit.object.material
  const material: PickMaterial = Array.isArray(materials) ? materials[hit.face?.materialIndex ?? 0] ?? materials[0]! : materials
  if (!material.visible || material.isOutline) return null
  if (!material.transparent && !material.alphaTest) return material
  let alpha = material.opacity
  const map = material.map
  const source = map?.image as PixelSource | undefined
  if (map && source && hit.uv) {
    const uv = map.transformUv(hit.uv.clone())
    const x = MathUtils.clamp(Math.floor(uv.x * source.width), 0, source.width - 1)
    const y = MathUtils.clamp(Math.floor(uv.y * source.height), 0, source.height - 1)
    alpha *= sampleAlpha(source, x, y)
  }
  return alpha >= Math.max(material.alphaTest, .1) ? material : null
}

export function createAvatarPicker(vrm: VRM, camera: PerspectiveCamera, h: number, sampleAlpha = canvasAlpha()) {
  const ray = new Raycaster()
  const ndc = new Vector2()
  const meshes: Mesh[] = []
  vrm.scene.traverseVisible(node => { if (node instanceof Mesh) meshes.push(node) })
  const bones = vrm.humanoid.humanBones
  const hands = Object.entries(bones).filter(([name]) => /Hand|Thumb|Index|Middle|Ring|Little/.test(name)).map(([, bone]) => bone.node)
  const torso = Object.entries(bones).filter(([name]) => /^(spine|chest|upperChest)$|Shoulder|UpperArm/.test(name)).map(([, bone]) => bone.node)
  const bone = (name: VRMHumanBoneName) => vrm.humanoid.getRawBoneNode(name)
  const head = bone("head")!
  const eyes = [bone("leftEye"), bone("rightEye")].filter(n => n !== null)
  const bindOrientation = head.getWorldQuaternion(new Quaternion())
  const toBindPose = new Quaternion()
  const p = new Vector3()
  const faceCenter = new Vector3()
  const local = new Vector3()

  function classify(surface: Vector3, material: Material): TouchZone {
    const headDistance = head.getWorldPosition(p).distanceTo(surface)
    const torsoDistance = Math.min(...torso.map(n => n.getWorldPosition(p).distanceTo(surface)))
    const handDistance = Math.min(...hands.map(n => n.getWorldPosition(p).distanceTo(surface)))
    if (handDistance < h * .064 && handDistance < Math.min(headDistance, torsoDistance)) return "hands"
    if (headDistance > h * .18 || torsoDistance < headDistance) return "torso"

    if (/hair/i.test(material.name)) return "head"

    // Express world metres in the front-facing rest pose, independent of the raw bone axes and scale.
    toBindPose.copy(bindOrientation).multiply(head.getWorldQuaternion(new Quaternion()).invert())
    if (eyes.length === 2) {
      eyes[0]!.getWorldPosition(faceCenter)
      faceCenter.lerp(eyes[1]!.getWorldPosition(p), .5)
      local.copy(surface).sub(faceCenter).applyQuaternion(toBindPose)
      if (Math.abs(local.x) < h * .066 && local.y < h * .026 && local.y > -h * .073 &&
        local.z > -h * .025 && local.z < h * .085) return "face"
    } else {
      local.copy(surface).sub(head.getWorldPosition(p)).applyQuaternion(toBindPose)
      if (Math.abs(local.x) < h * .065 && local.y > -h * .025 && local.y < h * .086 && local.z > 0) return "face"
    }
    return "head"
  }

  return (ndcX: number, ndcY: number): TouchZone | null => {
    if (ndcX < -1 || ndcX >= 1 || ndcY <= -1 || ndcY > 1) return null
    ray.setFromCamera(ndc.set(ndcX, ndcY), camera)
    for (const hit of ray.intersectObjects<Mesh>(meshes, false)) {
      const material = visibleHit(hit, sampleAlpha)
      if (material) return classify(hit.point, material)
    }
    return null
  }
}
