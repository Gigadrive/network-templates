// Everything the app reads from its environment, and the limits it plays by.

export const config = {
  /**
   * Inside a deployment every socket of a room goes through a sticky URL, so they all reach the
   * copy that holds the room, and photos go to the `pictures` bucket. On your machine there is
   * one process and no platform, so sockets connect to the page's own origin and photos are kept
   * in the uploads/ folder.
   */
  onPlatform: Boolean(process.env.GIGADRIVE_DEPLOYMENT_ID),
};

/** The private bucket declared under services.storage in gigadrive.yaml. */
export const BUCKET = 'pictures';

/** Room codes avoid characters that are easy to misread: 0/O, 1/I/L. */
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 8;
export const CODE_PATTERN = new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`);

/** The piece counts on offer. The grid is fitted to the picture, so a puzzle lands close to the count. */
export const PIECE_COUNTS = [12, 24, 48, 96, 150] as const;

/** The pictures the browser draws itself (public/art.js). All of them are 3:2. */
export const BUILT_IN_PICTURES = ['dusk', 'tiles', 'meadow', 'harbour'] as const;
export type BuiltInPicture = (typeof BUILT_IN_PICTURES)[number];
export const BUILT_IN_ASPECT = 1.5;

/** A photo is shrunk in the browser before upload; anything larger than this is refused. */
export const MAX_PHOTO_BYTES = 4 * 1024 * 1024;
/** Width over height. The browser crops photos into this range before upload. */
export const MIN_ASPECT = 0.5;
export const MAX_ASPECT = 2;

/** New rooms per visitor (by IP address) and for the whole app, per rolling hour. */
export const ROOMS_PER_VISITOR_PER_HOUR = 10;
export const ROOMS_PER_HOUR = 200;
/** A room nobody has touched for this long is deleted, with its photo, when new rooms are made. */
export const ROOM_RETENTION_DAYS = 30;

/** Sockets per room. A copy holds 500 at 512 MB, so this leaves room for many rooms per copy. */
export const MAX_PLAYERS_PER_ROOM = 16;
export const MAX_NAME_LENGTH = 24;
