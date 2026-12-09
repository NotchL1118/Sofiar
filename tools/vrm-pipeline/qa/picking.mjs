import * as THREE from 'three'

const round = n => Math.round(n * 100) / 100

// Texture-space holes in eyelashes, hair cards and face decals should pass a pick through.
function visibleHit(hit, images) {
  const materials = [].concat(hit.object.material)
  const material = materials[hit.face.materialIndex] ?? materials[0]
  if (!material?.visible || material.isOutline) return null
  let alpha = material.opacity
  if (!material.transparent && !material.alphaTest) return material
  if (material.map?.image && hit.uv) {
    const image = material.map.image
    if (!images.has(image)) {
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      const ctx = canvas.getContext('2d', { willReadFrequently: true })
      ctx.drawImage(image, 0, 0)
      images.set(image, ctx.getImageData(0, 0, image.width, image.height).data)
    }
    const uv = material.map.transformUv(hit.uv.clone())
    const x = THREE.MathUtils.clamp(Math.floor(uv.x * image.width), 0, image.width - 1)
    const y = THREE.MathUtils.clamp(Math.floor(uv.y * image.height), 0, image.height - 1)
    alpha *= images.get(image)[(y * image.width + x) * 4 + 3] / 255
  }
  return alpha >= Math.max(material.alphaTest, 0.1) ? material : null
}

export function checkPickingAndCameras(vrm, studio, check) {
  const bone = name => vrm.humanoid.getRawBoneNode(name)
  const position = name => bone(name).getWorldPosition(new THREE.Vector3())
  const head = position('head'), h = head.y
  const leftEye = bone('leftEye') ? position('leftEye') : head.clone().add(new THREE.Vector3(h * 0.024, h * 0.05, h * 0.05))
  const rightEye = bone('rightEye') ? position('rightEye') : head.clone().add(new THREE.Vector3(-h * 0.024, h * 0.05, h * 0.05))
  const eyes = leftEye.clone().sub(rightEye)
  const center = leftEye.clone().lerp(rightEye, 0.5)
  const { width, height } = studio.renderer.domElement
  const cameras = {}
  for (const [name, shot] of [['close', 'face'], ['normal', 'portrait'], ['far', 'full']]) {
    studio.frame(vrm, shot)
    const projection = head.clone().project(studio.camera)
    check(Math.abs(projection.x) < 1 && Math.abs(projection.y) < 1 && projection.z > -1 && projection.z < 1, 'head anchor in ' + name + ' camera')
    const a = leftEye.clone().project(studio.camera), b = rightEye.clone().project(studio.camera)
    cameras[name] = {
      headToCameraM: round(studio.camera.position.distanceTo(head)),
      eyeSeparationPixels: round(Math.hypot((a.x - b.x) * width / 2, (a.y - b.y) * height / 2)),
    }
  }
  check(cameras.close.eyeSeparationPixels > cameras.normal.eyeSeparationPixels &&
    cameras.normal.eyeSeparationPixels > cameras.far.eyeSeparationPixels, 'close/normal/far magnification')
  const targets = [
    ['head', 'head', center.clone().add(new THREE.Vector3(0, h * 0.069, 0)), /hair/i, 0.16],
    ['chest', 'upperChest', position('upperChest'), /knit|ribbing|Tops_\d+_CLOTH/i, 0.14],
  ]
  for (const side of ['left', 'right']) {
    const sign = side === 'left' ? 1 : -1
    const cheek = center.clone().addScaledVector(eyes, 0.63 * sign)
    cheek.y -= eyes.length() * 0.35
    targets.push([side + 'Cheek', 'head', cheek, /Face_00_SKIN|cheek/i, 0.105])
    const shoulder = position(side + 'Shoulder').lerp(position(side + 'UpperArm'), 0.72)
    // The evening collar lies over the sweater at both clavicles.
    targets.push([side + 'Shoulder', side + 'Shoulder', shoulder, /knit|ribbing|Tops_\d+_CLOTH|warm ivory silk/i, 0.105])
    const palm = position(side + 'Hand').lerp(position(side + 'MiddleProximal'), 0.83)
    targets.push([side + 'Hand', side + 'Hand', palm, /Body_00_SKIN/i, 0.077])
  }
  const raycaster = new THREE.Raycaster()
  const meshes = []
  const images = new WeakMap()
  const hits = {}
  vrm.scene.traverseVisible(mesh => { if (mesh.isMesh) meshes.push(mesh) })
  for (const [name, anchor, target, surface, limit] of targets) {
    const direction = target.clone().project(studio.camera)
    check(Math.abs(direction.x) < 1 && Math.abs(direction.y) < 1, name + ' is inside the far camera')
    raycaster.setFromCamera(new THREE.Vector2(direction.x, direction.y), studio.camera)
    let nearest, material
    for (const intersection of raycaster.intersectObjects(meshes, false)) {
      material = visibleHit(intersection, images)
      if (material) { nearest = intersection; break }
    }
    check(Boolean(nearest), 'front ray intersects ' + name)
    if (!nearest) continue
    const distance = nearest.point.distanceTo(position(anchor))
    hits[name] = { bone: anchor, material: material.name, boneToSurfaceMm: round(distance * 1000),
      targetToSurfaceMm: round(nearest.point.distanceTo(target) * 1000),
      surfaceInRawBoneLocalMm: bone(anchor).worldToLocal(nearest.point.clone()).toArray().map(v => round(v * 1000)) }
    check(surface.test(material.name), name + ' first visible surface: ' + material.name)
    check(distance < h * limit, name + ' visible surface too far from ' + anchor + ': ' + round(distance * 1000) + ' mm')
  }
  return { cameras, hits }
}
