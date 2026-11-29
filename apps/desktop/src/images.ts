import type { ChatImage } from "./protocol"

export const MAX_IMAGES = 4
const maxSide = 1600
const quality = 0.85

export function imageUrl({ mimeType, data }: ChatImage): string {
  return `data:${mimeType};base64,${data}`
}

function readImage(blob: Blob): Promise<ChatImage> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const url = String(reader.result)
      resolve({ mimeType: blob.type, data: url.slice(url.indexOf(",") + 1) })
    }
    reader.onerror = () => reject(new Error("图片读取失败"))
    reader.readAsDataURL(blob)
  })
}

function encode(canvas: HTMLCanvasElement, type: string): Promise<Blob | null> {
  return new Promise(resolve => canvas.toBlob(resolve, type, quality))
}

export async function prepareImage(file: File): Promise<ChatImage> {
  if (!/^image\/[a-z\d.+-]+$/i.test(file.type)) throw new Error("请选择图片文件")
  const source = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = source
    await image.decode()
    const { naturalWidth: width, naturalHeight: height } = image
    const longest = Math.max(width, height)
    if (!width || !height) throw new Error("图片尺寸无效")
    if (longest <= maxSide) return await readImage(file)

    const canvas = document.createElement("canvas")
    canvas.width = Math.max(1, Math.round(width * maxSide / longest))
    canvas.height = Math.max(1, Math.round(height * maxSide / longest))
    const context = canvas.getContext("2d")
    if (!context) throw new Error("无法处理这张图片")
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    let blob = await encode(canvas, "image/webp")
    if (blob?.type !== "image/webp") {
      context.globalCompositeOperation = "destination-over"
      context.fillStyle = "#fff"
      context.fillRect(0, 0, canvas.width, canvas.height)
      blob = await encode(canvas, "image/jpeg")
    }
    if (!blob) throw new Error("图片压缩失败")
    return await readImage(blob)
  } finally {
    URL.revokeObjectURL(source)
  }
}
