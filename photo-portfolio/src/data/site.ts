// Everything about the site itself lives here. Change these values to make the portfolio yours.
export const site = {
  name: 'Northlight',
  tagline: 'Harbours, hills and cities in changing light, from the Swedish west coast to Andalusia and Québec.',
  description:
    'A photo portfolio in three series. Every photo is resized and re-encoded at the edge for the screen that asks for it.',
  email: 'hello@example.com',
  // Shown on the about page. Each paragraph is one string.
  about: [
    'Northlight is a sample portfolio for a landscape and travel photographer. It is organised in series: a place, a stretch of years, and a handful of frames that belong together.',
    'The sample photographs are public-domain (CC0) works from Wikimedia Commons. The photographer and the source of each one are named under the photo and in the list below. Swap them for your own by replacing the files in the photos folder and the entries in src/data/photos.ts.',
  ],
  // Shown above the credit list on the about page. Change it when your photos carry other licences.
  creditsNote:
    'Every photograph on this site is free of copyright restrictions. Each links to the page it came from.',
  availability: 'Open to commissions for editorial, travel and architecture work, and to print sales of any photo shown here.',
} as const;
