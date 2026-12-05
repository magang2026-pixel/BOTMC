/**
 * Loads a classic (non-persona) Minecraft Bedrock skin from a PNG file and
 * converts it into the fields bedrock-protocol expects inside the login chain.
 *
 * The single most important detail: Bedrock's `SkinData` is NOT a PNG file. It
 * is the *raw RGBA pixel buffer*, base64 encoded. The vanilla default skin in
 * minecraft-data is exactly 256*256*4 = 262144 bytes for this reason. Sending a
 * PNG (or any other byte count) makes the server drop the connection without a
 * message, which looks exactly like a network failure.
 *
 * So we decode the PNG ourselves with the built-in zlib and re-emit raw RGBA.
 * No image library is needed, which keeps the bot's memory footprint flat.
 *
 * Two more gotchas:
 *
 * 1. `PersonaSkin` must be `false`. The bot's default skin is a persona skin and
 *    those fields are spread in before ours, so they must be blanked out.
 * 2. Width/height are read from the PNG header, so 64x64 and 64x32 both work.
 *
 * Loading is deliberately defensive: a missing or malformed file must never
 * stop the bot from connecting.
 */

import * as fs from 'fs'
import * as path from 'path'
import * as crypto from 'crypto'
import * as zlib from 'zlib'

export interface SkinPayload {
  SkinId: string
  SkinData: string
  SkinImageWidth: number
  SkinImageHeight: number
  PersonaSkin: false
  PremiumSkin: false
  CapeData: string
  CapeId: string
  CapeImageWidth: number
  CapeImageHeight: number
  CapeOnClassicSkin: boolean
  ArmSize: 'wide' | 'slim'
  // The bot's built-in default is a *persona* skin. Those persona fields are
  // spread into the login chain before ours, so a classic skin must explicitly
  // blank them out. Leaving them populated makes the server reject the login.
  PersonaPieces: unknown[]
  PieceTintColors: unknown[]
  SkinColor: string
  SkinResourcePatch: string
  SkinGeometryData: string
  SkinGeometryDataEngineVersion: string
  SkinAnimationData: string
  AnimatedImageData: unknown[]
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/**
 * Points at Bedrock's built-in humanoid geometry. Using the engine-provided
 * geometry means we do not have to ship a 76 KB geometry blob.
 */
const CLASSIC_RESOURCE_PATCH = Buffer.from(JSON.stringify({
  geometry: {
    default: 'geometry.humanoid.custom',
    animated_face: 'geometry.humanoid.custom',
  },
})).toString('base64')

/** Empty geometry: the client falls back to its built-in humanoid geometry. */
const CLASSIC_GEOMETRY = ''

/** Read width/height/colour type from the IHDR chunk. Throws on non-PNG. */
export function readPngInfo (buffer: Buffer): { width: number, height: number, colorType: number, bitDepth: number, interlace: number } {
  if (buffer.length < 33) throw new Error('file terlalu kecil')
  if (!buffer.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Error('bukan file PNG')
  // IHDR is always the first chunk: 8 sig + 4 len + 4 type = data at 16
  const width = buffer.readUInt32BE(16)
  const height = buffer.readUInt32BE(20)
  const bitDepth = buffer.readUInt8(24)
  const colorType = buffer.readUInt8(25)
  const interlace = buffer.readUInt8(28)
  if (width <= 0 || height <= 0) throw new Error('dimensi tidak valid')
  return { width, height, colorType, bitDepth, interlace }
}

/**
 * Decode a PNG into raw RGBA pixels (4 bytes per pixel, row-major, no filter
 * bytes). Supports the subset Minecraft skins use: 8-bit, non-interlaced,
 * colour types 2 (RGB) and 6 (RGBA).
 */
export function decodePngToRgba (buffer: Buffer): { width: number, height: number, rgba: Buffer } {
  const info = readPngInfo(buffer)
  if (info.bitDepth !== 8) throw new Error(`bit depth ${info.bitDepth} tidak didukung (harus 8)`)
  if (info.interlace !== 0) throw new Error('PNG interlaced tidak didukung')
  if (info.colorType !== 2 && info.colorType !== 6) {
    throw new Error(`color type ${info.colorType} tidak didukung (harus 2 atau 6)`)
  }

  // Concatenate every IDAT chunk.
  const idatParts: Buffer[] = []
  let i = 8
  while (i + 8 <= buffer.length) {
    const len = buffer.readUInt32BE(i)
    const type = buffer.subarray(i + 4, i + 8).toString('latin1')
    if (type === 'IDAT') idatParts.push(buffer.subarray(i + 8, i + 8 + len))
    if (type === 'IEND') break
    i += 12 + len
  }
  if (idatParts.length === 0) throw new Error('tidak ada data IDAT')

  const raw = zlib.inflateSync(Buffer.concat(idatParts))
  const channels = info.colorType === 6 ? 4 : 3
  const stride = info.width * channels
  const out = Buffer.alloc(info.width * info.height * 4)
  const prev = Buffer.alloc(stride)
  const line = Buffer.alloc(stride)

  let pos = 0
  for (let y = 0; y < info.height; y++) {
    const filter = raw.readUInt8(pos)
    pos += 1
    raw.copy(line, 0, pos, pos + stride)
    pos += stride

    // Undo the PNG per-row filter (RFC 2083 section 6).
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? line[x - channels] : 0
      const b = prev[x]
      const c = x >= channels ? prev[x - channels] : 0
      let v = line[x]
      switch (filter) {
        case 0: break
        case 1: v = (v + a) & 0xff; break
        case 2: v = (v + b) & 0xff; break
        case 3: v = (v + ((a + b) >> 1)) & 0xff; break
        case 4: {
          const p = a + b - c
          const pa = Math.abs(p - a)
          const pb = Math.abs(p - b)
          const pc = Math.abs(p - c)
          const pr = (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c)
          v = (v + pr) & 0xff
          break
        }
        default: throw new Error(`filter PNG ${filter} tidak dikenal`)
      }
      line[x] = v
    }

    for (let x = 0; x < info.width; x++) {
      const src = x * channels
      const dst = (y * info.width + x) * 4
      out[dst] = line[src]
      out[dst + 1] = line[src + 1]
      out[dst + 2] = line[src + 2]
      out[dst + 3] = channels === 4 ? line[src + 3] : 255
    }

    line.copy(prev)
  }

  return { width: info.width, height: info.height, rgba: out }
}

/** Read a PNG and return the base64 raw-RGBA form Bedrock expects. */
function pngToSkinData (file: string): { data: string, width: number, height: number, hash: string } | null {
  const full = path.isAbsolute(file) ? file : path.resolve(process.cwd(), file)
  let buffer: Buffer
  try {
    buffer = fs.readFileSync(full)
  } catch {
    return null
  }
  try {
    const { width, height, rgba } = decodePngToRgba(buffer)
    if (width !== 64 || (height !== 64 && height !== 32)) return null
    const hash = crypto.createHash('sha1').update(rgba).digest('hex').slice(0, 12)
    return { data: rgba.toString('base64'), width, height, hash }
  } catch {
    return null
  }
}

/**
 * Build the skin payload from a PNG file. Returns `null` when the file cannot be
 * used, so the caller can fall back to the default skin.
 */
export function loadSkin (
  file: string,
  armSize: 'wide' | 'slim' = 'wide',
  capeFile?: string
): SkinPayload | null {
  if (!file) return null
  const skin = pngToSkinData(file)
  if (!skin) return null

  let cape = ''
  let capeWidth = 0
  let capeHeight = 0
  if (capeFile) {
    const parsed = pngToSkinData(capeFile)
    // A cape is a 64x32 PNG; anything else is ignored rather than fatal.
    if (parsed && parsed.width === 64 && parsed.height === 32) {
      cape = parsed.data
      capeWidth = parsed.width
      capeHeight = parsed.height
    }
  }

  return {
    SkinId: `xych-${skin.hash}`,
    SkinData: skin.data,
    SkinImageWidth: skin.width,
    SkinImageHeight: skin.height,
    PersonaSkin: false,
    PremiumSkin: false,
    CapeData: cape,
    CapeId: cape ? `xych-cape-${skin.hash}` : '',
    CapeImageWidth: capeWidth,
    CapeImageHeight: capeHeight,
    CapeOnClassicSkin: false,
    ArmSize: armSize,
    // Blank out every persona field inherited from the default skin.
    PersonaPieces: [],
    PieceTintColors: [],
    SkinColor: '#0',
    SkinResourcePatch: CLASSIC_RESOURCE_PATCH,
    SkinGeometryData: CLASSIC_GEOMETRY,
    SkinGeometryDataEngineVersion: '1.14.0',
    SkinAnimationData: '',
    AnimatedImageData: [],
  }
}
