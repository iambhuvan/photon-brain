// @ts-ignore — @xenova/transformers has partial TS types
import { pipeline } from '@xenova/transformers'

// ─── Model singleton ──────────────────────────────────────────────────────────

// Xenova/all-MiniLM-L6-v2: 384-dim, ~90MB download, runs 100% locally
// First call: ~2-4s (model load). Subsequent calls: ~50ms per text.
let _pipe: Awaited<ReturnType<typeof pipeline>> | null = null

async function getPipeline() {
  if (!_pipe) {
    _pipe = await pipeline('feature-extraction', 'Xenova/all-MiniLM-L6-v2', {
      quantized: true,
    })
  }
  return _pipe
}

// ─── Text cleaning ────────────────────────────────────────────────────────────

function cleanText(text: string): string {
  return text
    .replace(/https?:\/\/\S+/g, '')   // strip URLs
    .replace(/[#*_`~|]/g, ' ')        // strip markdown syntax
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 512)                     // MiniLM has a 512-token limit
}

// ─── Embed ────────────────────────────────────────────────────────────────────

/**
 * Embed a string into a 384-dim normalized float32 vector.
 * Uses all-MiniLM-L6-v2 with mean pooling and L2 normalization.
 */
export async function embed(text: string): Promise<Float32Array> {
  const pipe = await getPipeline()
  const clean = cleanText(text) || 'empty'
  const output = await pipe(clean, { pooling: 'mean', normalize: true })
  // output.data is the underlying Float32Array from the Tensor
  return new Float32Array(output.data as Float32Array)
}

// ─── Similarity ───────────────────────────────────────────────────────────────

/**
 * Cosine similarity between two normalized vectors. Range [-1, 1].
 * Since our embeddings are L2-normalized, this is just the dot product.
 */
export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  let dot = 0
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i]
  return dot
}

// ─── Blob encoding ────────────────────────────────────────────────────────────

/** Serialize a Float32Array to a Buffer for SQLite BLOB storage. */
export function vecToBlob(vec: Float32Array): Buffer {
  return Buffer.from(vec.buffer)
}

/** Deserialize a SQLite BLOB back into a Float32Array. */
export function blobToVec(blob: Buffer | Uint8Array): Float32Array {
  const buf = blob instanceof Buffer ? blob : Buffer.from(blob)
  return new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4)
}
