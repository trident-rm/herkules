/** Our paths are the forum's paths, so an official link works here with only the host changed. */
export const FORUM = "https://bbs.robomaster.com";
export const WIKI = "/wiki/20204847";

const LINK =
  /bbs\.robomaster\.com(\/(?:article\/[1-9]\d*|wiki\/20204847(?:\/[1-9]\d*)?))(?=[/?#\s]|$)/;

/** The local path of an official article or document link found in `text`. */
export function officialPath(text: string): string | null {
  return LINK.exec(text)?.[1] ?? null;
}
