// ── EXIF extraction for the photo-sorting pipeline ───────────────────────────
// IMPORTANT: EXIF must be read from the ORIGINAL File before any canvas-based
// compression — re-encoding through a <canvas> strips all metadata. So the
// upload pipeline calls parsePhotoExif(file) first, then compresses.

import exifr from 'exifr';
import type { DevExif } from './propertyDev';

function toIso(v: unknown): string | undefined {
  if (v instanceof Date && !Number.isNaN(v.getTime())) return v.toISOString();
  if (typeof v === 'string') {
    const d = new Date(v.replace(/^(\d{4}):(\d{2}):(\d{2})/, '$1-$2-$3'));
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  return undefined;
}

export async function parsePhotoExif(file: File): Promise<DevExif> {
  try {
    // `true` = parse all segments (TIFF/EXIF/GPS/IFD0). This avoids exifr's
    // quirky per-segment option typings and guarantees the computed
    // `.latitude`/`.longitude` getters are available.
    const data = await exifr.parse(file, true);
    if (!data) return {};

    const out: DevExif = {};

    const takenAt =
      toIso(data.DateTimeOriginal) ||
      toIso(data.CreateDate) ||
      toIso(data.ModifyDate);
    if (takenAt) out.takenAt = takenAt;

    if (typeof data.latitude === 'number' && typeof data.longitude === 'number') {
      out.gpsLat = data.latitude;
      out.gpsLng = data.longitude;
    }

    const make = String(data.Make ?? '').trim();
    const model = String(data.Model ?? '').trim();
    // Avoid "Apple Apple ..." duplication when model already contains make.
    const device = (model.startsWith(make) ? model : [make, model].filter(Boolean).join(' ')).trim();
    if (device) out.device = device;

    return out;
  } catch {
    return {};
  }
}
