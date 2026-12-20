//! Our copies of article images, in two widths. The crawler writes them to `IMAGE_DIR`; the web
//! server reads them and redirects to the forum's copy for any image not stored yet.
use std::path::{Path, PathBuf};

use url::Url;

/// Covers and thumbnails, then the size an article shows.
pub const WIDTHS: [u32; 2] = [480, 1600];

/// The forum's own storage. These hosts resize on request, so no image is decoded here.
const RESIZING_HOSTS: [&str; 3] = [
    "hz-rm-bbs-web-prod.oss-cn-hangzhou.aliyuncs.com",
    "bbs-web-static.robomaster.com",
    "test-bbs-web-static.robomaster.com",
];

/// `None` when the image's host cannot resize it; only the original exists then.
pub fn resized(url: &str, width: u32) -> Option<Url> {
    let mut url = Url::parse(url).ok()?;
    if !RESIZING_HOSTS.contains(&url.host_str()?) {
        return None;
    }
    let process = format!("x-oss-process=image/resize,w_{width}/format,webp");
    let query = match url.query() {
        Some(query) if !query.is_empty() => format!("{query}&{process}"),
        _ => process,
    };
    url.set_query(Some(&query));
    Some(url)
}

/// The width in a requested file name, `480.webp`.
pub fn width(file: &str) -> Option<u32> {
    let width = file.strip_suffix(".webp")?.parse().ok()?;
    WIDTHS.contains(&width).then_some(width)
}

/// `id` is an `article_images` id. Its row never changes URL, so neither does the file.
pub fn file(dir: &Path, id: &str, width: u32) -> PathBuf {
    dir.join(format!("{id}-{width}.webp"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_forums_storage_resizes() {
        let host = "https://bbs-web-static.robomaster.com";
        assert_eq!(
            resized(&format!("{host}/a%20b.png"), 480).unwrap().as_str(),
            format!("{host}/a%20b.png?x-oss-process=image/resize,w_480/format,webp")
        );
        assert_eq!(
            resized(&format!("{host}/a.png?v=1"), 1600)
                .unwrap()
                .as_str(),
            format!("{host}/a.png?v=1&x-oss-process=image/resize,w_1600/format,webp")
        );
        assert!(resized("https://pic1.zhimg.com/a.png", 480).is_none());
        assert!(resized("not a url", 480).is_none());
    }

    #[test]
    fn only_stored_widths_are_files() {
        assert_eq!(width("480.webp"), Some(480));
        for file in ["481.webp", "480.png", "480", "../480.webp"] {
            assert_eq!(width(file), None, "{file}");
        }
    }
}
