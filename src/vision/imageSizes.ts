// В базе фото хранится крупнее (для чёткого показа и пересчёта эталонов).
export const STORE_SIZE = 512;
export const EMBED_SIZE = 256;

// Нынешний эмбеддер сам ищет лицо и выравнивает его по опорным точкам,
// поэтому фото отдаётся в полном размере.
export async function toEmbedderInput(imageBase64: string): Promise<string> {
  return imageBase64;
}
