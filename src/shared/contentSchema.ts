import { z } from 'zod';

export const ContentKindSchema = z.enum(['quran', 'hadith', 'dua']);

export const SourceEntrySchema = z.object({
  key: z.string().min(1),
  text: z.string().min(1),
});

export const DatasetItemSchema = z.object({
  id: z.string().min(1),
  kind: ContentKindSchema,
  arabic: z.string().min(1),
  english: z.string().min(1),
  reference: z.string(),
  source: z.string().min(1),
  demo: z.boolean(),
});

export const ItemsFileSchema = z.object({
  version: z.literal(1),
  items: z.array(DatasetItemSchema),
  sources: z.array(SourceEntrySchema),
});

export const DatasetBackgroundSchema = z.object({
  id: z.string().min(1),
  file: z.string().min(1),
  focalX: z.number().min(0).max(1),
  focalY: z.number().min(0).max(1),
  credit: z.string().min(1),
  demo: z.boolean(),
});

export const BackgroundsFileSchema = z.object({
  version: z.literal(1),
  backgrounds: z.array(DatasetBackgroundSchema),
});

export type ContentKind = z.infer<typeof ContentKindSchema>;
export type SourceEntry = z.infer<typeof SourceEntrySchema>;
export type DatasetItem = z.infer<typeof DatasetItemSchema>;
export type ItemsFile = z.infer<typeof ItemsFileSchema>;
export type DatasetBackground = z.infer<typeof DatasetBackgroundSchema>;
export type BackgroundsFile = z.infer<typeof BackgroundsFileSchema>;

export interface BuiltItem extends DatasetItem {
  hashes: {
    arabic: string;
    english: string;
    reference: string;
    source: string;
  };
}

export interface BuiltBackground {
  id: string;
  file: string; // relative path inside resources/, e.g. 'backgrounds/demo-bg-dark.jpg'
  width: number;
  height: number;
  focalX: number;
  focalY: number;
  credit: string;
  suggestedTextColor: string;
  demo: boolean;
}

export interface BuiltContentBundle {
  version: 1;
  set: 'demo' | 'release';
  builtAt: string;
  sources: SourceEntry[];
  items: BuiltItem[];
  backgrounds: BuiltBackground[];
}
