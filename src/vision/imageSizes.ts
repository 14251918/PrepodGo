// В базе фото хранится крупнее (для четкого показа и пересчета эталонов).
export const STORE_SIZE = 512;
export const EMBED_SIZE = 256;

// Нынешний эмбеддер сам ищет лицо и выравнивает его по опорным точкам,
// поэтому фото отдается в полном размере.
export async function toEmbedderInput(imageBase64: string): Promise<string> {
  return imageBase64;
}
