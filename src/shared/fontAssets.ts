import { LAYOUT_FONTS } from './layout';

export interface FontAssetDescriptor {
  family: string;
  displayName: string;
  fileName: string;
  licenseFileName: string;
}

export const BUNDLED_FONTS: readonly FontAssetDescriptor[] = [
  {
    family: LAYOUT_FONTS.arabicFamily,
    displayName: 'Amiri Quran',
    fileName: 'AmiriQuran-Regular.ttf',
    licenseFileName: 'AmiriQuran-OFL.txt',
  },
  {
    family: LAYOUT_FONTS.arabicFallbackFamily,
    displayName: 'Scheherazade New',
    fileName: 'ScheherazadeNew-Regular.ttf',
    licenseFileName: 'ScheherazadeNew-OFL.txt',
  },
  {
    family: LAYOUT_FONTS.englishFamily,
    displayName: 'Plus Jakarta Sans',
    fileName: 'PlusJakartaSans-Variable.ttf',
    licenseFileName: 'PlusJakartaSans-OFL.txt',
  },
];
