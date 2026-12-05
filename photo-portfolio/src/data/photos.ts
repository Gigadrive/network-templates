// The portfolio's content: every series and every photo, with its caption, camera details and credit.
// Photos are imported rather than referenced by path, so Next.js knows each one's size, makes a
// blurred placeholder at build time, and gives the file a content-hashed URL under /_next/static.
import type { StaticImageData } from 'next/image';

import alhambraPavilion from '../../photos/alhambra-pavilion.jpg';
import chateauFrontenac from '../../photos/chateau-frontenac.jpg';
import elTorcal from '../../photos/el-torcal.jpg';
import fishingBoatsRincon from '../../photos/fishing-boats-rincon.jpg';
import holmaBoatClub from '../../photos/holma-boat-club.jpg';
import jacquesCartier from '../../photos/jacques-cartier.jpg';
import jettyLastLight from '../../photos/jetty-last-light.jpg';
import lavenderIleOrleans from '../../photos/lavender-ile-orleans.jpg';
import quebecSkylineFog from '../../photos/quebec-skyline-fog.jpg';
import sailboatsStangehuvud from '../../photos/sailboats-stangehuvud.jpg';
import spruceStumpGullmarsskogen from '../../photos/spruce-stump-gullmarsskogen.jpg';
import torreDelOro from '../../photos/torre-del-oro.jpg';

/** Camera settings as recorded in the original file's EXIF data. */
export interface Exif {
  camera: string;
  /** Focal length in millimetres, as the lens reports it (not the 35 mm equivalent). */
  focalLength: number;
  /** The f-number, such as 8 for f/8. */
  aperture: number;
  /** Exposure time in seconds, as a fraction ("1/250") or a whole number ("13"). */
  exposureTime: `${number}/${number}` | `${number}`;
  iso: number;
  /** Local time the photo was taken, without a time zone. */
  takenAt: `${number}-${number}-${number}T${number}:${number}`;
}

export interface Credit {
  author: string;
  /** Shown as written, such as "CC0 1.0", "CC BY 4.0" or "All rights reserved". */
  licence: string;
  /** The page the original came from. */
  sourceUrl: string;
}

export interface Photo {
  /** Unique across the whole portfolio; used in the URL. */
  slug: string;
  title: string;
  caption: string;
  /** Describes what is in the frame, for people who cannot see it. */
  alt: string;
  image: StaticImageData;
  location: { name: string; latitude: number; longitude: number };
  exif: Exif;
  credit: Credit;
}

export interface Series {
  slug: string;
  title: string;
  place: string;
  years: string;
  description: string;
  /** Slug of the photo shown on the home page. */
  cover: string;
  photos: Photo[];
}

const commons = (file: string) => `https://commons.wikimedia.org/wiki/File:${file}`;

