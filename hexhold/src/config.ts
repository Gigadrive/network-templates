// Everything the app reads from its environment, and the choices a new game offers.

export const config = {
  /**
   * Inside a deployment, sockets go through sticky URLs and turn deadlines through the `turns`
   * queue. On your machine there is one process, so sockets connect to the page's own origin and
   * deadlines run on a timer inside it.
   */
  onPlatform: Boolean(process.env.GIGADRIVE_DEPLOYMENT_ID),
};

/** How long a player has for one turn before it ends on its own. */
export const TURN_TIMERS = [
  { seconds: 120, label: '2 minutes' },
  { seconds: 600, label: '10 minutes' },
  { seconds: 3600, label: '1 hour' },
  { seconds: 86400, label: '1 day' },
] as const;

export const ROUND_LIMITS = [30, 60, 100] as const;

export const MAX_NAME_LENGTH = 24;

/** Game ids and invite codes avoid characters that are easy to misread: 0/O, 1/I/L. */
export const CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
export const GAME_ID_PATTERN = /^[a-z0-9]{10}$/;
export const INVITE_PATTERN = /^[a-z0-9]{8}$/;
/** A seat token is 32 random bytes in base64url. */
export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
