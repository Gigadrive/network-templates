// Everything the app reads from its environment, parsed once at startup.

const presenterPassword = process.env.PRESENTER_PASSWORD?.trim();

export const config = {
  /** The one password that lets someone create and close polls. Polls cannot be created until it is set. */
  presenterPassword: presenterPassword ? presenterPassword : null,
  /**
   * Inside a deployment every socket of a poll goes through a sticky URL, so they all
   * reach the copy that holds the poll. On your machine there is one process and no
   * platform to mint the URL, so sockets connect to the page's own origin.
   */
  onPlatform: Boolean(process.env.GIGADRIVE_DEPLOYMENT_ID),
};

/** Poll limits, checked when a poll is created. */
export const MAX_QUESTION_LENGTH = 200;
export const MAX_OPTION_LENGTH = 80;
export const MIN_OPTIONS = 2;
export const MAX_OPTIONS = 6;

/** Join codes avoid characters that are easy to misread on a projector: 0/O, 1/I/L. */
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 6;
export const CODE_PATTERN = new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`);