export const series: Series[] = [
  {
    slug: 'west-coast',
    title: 'West Coast',
    place: 'Lysekil, Sweden',
    years: '2017–2019',
    description:
      'The granite islands, fjords and old jetties around Lysekil on the Swedish west coast, in summer sun, by moonlight and in the last light of a March evening.',
    cover: 'sailboats-stangehuvud',
    photos: [
      {
        slug: 'sailboats-stangehuvud',
        title: 'Sailboats at Stångehuvud',
        caption:
          'Sailboats pass between the red granite cliffs of the Stångehuvud nature reserve, with the Gäven lighthouse on the islet behind them.',
        alt: 'A white sailboat passing pink granite islets on a deep blue sea, with a second sailboat and a small lighthouse on an islet further out.',
        image: sailboatsStangehuvud,
        location: { name: 'Stångehuvud, Lysekil, Sweden', latitude: 58.274698, longitude: 11.418549 },
        exif: {
          camera: 'Panasonic Lumix DMC-FZ1000',
          focalLength: 112.95,
          aperture: 8,
          exposureTime: '1/400',
          iso: 125,
          takenAt: '2018-06-26T11:20',
        },
        credit: { author: 'W.carter', licence: 'CC0 1.0', sourceUrl: commons('Sailboats_in_St%C3%A5ngehuvud_nature_reserve.jpg') },
      },
      {
        slug: 'holma-boat-club',
        title: 'Holma Boat Club by moonlight',
        caption:
          'The boat club on the Gullmarn fjord has no street lights nearby. The only light in this 13-second exposure comes from a nearly full moon.',
        alt: 'A red boathouse with a white-trimmed gable on a wooden jetty, beside a still fjord lined with forest, under a deep blue night sky with a few stars.',
        image: holmaBoatClub,
        location: { name: 'Gullmarn fjord, Lysekil, Sweden', latitude: 58.383672, longitude: 11.55965 },
        exif: {
          camera: 'Sony Cyber-shot DSC-RX100',
          focalLength: 10.4,
          aperture: 2,
          exposureTime: '13',
          iso: 400,
          takenAt: '2017-11-02T18:46',
        },
        credit: { author: 'W.carter', licence: 'CC0 1.0', sourceUrl: commons('Holma_Boat_Club_by_the_light_of_the_moon.jpg') },
      },
      {
        slug: 'spruce-stump-gullmarsskogen',
        title: 'Spruce stump, Gullmarsskogen',
        caption: 'A clearing in the ravine of the Gullmarsskogen nature reserve, where an old spruce broke off and left a tall stump.',
        alt: 'A tall weathered spruce stump in a sunlit forest clearing, surrounded by moss, grass and dark spruce trunks.',
        image: spruceStumpGullmarsskogen,
        location: { name: 'Gullmarsskogen, Lysekil, Sweden', latitude: 58.315934, longitude: 11.51189 },
        exif: {
          camera: 'Panasonic Lumix DMC-FZ1000',
          focalLength: 40.84,
          aperture: 8,
          exposureTime: '1/20',
          iso: 200,
          takenAt: '2017-08-14T16:34',
        },
        credit: { author: 'W.carter', licence: 'CC0 1.0', sourceUrl: commons('Spruce_tree_stump_in_Gullmarsskogen_ravine.jpg') },
      },
      {
        slug: 'jetty-last-light',
        title: 'Jetty ladders at dusk',
        caption:
          'Old jetties on this coast stand high above the water, so ladders lead down to the boats. The last light of the day turns the still water blue.',
        alt: 'A long wooden jetty with metal ladders, reflected in calm blue water at dusk.',
        image: jettyLastLight,
        location: { name: 'Lysekil, Sweden', latitude: 58.361504, longitude: 11.449525 },
        exif: {
          camera: 'Panasonic Lumix DMC-FZ1000',
          focalLength: 44.41,
          aperture: 8,
          exposureTime: '4',
          iso: 125,
          takenAt: '2019-03-01T18:20',
        },
        credit: { author: 'W.carter', licence: 'CC0 1.0', sourceUrl: commons('Jetty_with_the_ladders_in_last_light_of_the_day.jpg') },
      },
    ],
  },
  {
    slug: 'andalusia',
    title: 'Andalusia',
    place: 'Southern Spain',
    years: '2012–2014',
    description:
      'Summer mornings in the south of Spain: Moorish courtyards in Granada, a watchtower in Seville, the limestone of El Torcal and the beaches east of Málaga.',
    cover: 'alhambra-pavilion',
    photos: [
      {
        slug: 'alhambra-pavilion',
        title: 'Pavilion, Court of the Lions',
        caption:
          'One of the two pavilions of the restored Court of the Lions in the Alhambra. The polished marble floor reflects the blue of the sky.',
        alt: 'A pavilion with a tiled pyramid roof, carved stucco arches and slender marble columns, under a clear blue sky.',
        image: alhambraPavilion,
        location: { name: 'Alhambra, Granada, Spain', latitude: 37.177037, longitude: -3.589236 },
        exif: {
          camera: 'Sony α550 (DSLR-A550)',
          focalLength: 18,
          aperture: 6.3,
          exposureTime: '1/100',
          iso: 200,
          takenAt: '2012-08-14T09:13',
        },
        credit: { author: 'Jebulon', licence: 'CC0 1.0', sourceUrl: commons('Pavillon_Cour_des_Lions_Alhambra_Granada_Spain.jpg') },
      },
      {
        slug: 'fishing-boats-rincon',
        title: 'Fishing boats, morning',
        caption: 'Small fishing boats pulled up on the beach at Rincón de la Victoria, east of Málaga, with their covers thrown over them.',
        alt: 'A green and white wooden fishing boat draped with yellow and pink cloths on a sandy beach, with breaking waves behind it.',
        image: fishingBoatsRincon,
        location: { name: 'Rincón de la Victoria, Spain', latitude: 36.713445, longitude: -4.27731 },
        exif: {
          camera: 'Sony α550 (DSLR-A550)',
          focalLength: 30,
          aperture: 10,
          exposureTime: '1/200',
          iso: 200,
          takenAt: '2014-08-01T10:23',
        },
        credit: {
          author: 'Jebulon',
          licence: 'CC0 1.0',
          sourceUrl: commons('Fishing_boats,_morning,_Beach,_Rincon_de_la_Victoria,_Andalusia,_Spain.jpg'),
        },
      },
      {
        slug: 'torre-del-oro',
        title: 'Torre del Oro',
        caption: 'The Tower of Gold, a watchtower from the early thirteenth century on the bank of the Guadalquivir in Seville.',
        alt: 'A twelve-sided stone tower with a smaller upper tier and a domed top flying the Spanish flag, behind flowering bushes and palm trees.',
        image: torreDelOro,
        location: { name: 'Seville, Spain', latitude: 37.381239, longitude: -5.995684 },
        exif: {
          camera: 'Sony α550 (DSLR-A550)',
          focalLength: 50,
          aperture: 11,
          exposureTime: '1/160',
          iso: 200,
          takenAt: '2012-08-08T11:48',
        },
        credit: { author: 'Jebulon', licence: 'CC0 1.0', sourceUrl: commons('Torre_del_Oro_flag_Seville_Spain.jpg') },
      },
      {
        slug: 'el-torcal',
        title: 'El Torcal de Antequera',
        caption: 'Limestone worn by karst erosion into stacked, layered blocks in the El Torcal nature reserve near Antequera.',
        alt: 'Grey limestone formations that look like stacked slabs rise above green shrubs under a clear blue sky.',
        image: elTorcal,
        location: { name: 'El Torcal, Antequera, Spain', latitude: 36.968821, longitude: -4.554348 },
        exif: {
          camera: 'Sony α550 (DSLR-A550)',
          focalLength: 30,
          aperture: 8,
          exposureTime: '1/160',
          iso: 200,
          takenAt: '2012-08-05T11:06',
        },
        credit: { author: 'Jebulon', licence: 'CC0 1.0', sourceUrl: commons('Rocks_El_Torcal_de_Antequera_karst_Andalusia_Spain.jpg') },
      },
    ],
  },
  {
    slug: 'quebec',
    title: 'Québec',
    place: 'Québec, Canada',
    years: '2022–2023',
    description:
      'Québec City and the country around it through the seasons: an April evening on the old town walls, lavender in July, the Jacques-Cartier valley in August and the first heavy snow of December.',
    cover: 'chateau-frontenac',
    photos: [
      {
        slug: 'chateau-frontenac',
        title: 'Château Frontenac',
        caption: 'The Château Frontenac, completed in 1893, above the stone buttresses of the old town in early spring.',
        alt: 'A large castle-like hotel with a tall copper-roofed tower, seen above a long buttressed stone wall and a slope with patches of snow.',
        image: chateauFrontenac,
        location: { name: 'Québec City, Canada', latitude: 46.811591, longitude: -71.204669 },
        exif: {
          camera: 'Nikon Z 7II',
          focalLength: 33,
          aperture: 8,
          exposureTime: '1/250',
          iso: 500,
          takenAt: '2022-04-15T17:35',
        },
        credit: {
          author: 'Wilfredo Rodríguez (Wilfredor)',
          licence: 'CC0 1.0',
          sourceUrl: commons('Ch%C3%A2teau_Frontenac_in_Quebec_city,_Canada_colorfull.jpg'),
        },
      },
      {
        slug: 'jacques-cartier',
        title: 'Jacques-Cartier valley',
        caption: 'The view from Les Loups, the Wolves peak, over the forested valley and river of Jacques-Cartier National Park.',
        alt: 'Spruce treetops in the foreground above a wide forested valley with a winding river and rolling hills under a blue sky with small clouds.',
        image: jacquesCartier,
        location: { name: 'Jacques-Cartier National Park, Canada', latitude: 47.203168, longitude: -71.382004 },
        exif: {
          camera: 'Nikon Z 7II',
          focalLength: 24,
          aperture: 11,
          exposureTime: '1/50',
          iso: 31,
          takenAt: '2022-08-28T10:15',
        },
        credit: {
          author: 'Wilfredo Rodríguez (Wilfredor)',
          licence: 'CC0 1.0',
          sourceUrl: commons(
            'Panoramic_view_of_Jacques-Cartier_National_Park_from_the_Wolves_peak_(Les_Loups),_Quebec,_Canada.jpg'
          ),
        },
      },
      {
        slug: 'lavender-ile-orleans',
        title: "Lavender, Île d'Orléans",
        caption: "Rows of lavender in bloom at La Seigneurie de l'Île d'Orléans in late July.",
        alt: 'Curving rows of purple lavender in a field, with a line of green trees under a cloudy sky.',
        image: lavenderIleOrleans,
        location: { name: "Île d'Orléans, Canada", latitude: 46.991554, longitude: -70.824953 },
        exif: {
          camera: 'Nikon Z 7II',
          focalLength: 55,
          aperture: 9,
          exposureTime: '1/320',
          iso: 160,
          takenAt: '2022-07-22T16:25',
        },
        credit: {
          author: 'Wilfredo Rodríguez (Wilfredor)',
          licence: 'CC0 1.0',
          sourceUrl: commons('Lavender_field_at_La_Seigneurie_de_l%27%C3%8Ele_d%27Orl%C3%A9ans_2.jpg'),
        },
      },
      {
        slug: 'quebec-skyline-fog',
        title: 'Skyline in snow and fog',
        caption: 'Fresh snow on every branch and roof, and the larger buildings of the city fading into the fog behind.',
        alt: 'Rooftops and trees covered in white snow, with large buildings fading into fog in the background.',
        image: quebecSkylineFog,
        location: { name: 'Québec City, Canada', latitude: 46.7947, longitude: -71.245 },
        exif: {
          camera: 'Nikon Z 7II',
          focalLength: 70,
          aperture: 9,
          exposureTime: '1/1250',
          iso: 400,
          takenAt: '2023-12-06T10:27',
        },
        credit: {
          author: 'Wilfredo Rodríguez (Wilfredor)',
          licence: 'CC0 1.0',
          sourceUrl: commons('Snow-covered_Quebec_City_skyline_in_fog.jpg'),
        },
      },
    ],
  },
];

export function getSeries(slug: string): Series | undefined {
  return series.find((entry) => entry.slug === slug);
}

export function getCover(entry: Series): Photo {
  const cover = entry.photos.find((photo) => photo.slug === entry.cover) ?? entry.photos[0];
  if (!cover) throw new Error(`Series "${entry.slug}" has no photos.`);
  return cover;
}

/** A photo with its series and its neighbours, wrapping around at either end. */
export function getPhoto(seriesSlug: string, photoSlug: string) {
  const entry = getSeries(seriesSlug);
  if (!entry) return undefined;
  const index = entry.photos.findIndex((photo) => photo.slug === photoSlug);
  const photo = entry.photos[index];
  if (!photo) return undefined;
  const count = entry.photos.length;
  return {
    series: entry,
    photo,
    position: index + 1,
    previous: entry.photos[(index - 1 + count) % count] ?? photo,
    next: entry.photos[(index + 1) % count] ?? photo,
  };
}
