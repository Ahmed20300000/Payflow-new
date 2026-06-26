// ── Image compression & optimization utilities ───────────────────────────────

/** Compress an image File to base64 JPEG with max dimensions and quality */
export async function compressImage(
  file: File,
  opts: { maxWidth?: number; maxHeight?: number; quality?: number } = {}
): Promise<{ base64: string; size: number; type: string }> {
  const { maxWidth = 1600, maxHeight = 1600, quality = 0.78 } = opts;

  return new Promise((resolve, reject) => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);

    img.onload = () => {
      URL.revokeObjectURL(objectUrl);

      let { width, height } = img;

      // Scale down if needed
      if (width > maxWidth || height > maxHeight) {
        const ratio = Math.min(maxWidth / width, maxHeight / height);
        width = Math.round(width * ratio);
        height = Math.round(height * ratio);
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;

      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(img, 0, 0, width, height);

      const base64 = canvas.toDataURL('image/jpeg', quality);
      const size = Math.round((base64.length * 3) / 4); // approx bytes

      resolve({ base64, size, type: 'image/jpeg' });
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Failed to load image'));
    };

    img.src = objectUrl;
  });
}

/** Convert base64 data URL to a Blob object URL (faster for display) */
export function base64ToBlobUrl(base64: string): string {
  try {
    const [header, data] = base64.split(',');
    const mimeMatch = header.match(/data:([^;]+)/);
    const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
    const binary = atob(data);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const blob = new Blob([bytes], { type: mime });
    return URL.createObjectURL(blob);
  } catch {
    return base64;
  }
}

/** Check if a file is an image */
export function isImage(type: string) {
  return type.startsWith('image/');
}

/** Check if a file is a PDF */
export function isPDF(type: string) {
  return type === 'application/pdf';
}

/** Format file size in human readable */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Auto-detect document category from filename */
export function detectCategory(filename: string): string {
  const name = filename.toLowerCase();
  if (/حوالة|transfer|إيداع|deposit|receipt/.test(name)) return 'الحوالات';
  if (/عقد|contract|إيجار|lease/.test(name)) return 'عقود المستأجرين';
  if (/كشف|statement|bank|بنك/.test(name)) return 'كشوفات الحسابات';
  if (/سباكة|كهرباء|دهان|صيانة|work|repair|plumb|electric|paint/.test(name)) return 'صور الأعمال';
  if (/فاتورة|invoice|bill/.test(name)) return 'مراكز التكلفة';
  return 'مستندات أخرى';
}
