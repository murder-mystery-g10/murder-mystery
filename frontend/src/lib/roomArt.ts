import type { MapObject } from '../contracts/theme-map'

const images = import.meta.glob<string>(
  '../../../themes/**/*.{webp,png,jpg,jpeg,svg,woff,woff2,ttf,otf}',
  {
    eager: true,
    import: 'default',
    query: '?url',
  },
)

const names: Partial<Record<string, string>> = {
  hall: 'Hall',
  library: 'Library',
  kitchen: 'Kitchen',
  master_bedroom: 'Master bedroom',
  guest_room: 'Guest room',
  greenhouse: 'Greenhouse',
  station: 'Police station',
}

export function roomName(room: string): string {
  return names[room] ?? room.replaceAll('_', ' ')
}

export function roomImage(theme: string, room: string, imagePath?: string): string | undefined {
  const file = room === 'station' ? 'interrogation_room' : room
  return themeAsset(theme, imagePath ?? `${file}.webp`)
}

export function themeAsset(theme: string, path: string | undefined): string | undefined {
  return resolveThemeAsset(theme, path, images)
}

export function resolveThemeAsset(
  theme: string,
  path: string | undefined,
  themeFiles: Record<string, string>,
): string | undefined {
  if (!path || path.startsWith('/') || path.includes('..')) return undefined
  return themeFiles[`../../../themes/${theme}/${path}`]
}

/** Objects whose id names a kind of thing, like `library.window` or `library.clock`. */
export function objectsOfKind(objects: MapObject[] | undefined, kind: string): MapObject[] {
  return (objects ?? []).filter((object) => object.id.split('.').pop()?.includes(kind))
}
