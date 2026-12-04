import type { CatalogueFont } from './catalogue.js';

/**
 * The fonts offered in the picker when there is no Google Fonts API key (or the list can't be fetched): about 80
 * well-liked families, with the categories Google gives them. Every name is a real Google Fonts family; a font is
 * only downloaded when someone picks it.
 */
const SANS = [
  'Inter',
  'Lato',
  'Nunito',
  'Source Sans 3',
  'Open Sans',
  'Roboto',
  'Montserrat',
  'Poppins',
  'Raleway',
  'Work Sans',
  'Karla',
  'Mulish',
  'Josefin Sans',
  'Quicksand',
  'Manrope',
  'DM Sans',
  'Rubik',
  'Cabin',
  'Fira Sans',
  'IBM Plex Sans',
  'Space Grotesk',
  'Archivo',
  'Barlow',
  'Hind',
  'Noto Sans',
  'PT Sans',
  'Ubuntu',
  'Oxygen',
  'Varela Round',
  'Comfortaa',
];
const SERIF = [
  'Playfair Display',
  'Lora',
  'Merriweather',
  'Cormorant Garamond',
  'EB Garamond',
  'Libre Baskerville',
  'Crimson Text',
  'Source Serif 4',
  'PT Serif',
  'Noto Serif',
  'Bitter',
  'Old Standard TT',
  'Cardo',
  'Spectral',
  'Vollkorn',
  'Alegreya',
  'Fraunces',
  'Bodoni Moda',
  'DM Serif Display',
  'Marcellus',
];
const DISPLAY = [
  'Abril Fatface',
  'Archivo Black',
  'Fredoka',
  'Lobster',
  'Pacifico',
  'Bebas Neue',
  'Oswald',
  'Righteous',
  'Cormorant SC',
  'Baloo 2',
  'Chewy',
  'Playfair Display SC',
];
const HANDWRITING = [
  'Caveat',
  'Patrick Hand',
  'Kalam',
  'Shadows Into Light',
  'Indie Flower',
  'Dancing Script',
  'Gloria Hallelujah',
  'Handlee',
  'Architects Daughter',
  'Amatic SC',
  'Reenie Beanie',
  'Schoolbell',
  'Gochi Hand',
  'Covered By Your Grace',
];
const MONO = ['IBM Plex Mono', 'Space Mono', 'JetBrains Mono', 'Roboto Mono'];

const tag = (names: string[], category: CatalogueFont['category']): CatalogueFont[] =>
  names.map((family) => ({ family, category }));

export const BUNDLED_FONTS: CatalogueFont[] = [
  ...tag(SANS, 'sans-serif'),
  ...tag(SERIF, 'serif'),
  ...tag(DISPLAY, 'display'),
  ...tag(HANDWRITING, 'handwriting'),
  ...tag(MONO, 'monospace'),
];
