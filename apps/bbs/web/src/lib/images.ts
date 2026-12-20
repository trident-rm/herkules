/** Our copy of an article image. Until one is stored, the server redirects to the forum's. */
export function imagePath(id: string, width: 480 | 1600): string {
  return `/api/images/${id}/${width}.webp`;
}
