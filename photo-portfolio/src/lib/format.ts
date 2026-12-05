import type { Exif } from '@/data/photos';

export const formatAperture = (aperture: number) => `ƒ/${aperture}`;

export const formatFocalLength = (millimetres: number) => `${Number(millimetres.toFixed(1))} mm`;

export const formatExposure = (exposure: Exif['exposureTime']) => `${exposure} s`;

/** "2 November 2017, 18:46". The time is the camera's local time, so it is printed as stored. */
export function formatTakenAt(takenAt: Exif['takenAt']) {
  const [date = '', time = ''] = takenAt.split('T');
  const [year, month, day] = date.split('-').map(Number);
  const monthName = new Intl.DateTimeFormat('en-GB', { month: 'long', timeZone: 'UTC' }).format(
    new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, 1))
  );
  return `${day} ${monthName} ${year}, ${time}`;
}

export const mapUrl = (latitude: number, longitude: number) =>
  `https://www.openstreetmap.org/?mlat=${latitude}&mlon=${longitude}#map=13/${latitude}/${longitude}`;
