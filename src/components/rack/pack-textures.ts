/**
 * Front-of-pack artwork for the 3D rack, straightened from the product photos.
 *
 * Keyed by a fragment of the product's main image URL rather than its slug: if
 * the photo is replaced in the admin, the old artwork stops matching and the
 * rack falls back to a generic pouch carrying the new photo.
 */
const PACK_TEXTURES: Record<string, string> = {
  as0i2c8lohogsiblp5ly: '/rack/akshyata-fapar-buckwheat.webp',
  rqkkxymktrq7q1ud3zsh: '/rack/akshyata-sama-barnyard-millet.webp',
  gcqh9hzt496j2pjcyzvk: '/rack/makai-sattu.webp',
  wbo3jrvb2hw9ozpbgizv: '/rack/akshyata-jau-sattu.webp',
  lvxsjbkcewjuqstriys0: '/rack/classic-natural-sattu.webp',
  b90s8z2epsshboumu94e: '/rack/akshyata-chana-sattu.webp',
  zndkuwsoklsmroivsllm: '/rack/finger-millet-flour-kodo.webp',
};

export function packTextureFor(imageUrl?: string) {
  if (!imageUrl) return undefined;
  const key = Object.keys(PACK_TEXTURES).find((k) => imageUrl.includes(k));
  return key && PACK_TEXTURES[key];
}
